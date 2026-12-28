"""Picture and prompt writer tests against a fake `colab` command and a fake model gateway."""

import asyncio
import os
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("UPSCAYL_REMOTE_URL", "http://127.0.0.1:9")
os.environ.setdefault("UPSCAYL_TOKEN", "test")

from fastapi.testclient import TestClient  # noqa: E402

from app import images_worker, main, writer  # noqa: E402
from app.colab import ColabConfig, ColabError  # noqa: E402
from app.images import Images  # noqa: E402
from app.writer import Writer, WriterError, messages, read_answer  # noqa: E402

FAKE = """
import base64, json, pathlib, sys, time
home, command, args = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
task = {}
if command == "exec":
    task = json.loads(base64.b64decode(args[args.index("--env") + 1].removeprefix("IMAGES_TASK=")))
    (home / "task.json").write_text(json.dumps(task))
name = task.get("action", command)
with (home / "calls").open("a") as calls:
    calls.write(name + "\\n")
say = lambda **event: print("@images " + json.dumps(event), flush=True)
script = home / f"{name}.py"
if script.exists():
    exec(script.read_text())
elif name == "setup":
    say(started=True); say(phase="Downloading the model", step=40); say(done=True)
elif name == "make":
    say(started=True); say(phase="Making the picture", step=50); say(width=1184, height=880); say(done=True)
elif command == "download":
    pathlib.Path(args[-1]).write_bytes(b"picture")
elif command == "usage":
    print("Current balance: 412.50 compute units\\nUsage rate: 2.00/hr")
"""


class Rig:
    def __init__(self, home: Path, **overrides):
        self.home = home
        (home / "fake.py").write_text(FAKE)
        config = ColabConfig(home, "", command=(sys.executable, str(home / "fake.py"), str(home)), **({"idle_seconds": 30} | overrides))
        config.credentials.parent.mkdir(parents=True)
        config.credentials.write_text("x")
        self.images = Images(config, give_up_seconds=0, give_up_any_seconds=0, ask_again_seconds=0.05)

    def script(self, name: str, code: str) -> None:
        (self.home / f"{name}.py").write_text(code)

    def calls(self) -> list[str]:
        return [call for call in (self.home / "calls").read_text().split() if call != "usage"]

    async def until(self, condition) -> None:
        async with asyncio.timeout(20):
            while not condition():
                await asyncio.sleep(0.01)

    async def finish(self, job):
        await self.until(lambda: not job.active)
        return job


def run(rig, scenario) -> None:
    async def whole():
        try:
            await scenario()
        finally:
            await rig.images.stop()
            await rig.images.balance.settle()

    asyncio.run(whole())


def test_edits_photos_and_keeps_the_machine_for_the_next_one(tmp_path):
    rig = Rig(tmp_path)

    async def scenario():
        job = await rig.finish(rig.images.submit("make it autumn", "photo", 7, [b"one", b"two"], "any"))
        assert (job.status, job.width, job.height) == ("done", 1184, 880)
        assert rig.images.picture(job.id).read_bytes() == b"picture"
        assert not list((tmp_path / "images/photos").iterdir())  # photos are not kept
        assert rig.calls() == ["new", "setup", "upload", "upload", "make", "download"]
        again = await rig.finish(rig.images.submit("a boat", "wide", 8, [], "any"))
        assert again.status == "done" and rig.calls().count("setup") == 1
        assert rig.images.phase == "ready" and rig.images.status()["usage"]["rates"]["L4"] == 2.0

    run(rig, scenario)
    assert rig.images.phase == "off" and rig.calls()[-1] == "stop"


def test_a_failed_picture_leaves_the_machine_running(tmp_path):
    rig = Rig(tmp_path)
    rig.script("make", "say(started=True); say(error='This GPU has too little memory')")

    async def scenario():
        job = await rig.finish(rig.images.submit("x", "square", 1, [], "L4"))
        assert (job.status, job.error, rig.images.phase) == ("error", "This GPU has too little memory", "ready")

    run(rig, scenario)


def test_takes_another_gpu_when_the_first_kind_is_not_free(tmp_path):
    rig = Rig(tmp_path)
    rig.script("new", "sys.exit('HTTP 503 while allocating') if 'L4' in args else None")

    async def scenario():
        job = await rig.finish(rig.images.submit("x", "square", 1, [], "any"))
        assert (job.status, rig.images.status()["gpu"]) == ("done", "T4")

    run(rig, scenario)


def test_stops_when_the_units_run_out(tmp_path):
    rig = Rig(tmp_path, usage_seconds=0)
    rig.script("download", "pathlib.Path(args[-1]).write_bytes(b'x'); (home / 'low').touch()")
    rig.script("usage", "print(f\"Current balance: {0.2 if (home / 'low').exists() else 50} compute units\\nUsage rate: 2/hr\")")

    async def scenario():
        job = await rig.finish(rig.images.submit("x", "square", 1, [], "L4"))
        await rig.until(lambda: rig.images.phase == "off")
        assert job.status == "done" and "used up" in rig.images.notice and rig.images.status()["out_of_units"]

    run(rig, scenario)


