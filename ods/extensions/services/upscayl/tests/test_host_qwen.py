"""Loading the chat model on the home machine, with a stand-in for the `strata` command."""

import importlib.util
import json
import subprocess
from pathlib import Path

import pytest


@pytest.fixture
def qwen(monkeypatch):
    path = Path(__file__).resolve().parents[1] / "host/qwen.py"
    spec = importlib.util.spec_from_file_location("host_qwen", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.calls, module.running, module.profiles, module.start_code = [], False, "qwen4 Qwen 4\n", 0

    def strata(*args, timeout):
        module.calls.append(" ".join(args[:2]))
        if args[0] == "profile":
            return subprocess.CompletedProcess(args, 0, module.profiles, "")
        if args[1] == "status":
            return subprocess.CompletedProcess(args, 0, json.dumps({"ok": True, "state": "ready" if module.running else "stopped"}), "")
        module.running = module.start_code == 0
        return subprocess.CompletedProcess(args, module.start_code, "", "not enough memory")

    monkeypatch.setattr(module, "_strata", strata)
    return module


def test_a_stopped_model_is_started(qwen):
    qwen._stopped.append("qwen4")
    assert qwen.load() == "started"
    assert qwen.calls[-1] == "runtime start"
    # An image job stopped it earlier. It must not be started a second time later.
    assert qwen._stopped == []


def test_a_running_model_is_left_alone(qwen):
    qwen.running = True
    assert qwen.load() == "running"
    assert "runtime start" not in qwen.calls


def test_a_failed_start_says_why(qwen):
    qwen.start_code = 1
    with pytest.raises(RuntimeError, match="not enough memory"):
        qwen.load()


@pytest.mark.parametrize("profiles", ["", "qwen4 x\nother y\n"])
def test_it_never_guesses_between_models(qwen, profiles):
    qwen.profiles = profiles
    with pytest.raises(RuntimeError, match="QWEN_PROFILES"):
        qwen.load()
    assert "runtime start" not in qwen.calls
