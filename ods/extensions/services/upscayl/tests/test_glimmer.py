"""Muse Glimmer tests against a fake `colab` command and a fake SSH link."""

import asyncio
import hashlib
import io
import json
import os
import socket
import sys
import tarfile
import zipfile
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("UPSCAYL_REMOTE_URL", "http://127.0.0.1:9")
os.environ.setdefault("UPSCAYL_TOKEN", "test")

from fastapi.testclient import TestClient  # noqa: E402

from app import glimmer_worker, main  # noqa: E402
from app.colab import ColabConfig, ColabError, NoCapacity  # noqa: E402
from app.glimmer import BYTES, GPUS, MODEL, VISION, Glimmer, server_options  # noqa: E402

# Answers each worker action like the real machine does.
FAKE_COLAB = """
import base64, json, pathlib, sys, time
home, command, args = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
task = {}
if command == "exec":
    task = json.loads(base64.b64decode(args[args.index("--env") + 1].removeprefix("GLIMMER_TASK=")))
with (home / "calls").open("a") as calls:
    calls.write(task.get("action", command) + "\\n")
say = lambda **event: print("@glimmer " + json.dumps(event), flush=True)
lost = lambda: (print("RuntimeError: Connection was lost.", flush=True), time.sleep(30))
script = home / f"{task.get('action', command)}.py"
if script.exists():
    exec(script.read_text())
elif task.get("action") == "setup":
    say(started=True); say(phase="Downloading the model", step=40); say(done=True)
elif task.get("action") == "serve":
    say(started=True); say(serving=True); time.sleep(60)
elif command == "sessions":
    print("[colab] No active sessions found on server.")
"""
# Stands in for `ssh -L` and for the model at its far end.
FAKE_SSH = """
import http.server, json, pathlib, sys, time
home, args = pathlib.Path(sys.argv[1]), sys.argv[2:]
with (home / "calls").open("a") as calls:
    calls.write("link\\n")
if (home / "no-link").exists():
    sys.exit(255)
class Model(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(503 if (home / "loading").exists() else 200)
        self.send_header("Content-Length", "0"); self.end_headers()
    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        (home / "request").write_bytes(body)
        self.send_response(400 if b"bad" in body else 200)
        self.send_header("Content-Type", "text/event-stream"); self.send_header("Connection", "close"); self.end_headers()
        try:
            for number in range(200 if b"long" in body else 2):
                self.wfile.write(f"data: {number}\\n\\n".encode()); self.wfile.flush()
                time.sleep(0.05 if b"long" in body else 0)
        except OSError:
            (home / "caller-left").touch()
port = int(args[args.index("-L") + 1].split(":")[1])
http.server.ThreadingHTTPServer(("127.0.0.1", port), Model).serve_forever()
"""


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def run(scenario) -> None:
    """Python hangs when its loop closes while a command is being launched, so wait for the last look at the balance."""
    async def whole():
        try:
            await scenario
        finally:
            await asyncio.gather(*(rig.glimmer.balance.settle() for rig in Rig.made))
            Rig.made.clear()

    asyncio.run(whole())


class Rig:
    made: list["Rig"] = []

    def __init__(self, home: Path, **overrides):
        self.home = home
        Rig.made.append(self)
        (home / "colab.py").write_text(FAKE_COLAB)
        (home / "ssh.py").write_text(FAKE_SSH)
        settings = {"poll_seconds": 0.05, "idle_seconds": 30, "start_seconds": 30, "lost_seconds": 30} | overrides
        config = ColabConfig(home, "", command=(sys.executable, str(home / "colab.py"), str(home)), **settings)
        config.credentials.parent.mkdir(parents=True)
        config.credentials.write_text("x")
        (home / ".ssh").mkdir()
        (home / ".ssh/id_ed25519").write_text("x")
        self.glimmer = Glimmer(
            config, port=free_port(), ssh=(sys.executable, str(home / "ssh.py"), str(home)), reconnect_seconds=0.05,
            ask_again_seconds=0.1, give_up_seconds=0,
        )

    def script(self, action: str, code: str) -> None:
        (self.home / f"{action}.py").write_text(code)

    def calls(self) -> list[str]:
        path = self.home / "calls"
        # The balance is asked for beside everything else, so it is not part of the order of things.
        return [call for call in path.read_text().split() if call != "usage"] if path.exists() else []

    def units(self, available: float, rate: float = 0) -> None:
        self.script("usage", f"print('Current balance: {available} compute units\\nUsage rate: {rate}/hr')")

    async def until(self, condition) -> None:
        async with asyncio.timeout(20):
            while not condition():
                await asyncio.sleep(0.01)

    async def ready(self) -> None:
        self.glimmer.start_on("L4")
        await self.until(lambda: self.glimmer.phase == "ready")