def test_one_picture_at_a_time_and_stop_ends_it(tmp_path):
    rig = Rig(tmp_path)
    rig.script("make", "say(started=True); time.sleep(30)")

    async def scenario():
        job = rig.images.submit("x", "square", 1, [b"photo"], "L4")
        with pytest.raises(ColabError):
            rig.images.submit("y", "square", 1, [], "L4")
        await rig.until(lambda: job.status == "running")
        await rig.images.stop()
        assert job.status == "error" and not list((tmp_path / "images/photos").iterdir())

    run(rig, scenario)


@pytest.mark.parametrize("shape", [(1, 1), (16, 9), (9, 16), (3000, 4000), (640, 427), (5000, 200)])
def test_sizes_keep_the_shape_and_fit_the_model(shape):
    width, height = images_worker.size_for(shape)
    assert width % 16 == height % 16 == 0
    assert 0.9 < width * height / images_worker.PIXELS < 1.1
    assert width / height == pytest.approx(shape[0] / shape[1], rel=0.05)


def test_api_checks_photos_and_takes_turns_with_the_other_machines(monkeypatch):
    client = TestClient(main.app)
    photo = ("photos", ("a.txt", b"x", "text/plain"))
    assert client.post("/images/jobs", data={"prompt": "x"}, files=[photo]).status_code == 400
    five = [("photos", ("a.jpg", b"x", "image/jpeg"))] * 5
    assert client.post("/images/jobs", data={"prompt": "x"}, files=five).status_code == 400
    assert client.post("/images/jobs", data={"prompt": "x", "shape": "round"}).status_code == 422
    monkeypatch.setattr(main.glimmer, "phase", "ready")
    refused = client.post("/images/jobs", data={"prompt": "x"})
    assert refused.status_code == 409 and "Muse Glimmer" in refused.json()["detail"]
    assert main._colab_taken_by(main.images) == "Muse Glimmer"
    monkeypatch.setattr(main.glimmer, "phase", "off")
    assert client.post("/prompts", data={"model": "glimmer", "action": "improve", "text": "x"}).status_code == 409


def test_photos_come_in_a_message_before_the_request():
    talk = messages("photos", "edit", "autumn", "watercolour", [("image/jpeg", b"x"), ("image/png", b"y")])
    assert [turn["role"] for turn in talk] == ["system", "user", "assistant", "user"]
    assert [part["type"] for part in talk[1]["content"]] == ["text", "image_url", "image_url"]
    assert isinstance(talk[-1]["content"], str) and "autumn" in talk[-1]["content"] and "watercolour" in talk[-1]["content"]


@pytest.mark.parametrize(("content", "prompts"), [
    ("</think>A cat.", ["A cat."]),
    ("<think>hm</think>\n\"A cat.\"", ["A cat."]),
    ("One\n===\nTwo\n===\nThree\n===\nFour", ["One", "Two", "Three"]),
])
def test_reads_what_the_model_wrote(content, prompts):
    assert read_answer({"choices": [{"message": {"content": content}}]}) == prompts


@pytest.mark.parametrize("content", ["", None, "</think>", "REFUSED"])
def test_an_unusable_answer_is_an_error(content):
    with pytest.raises(WriterError):
        read_answer({"choices": [{"message": {"content": content}}]})


def test_asks_the_chosen_model_and_words_a_failure(monkeypatch):
    seen = []

    def gateway(request):
        seen.append(request)
        return httpx.Response(200 if len(seen) == 1 else 503, json={"choices": [{"message": {"content": "A cat."}}]})

    real = httpx.AsyncClient
    monkeypatch.setattr(writer.httpx, "AsyncClient", lambda **options: real(transport=httpx.MockTransport(gateway), **options))
    pen = Writer("http://gateway", "key", {"qwen": "qwen-at-home"})
    assert asyncio.run(pen.write("qwen", "improve", "make", "cat", "", [])) == ["A cat."]
    assert b'"model":"qwen-at-home"' in seen[0].content and seen[0].headers["authorization"] == "Bearer key"
    with pytest.raises(WriterError, match="503"):
        asyncio.run(pen.write("qwen", "improve", "make", "cat", "", []))


def test_every_script_the_page_asks_for_is_served():
    import re

    client = TestClient(main.app)
    scripts = re.findall(r'<script src="([^"]+)"', client.get("/").text)
    assert len(scripts) == 3
    for script in scripts:
        answer = client.get(f"/{script}")
        assert answer.status_code == 200, script
        assert answer.headers["content-type"].startswith("text/javascript")
