"""Which model answers a chat: Muse Glimmer while Studio runs it, or the usual one."""

from __future__ import annotations

import asyncio
import http.server
import importlib.util
import os
import subprocess
import sys
import threading
import types
from pathlib import Path

import pytest
import yaml

SERVICE = Path(__file__).resolve().parent.parent
GLIMMER = "muse-glimmer-1.5-30b-uncensored"


def load_hook(monkeypatch, url):
    custom_logger = types.ModuleType("litellm.integrations.custom_logger")
    custom_logger.CustomLogger = type("CustomLogger", (), {})
    monkeypatch.setitem(sys.modules, "litellm", types.ModuleType("litellm"))
    monkeypatch.setitem(sys.modules, "litellm.integrations", types.ModuleType("litellm.integrations"))
    monkeypatch.setitem(sys.modules, "litellm.integrations.custom_logger", custom_logger)
    monkeypatch.setenv("ORVYN_STUDIO_URL", url)
    spec = importlib.util.spec_from_file_location("ods_chat_model_hook_test", SERVICE / "ods_chat_model_hook.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.chat_model_hook


@pytest.fixture
def studio():
    """A stand-in for Studio. Set `reply` to (status, body)."""

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            server.asked.append(self.path)
            status, body = server.reply
            self.send_response(status)
            self.end_headers()
            self.wfile.write(body)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.asked, server.reply = [], (200, b'{"answering": true}')
    server.url = f"http://127.0.0.1:{server.server_port}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


def model_for(hook, name):
    data = asyncio.run(hook.async_pre_call_hook(None, None, {"model": name, "messages": []}, "acompletion"))
    return data["model"]


@pytest.mark.parametrize("alias", ["ods/current", "default"])
def test_chats_follow_studio(monkeypatch, studio, alias):
    hook = load_hook(monkeypatch, studio.url)
    assert model_for(hook, alias) == GLIMMER
    studio.reply = (200, b'{"answering": false}')
    assert model_for(hook, alias) == alias
    assert studio.asked == ["/glimmer/answering"] * 2


@pytest.mark.parametrize("name", ["qwen-at-home", GLIMMER, None])
def test_a_named_model_is_never_changed(monkeypatch, studio, name):
    hook = load_hook(monkeypatch, studio.url)
    assert model_for(hook, name) == name
    assert studio.asked == []


def test_chats_keep_working_without_studio(monkeypatch, studio):
    hook = load_hook(monkeypatch, studio.url)
    studio.reply = (500, b"")
    assert model_for(hook, "ods/current") == "ods/current"
    assert model_for(load_hook(monkeypatch, "http://127.0.0.1:9"), "ods/current") == "ods/current"


def rendered_config(tmp_path, **env):
    """What the container's start-up step makes of a config."""
    command = yaml.safe_load((SERVICE / "compose.yaml").read_text(encoding="utf-8"))["services"]["litellm"]["command"][0]
    program = command.split('python3 -c "\n', 1)[1].split('\n"\n', 1)[0]
    source, target = tmp_path / "config.yaml", tmp_path / "rendered.yaml"
    source.write_text(yaml.safe_dump({"model_list": [{"model_name": "ods/current", "litellm_params": {"model": "openai/q"}}]}))
    clean = {key: value for key, value in os.environ.items() if key not in {"ORVYN_STUDIO_URL", "TOKEN_SPY_URL", "TOKEN_SPY_API_KEY"}}
    subprocess.run(
        [sys.executable, "-c", program.replace("/tmp/config.yaml", target.as_posix())],
        env=clean | {"CONFIG_PATH": str(source)} | env, check=True,
    )
    return yaml.safe_load(target.read_text())


def test_glimmer_is_added_only_when_it_is_set_up(tmp_path):
    plain = rendered_config(tmp_path)
    assert [model["model_name"] for model in plain["model_list"]] == ["ods/current"]
    assert plain["litellm_settings"]["callbacks"] == []
    ready = rendered_config(tmp_path, ORVYN_STUDIO_URL="http://upscayl:8000/")
    assert ready["model_list"][-1] == {
        "model_name": GLIMMER,
        "litellm_params": {"model": f"openai/{GLIMMER}", "api_base": "http://upscayl:8000/glimmer/v1", "api_key": "not-needed"},
    }
    assert ready["litellm_settings"]["callbacks"] == ["ods_chat_model_hook.chat_model_hook"]


def test_the_name_matches_studio():
    studio_source = (SERVICE.parent / "upscayl/app/glimmer.py").read_text(encoding="utf-8")
    assert f'MODEL = "{GLIMMER}"' in studio_source