def test_chats_move_over_only_once_the_model_is_ready(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        (tmp_path / "loading").touch()
        rig.glimmer.start_on("A100")
        rig.glimmer.answers_chats = True
        await rig.until(lambda: "link" in rig.calls())
        assert (rig.glimmer.phase, rig.glimmer.answering, rig.glimmer.config.gpu) == ("starting", False, "A100")
        (tmp_path / "loading").unlink()
        await rig.until(lambda: rig.glimmer.phase == "ready")
        assert rig.glimmer.answering
        await rig.glimmer.stop()
        assert (rig.glimmer.phase, rig.glimmer.answering, rig.glimmer.answers_chats) == ("off", False, False)
        assert rig.calls() == ["new", "setup", "serve", "link", "stop"]

    run(scenario())


@pytest.mark.parametrize("works", [True, False])
def test_the_first_slow_answer_happens_before_chats_move_over(tmp_path, works):
    async def scenario():
        rig = Rig(tmp_path)
        if not works:
            (tmp_path / "ssh.py").write_text(FAKE_SSH.replace("(home / \"request\").write_bytes(body)", "(home / \"request\").write_bytes(body); self.close_connection = True; return"))
        await rig.ready()
        assert json.loads((tmp_path / "request").read_text())["max_tokens"] == 8
        await rig.glimmer.stop()

    run(scenario())


def test_progress_is_reported(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("setup", "say(started=True); say(phase='Downloading the model', step=40); time.sleep(30)")
        rig.glimmer.start_on("L4")
        assert "Google" in rig.glimmer.status()["step"]
        await rig.until(lambda: rig.glimmer.percent == 40)
        assert rig.glimmer.status()["step"] == "Downloading the model"
        await rig.glimmer.stop()
        assert rig.glimmer.status()["step"] == ""

    run(scenario())


@pytest.mark.parametrize(
    ("action", "code", "message"),
    [
        ("new", "print('Backend returned HTTP 503 while allocating L4.'); sys.exit(1)", "no L4 free"),
        ("new", "print('Allocation refused (precondition failed).'); sys.exit(1)", "one GPU machine at a time"),
        ("new", "print('Please sign in'); sys.exit(1)", "Please sign in"),
        ("setup", "say(started=True); say(error='disk full'); sys.exit(1)", "disk full"),
        ("serve", "say(started=True); say(error='The model server stopped: out of memory'); sys.exit(1)", "out of memory"),
    ],
)
def test_failed_start_stops_the_machine_and_explains(tmp_path, action, code, message):
    async def scenario():
        rig = Rig(tmp_path)
        (tmp_path / "loading").touch()
        rig.script(action, code)
        rig.glimmer.start_on("L4")
        rig.glimmer.answers_chats = True
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert message in rig.glimmer.error
        assert not rig.glimmer.answers_chats
        assert rig.calls()[-1] == "stop"

    run(scenario())


NONE_FREE = "print('Backend returned HTTP 503 while allocating it.'); sys.exit(1)"


def test_it_keeps_asking_until_google_has_a_gpu(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.glimmer.give_up_seconds = 30
        rig.script("new", NONE_FREE)
        rig.glimmer.start_on("L4")
        await rig.until(lambda: rig.calls().count("new") >= 3)
        view = rig.glimmer.status()
        assert (view["phase"], view["waiting_for_gpu"], view["error"]) == ("starting", True, "")
        assert view["step"] == "Google has no L4 free right now. Still asking"
        (tmp_path / "new.py").unlink()
        await rig.until(lambda: rig.glimmer.phase == "ready")
        assert not rig.glimmer.status()["waiting_for_gpu"]
        await rig.glimmer.stop()

    run(scenario())


def test_another_gpu_can_be_chosen_while_it_asks(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.glimmer.give_up_seconds = 30
        rig.script("new", "if args[-1] == 'L4':\n    " + NONE_FREE)
        rig.glimmer.start_on("L4")
        await rig.until(lambda: rig.glimmer.waiting_for_gpu)
        rig.glimmer.start_on("T4")
        assert rig.glimmer.status()["gpu"] == "T4"
        await rig.until(lambda: rig.glimmer.phase == "ready")
        assert rig.glimmer.config.gpu == "T4"
        with pytest.raises(ColabError):  # too late to change it now
            rig.glimmer.start_on("L4")
        assert rig.glimmer.status()["gpu"] == "T4"
        await rig.glimmer.stop()

    run(scenario())


def test_the_next_free_gpu_is_taken_at_once(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("new", "(home / 'kinds').open('a').write(args[-1] + ' ')\nif args[-1] == 'L4':\n    " + NONE_FREE)
        rig.glimmer.start_on("any")
        assert (rig.glimmer.status()["gpu"], rig.glimmer.status()["gpu_choice"]) == ("L4", "any")
        await rig.until(lambda: rig.glimmer.phase == "ready")
        assert (tmp_path / "kinds").read_text().split() == ["L4", "T4"]
        assert (rig.glimmer.status()["gpu"], rig.glimmer.status()["waiting_for_gpu"]) == ("T4", False)
        await rig.glimmer.stop()

    run(scenario())


REJECTED = "print(\"Backend rejected accelerator 'it'.\"); sys.exit(1)"


@pytest.mark.parametrize(
    ("new", "message"),
    [
        (NONE_FREE, "no GPU free right now"),
        (REJECTED, "does not give your account a GPU"),
        ("if args[-1] != 'T4':\n    " + REJECTED + "\n" + NONE_FREE, "no GPU free right now"),
        ("print('Allocation refused (precondition failed).'); sys.exit(1)", "one GPU machine at a time"),
    ],
)
def test_every_kind_is_tried_before_giving_up(tmp_path, new, message):
    async def scenario():
        rig = Rig(tmp_path)
        rig.glimmer.give_up_any_seconds = 0
        rig.script("new", new)
        rig.glimmer.start_on("any")
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert message in rig.glimmer.error
        assert rig.calls().count("new") == 4

    run(scenario())


@pytest.mark.parametrize("refusal", [NONE_FREE, REJECTED])
def test_one_kind_can_be_chosen_while_any_is_asked_for(tmp_path, refusal):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("new", "if args[-1] != 'A100' or not (home / 'chosen').exists():\n    time.sleep(0.2); " + refusal)
        rig.glimmer.start_on("any")
        await rig.until(lambda: rig.glimmer.waiting_for_gpu)
        (tmp_path / "chosen").touch()
        rig.glimmer.start_on("A100")
        await rig.until(lambda: rig.glimmer.phase == "ready")
        assert rig.glimmer.config.gpu == "A100"
        await rig.glimmer.stop()

    run(scenario())


def test_a_failed_look_at_the_balance_does_not_bring_units_back(tmp_path):
    async def scenario():
        balance = Rig(tmp_path, usage_seconds=0).glimmer.balance
        for script in ("print('Current balance: 0.00 compute units\\nUsage rate: 0.00/hr')", "sys.exit(1)"):
            (tmp_path / "usage.py").write_text(script)
            balance.latest()
            await balance.settle()
            assert balance.is_used_up
        assert "Could not read" in balance.error

    run(scenario())


def test_no_machine_is_asked_for_without_units(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.units(0.01)
        rig.glimmer.start_on("any")
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert "used up" in rig.glimmer.error and "new" not in rig.calls()
        assert rig.glimmer.status()["out_of_units"]

    run(scenario())


def test_the_last_answer_is_finished_before_a_machine_without_units_stops(tmp_path, monkeypatch):
    async def scenario():
        rig = Rig(tmp_path, usage_seconds=0.1)
        monkeypatch.setattr(main, "glimmer", rig.glimmer)
        rig.units(200, 1.32)
        await rig.ready()
        rig.glimmer.answers_chats = True
        assert rig.glimmer.answering
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://studio") as client:
            with rig.glimmer.in_use():
                rig.units(1, 12)  # five more minutes
                await rig.until(lambda: rig.glimmer.balance.is_used_up)
                await asyncio.sleep(0.3)
                assert (rig.glimmer.phase, rig.glimmer.answering) == ("ready", False)
                refused = await client.post("/glimmer/v1/chat/completions", json={})
                assert (refused.status_code, refused.json()["error"]["type"]) == (424, "out_of_units")
            await rig.until(lambda: rig.glimmer.phase == "off")
        assert "used up" in rig.glimmer.notice and rig.calls()[-1] == "stop"

    run(scenario())


def test_what_a_gpu_uses_is_remembered(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, usage_seconds=0.1)
        rig.units(700, 2.5)
        await rig.ready()
        await rig.until(lambda: rig.glimmer.status()["usage"]["rates"].get("L4") == 2.5)
        await rig.glimmer.stop()
        assert rig.glimmer.status()["usage"] == {"available": 700, "rate": 2.5, "total": 700, "rates": {"T4": 1.32, "L4": 2.5}}
        rig.units(150)
        await rig.until(lambda: rig.glimmer.status()["usage"]["available"] == 150)
        assert rig.glimmer.status()["usage"]["total"] == 600

    run(scenario())


def test_stop_while_it_asks(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.glimmer.give_up_seconds = 30
        rig.script("new", NONE_FREE)
        rig.glimmer.start_on("L4")
        await rig.until(lambda: rig.glimmer.waiting_for_gpu)
        await rig.glimmer.stop()
        assert (rig.glimmer.phase, rig.glimmer.waiting_for_gpu, rig.glimmer.error) == ("off", False, "")

    run(scenario())


def test_no_capacity_is_a_kind_of_colab_error():
    assert issubclass(NoCapacity, ColabError)


def test_model_that_never_loads_is_given_up(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, start_seconds=0.5)
        (tmp_path / "loading").touch()
        rig.glimmer.start_on("L4")
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert "did not start in time" in rig.glimmer.error

    run(scenario())


def test_idle_machine_stops_but_a_request_keeps_it(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, idle_seconds=0.4)
        await rig.ready()
        with rig.glimmer.in_use():
            await asyncio.sleep(0.8)
            assert rig.glimmer.phase == "ready"
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert "idle" in rig.glimmer.notice and not rig.glimmer.error
        assert rig.calls()[-1] == "stop"

    run(scenario())


def test_a_project_task_can_keep_the_machine(tmp_path, monkeypatch):
    async def scenario():
        rig = Rig(tmp_path, idle_seconds=0.6)
        monkeypatch.setattr(main, "glimmer", rig.glimmer)
        await rig.ready()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://studio") as client:
            for _ in range(5):
                await asyncio.sleep(0.25)
                assert (await client.post("/glimmer/keep")).json()["phase"] == "ready"
        await rig.until(lambda: rig.glimmer.phase == "off")

    run(scenario())


def test_losing_the_connection_that_started_the_model_is_harmless(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("serve", "say(started=True); say(serving=True); time.sleep(0.3); lost()")
        await rig.ready()
        await asyncio.sleep(0.8)
        assert rig.glimmer.phase == "ready"
        assert rig.calls().count("serve") == 1
        await rig.glimmer.stop()

    run(scenario())


def test_dropped_link_is_made_again(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        (tmp_path / "no-link").touch()
        rig.glimmer.start_on("L4")
        await rig.until(lambda: rig.calls().count("link") >= 2)
        (tmp_path / "no-link").unlink()
        await rig.until(lambda: rig.glimmer.phase == "ready")
        await rig.glimmer.stop()

    run(scenario())


def test_link_is_never_made_to_a_machine_that_is_gone(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        (tmp_path / "no-link").touch()
        rig.script("status", "print(\"[colab] Session 'orvyn-glimmer' not found.\"); sys.exit(1)")
        rig.glimmer.start_on("L4")
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert "took the Colab machine away" in rig.glimmer.error
        assert rig.calls().count("link") == 1

    run(scenario())


def test_silent_machine_is_given_up(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, lost_seconds=0.3)
        await rig.ready()
        (tmp_path / "loading").touch()
        await rig.until(lambda: rig.glimmer.phase == "off")
        assert "Contact" in rig.glimmer.error

    run(scenario())


@pytest.mark.parametrize("wait_for", [None, "new", "setup", "serve", "link"])
def test_stop_at_any_point_ends_the_machine(tmp_path, wait_for):
    async def scenario():
        rig = Rig(tmp_path)
        (tmp_path / "loading").touch()
        if wait_for == "setup":
            rig.script("setup", "time.sleep(30)")
        rig.glimmer.start_on("L4")
        if wait_for:
            await rig.until(lambda: wait_for in rig.calls())
        async with asyncio.timeout(10):
            await rig.glimmer.stop()
        assert (rig.glimmer.phase, rig.glimmer.error) == ("off", "")
        assert not wait_for or rig.calls()[-1] == "stop"

    run(scenario())


def test_requests_reach_the_model_and_stop_with_the_caller(tmp_path, monkeypatch):
    async def scenario():
        rig = Rig(tmp_path)
        monkeypatch.setattr(main, "glimmer", rig.glimmer)
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://studio") as client:
            assert (await client.post("/glimmer/v1/chat/completions", json={})).status_code == 503
            await rig.ready()
            answer = await client.post("/glimmer/v1/chat/completions", json={"model": MODEL})
            assert (answer.status_code, answer.text) == (200, "data: 0\n\ndata: 1\n\n")
            assert answer.headers["content-type"] == "text/event-stream"
            assert json.loads((tmp_path / "request").read_text()) == {"model": MODEL}
            assert (await client.post("/glimmer/v1/chat/completions", json={"x": "bad"})).status_code == 400
        # A caller that leaves midway: the model must notice, and the machine must not count as busy.
        gone = asyncio.Event()

        async def receive():
            if not receive.sent:
                receive.sent = True
                return {"type": "http.request", "body": b'"long"', "more_body": False}
            await gone.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            if message.get("body"):
                gone.set()

        receive.sent = False
        scope = {
            "type": "http", "method": "POST", "path": "/glimmer/v1/chat/completions", "raw_path": b"", "query_string": b"",
            "headers": [], "http_version": "1.1", "scheme": "http", "server": ("studio", 80), "client": ("test", 1), "root_path": "",
        }
        async with asyncio.timeout(10):
            await main.app(scope, receive, send)
        await rig.until((tmp_path / "caller-left").exists)
        assert rig.glimmer._requests == 0
        await rig.glimmer.stop()

    run(scenario())


def test_unreachable_model_is_an_honest_error(tmp_path, monkeypatch):
    rig = Rig(tmp_path)
    monkeypatch.setattr(main, "glimmer", rig.glimmer)
    rig.glimmer.phase = "ready"
    answer = TestClient(main.app).post("/glimmer/v1/chat/completions", json={})
    assert answer.status_code == 502 and "cannot be reached" in answer.json()["error"]["message"]
    assert rig.glimmer._requests == 0


def test_routes_check_input_and_share_colab(monkeypatch):
    client = TestClient(main.app)
    assert client.get("/glimmer/answering").json() == {"answering": False}
    assert client.get("/glimmer/status").json()["model"] == MODEL
    assert client.post("/glimmer/start", json={"gpu": "K80"}).status_code == 422
    assert client.post("/glimmer/chats", json={"on": True}).status_code == 409
    assert client.post("/glimmer/chats", json={"on": False}).status_code == 200
    monkeypatch.setattr(main.h3, "phase", "ready")
    refused = client.post("/glimmer/start", json={})
    assert refused.status_code == 409 and "Video" in refused.json()["detail"]
    monkeypatch.setattr(main.h3, "phase", "off")
    monkeypatch.setattr(main.glimmer, "phase", "ready")
    for path, body in (("/colab/start", {}), ("/h3/jobs", {"prompt": "a red fox"})):
        refused = client.post(path, json=body)
        assert refused.status_code == 409 and "Muse Glimmer" in refused.json()["detail"]


@pytest.mark.parametrize("gpu", GPUS)
def test_server_uses_exactly_the_files_that_setup_downloads(gpu):
    options = server_options(gpu)
    assert [option for option in options if option.endswith(".gguf")] == list(GPUS[gpu].files)
    assert ("--mmproj" in options) == (VISION in GPUS[gpu].files)
    assert all(file in BYTES for file in GPUS[gpu].files) and MODEL in options


def test_routes_accept_every_gpu():
    offered = main.GlimmerStart.model_json_schema()["properties"]["gpu"]["enum"]
    assert offered == ["any", *GPUS]


# The part that runs on the Colab machine.


def make_tar(names: dict[str, bytes]) -> bytes:
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        for name, content in names.items():
            member = tarfile.TarInfo(name)
            member.size = len(content)
            archive.addfile(member, io.BytesIO(content))
    return data.getvalue()


def test_only_the_wanted_files_are_unpacked(tmp_path, monkeypatch):
    monkeypatch.setattr(glimmer_worker, "PROGRAM", tmp_path / "app/llama-server")
    (tmp_path / "app").mkdir()
    (tmp_path / "tar").write_bytes(make_tar({"app/llama-server": b"program", "etc/passwd": b"no"}))
    glimmer_worker.unpack(tmp_path / "tar", "app/")
    with zipfile.ZipFile(tmp_path / "wheel", "w") as wheel:
        wheel.writestr("nvidia/cublas/lib/libcublas.so.12", "library")
        wheel.writestr("nvidia/cublas/LICENSE", "text")
    glimmer_worker.unpack(tmp_path / "wheel", "/libcublas")
    assert sorted(path.name for path in (tmp_path / "app").iterdir()) == ["libcublas.so.12", "llama-server"]


def test_damaged_download_is_refused(tmp_path):
    source = tmp_path / "source"
    source.write_bytes(b"program")
    digest = hashlib.sha256(b"program").hexdigest()
    glimmer_worker.download(source.as_uri(), digest, tmp_path / "copy", {})
    assert (tmp_path / "copy").read_bytes() == b"program"
    with pytest.raises(RuntimeError, match="damaged"):
        glimmer_worker.download(source.as_uri(), "0" * 64, tmp_path / "copy", {})


@pytest.mark.parametrize(
    ("log", "reason"),
    [
        ("0.1 I loading\n0.2 E CUDA error: out of memory\n0.3 E srv: exiting\nbacktrace", "CUDA error: out of memory"),
        ("starting\nkilled\n", "killed"),
        ("", "no details were given"),
    ],
)
def test_server_error_names_the_first_cause(tmp_path, monkeypatch, log, reason):
    monkeypatch.setattr(glimmer_worker, "LOG", tmp_path / "log")
    (tmp_path / "log").write_text(log)
    assert glimmer_worker.server_error() == reason
