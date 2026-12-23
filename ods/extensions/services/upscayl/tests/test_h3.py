"""Video job tests against a fake `colab` command."""

import asyncio
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("UPSCAYL_REMOTE_URL", "http://127.0.0.1:9")
os.environ.setdefault("UPSCAYL_TOKEN", "test")

from fastapi.testclient import TestClient  # noqa: E402

from app import main  # noqa: E402
from app.colab import ColabConfig, ColabError  # noqa: E402
from app.h3 import EXCLUDED_COUNTRIES, H3, KEPT_CLIPS, MACHINE_TRIES, PROGRAM, make_task  # noqa: E402
from app.h3_worker import sampling_step  # noqa: E402

# Answers each worker action like the real machine. `countries` is used up one per machine.
FAKE = """
import base64, json, pathlib, sys, time
home, command, args = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
task = {}
if command == "exec":
    task = json.loads(base64.b64decode(args[args.index("--env") + 1].removeprefix("H3_TASK=")))
with (home / "calls").open("a") as calls:
    calls.write(task.get("action", command) + "\\n")
say = lambda **event: print("@h3 " + json.dumps(event), flush=True)
lost = lambda: (print("RuntimeError: Connection was lost.", flush=True), time.sleep(30))
script = home / f"{task.get('action', command)}.py"
if script.exists():
    exec(script.read_text())
elif task.get("action") == "locate":
    left = (home / "countries").read_text().split()
    (home / "countries").write_text(" ".join(left[1:]))
    say(country=left[0]); say(done=True)
elif command == "exec":
    say(phase="Making the video", step=3, steps=8); say(done=True)
elif command == "download":
    pathlib.Path(args[-1]).write_bytes(b"clip")
elif command == "sessions":
    print("[colab] No active sessions found on server.")
"""
TASK = make_task("a red fox", "wide", 5, "standard", 7)


class Rig:
    def __init__(self, home: Path, countries: str = "IN", idle_seconds: float = 30):
        self.home = home
        (home / "fake.py").write_text(FAKE)
        (home / "countries").write_text(countries)
        config = ColabConfig(home, "", idle_seconds=idle_seconds, command=(sys.executable, str(home / "fake.py"), str(home)))
        config.credentials.parent.mkdir(parents=True)
        config.credentials.write_text("x")
        self.h3 = H3(config)
        self.h3.folder.mkdir()
        (self.h3.folder / PROGRAM).write_text("x")

    def script(self, action: str, code: str) -> None:
        (self.home / f"{action}.py").write_text(code)

    def calls(self) -> list[str]:
        path = self.home / "calls"
        return path.read_text().split() if path.exists() else []

    async def until(self, condition) -> None:
        async with asyncio.timeout(20):
            while not condition():
                await asyncio.sleep(0.01)


def test_job_starts_the_machine_and_the_next_job_reuses_it(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        first = rig.h3.submit(TASK)
        with pytest.raises(ColabError):
            rig.h3.submit(TASK)
        await rig.until(lambda: not first.active)
        assert (first.status, first.step, rig.h3.phase) == ("done", None, "ready")
        assert rig.h3.clip(first.id).read_bytes() == b"clip"
        second = rig.h3.submit(TASK)
        await rig.until(lambda: not second.active)
        assert second.status == "done"
        await rig.h3.stop()
        assert rig.calls() == ["new", "locate", "upload", "setup", "generate", "download", "generate", "download", "stop"]
        assert (rig.h3.phase, rig.h3.error) == ("off", "")

    asyncio.run(scenario())


def test_excluded_machine_is_swapped_before_anything_is_sent(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, countries="US IN")
        job = rig.h3.submit(TASK)
        await rig.until(lambda: not job.active)
        assert job.status == "done"
        assert rig.calls()[:6] == ["new", "locate", "stop", "new", "locate", "upload"]
        await rig.h3.stop()

    asyncio.run(scenario())


@pytest.mark.parametrize("country", ["DE", "unknown"])
def test_gives_up_when_every_machine_is_excluded(tmp_path, country):
    async def scenario():
        rig = Rig(tmp_path, countries=" ".join([country] * MACHINE_TRIES))
        job = rig.h3.submit(TASK)
        await rig.until(lambda: rig.h3.phase == "off")
        assert job.status == "error" and "licence" in job.error
        assert "upload" not in rig.calls()
        assert rig.calls().count("new") == rig.calls().count("stop") == MACHINE_TRIES

    asyncio.run(scenario())


def test_excluded_countries():
    assert len(EXCLUDED_COUNTRIES) == 30  # 27 EU members, the UK, South Korea and the US
    assert {"US", "GB", "KR", "GR"} <= EXCLUDED_COUNTRIES


@pytest.mark.parametrize(
    ("action", "code", "message"),
    [
        ("setup", "say(started=True); say(error='No GPU'); sys.exit(1)", "No GPU"),
        ("setup", "say(started=True); lost()", "connection to Colab was lost"),
        ("setup", "lost()", "Could not reach"),
        ("upload", "print('disk full'); sys.exit(1)", "disk full"),
        ("new", "print('No L4 available'); sys.exit(1)", "No L4 available"),
    ],
)
def test_failed_start_stops_the_machine_and_explains(tmp_path, action, code, message):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script(action, code)
        job = rig.h3.submit(TASK)
        await rig.until(lambda: rig.h3.phase == "off")
        assert job.status == "error" and message in job.error
        assert rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_failed_clip_keeps_the_machine_for_another_try(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("generate", "say(started=True); say(error='out of memory'); sys.exit(1)")
        job = rig.h3.submit(TASK)
        await rig.until(lambda: not job.active)
        assert (job.status, job.error, rig.h3.phase) == ("error", "out of memory", "ready")
        await rig.h3.stop()

    asyncio.run(scenario())


@pytest.mark.parametrize("failure", ["lost()", "time.sleep(30)", "sys.exit(1)"])
def test_work_that_never_started_is_sent_again(tmp_path, failure):
    async def scenario():
        rig = Rig(tmp_path)
        first = rig.h3.submit(TASK)
        await rig.until(lambda: not first.active)
        rig.h3.start_wait = 1
        rig.script("generate", f"pathlib.Path(script).unlink(); {failure}")
        job = rig.h3.submit(TASK)
        await rig.until(lambda: not job.active)
        assert (job.status, rig.calls().count("generate")) == ("done", 3)
        await rig.h3.stop()

    asyncio.run(scenario())


def test_work_that_started_is_never_sent_twice(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("generate", "say(started=True); lost()")
        job = rig.h3.submit(TASK)
        await rig.until(lambda: not job.active)
        assert (job.status, rig.calls().count("generate"), rig.h3.phase) == ("error", 1, "ready")
        await rig.h3.stop()

    asyncio.run(scenario())


@pytest.mark.parametrize("wait_for", [None, "new", "setup", "generate"])
def test_stop_at_any_point_ends_the_job_and_the_machine(tmp_path, wait_for):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("setup" if wait_for == "setup" else "generate", "time.sleep(30)")
        job = rig.h3.submit(TASK)
        if wait_for:
            await rig.until(lambda: wait_for in rig.calls())
        async with asyncio.timeout(10):
            await rig.h3.stop()
        assert (job.status, rig.h3.phase) == ("error", "off")
        assert "stopped" in job.error
        assert not wait_for or rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_idle_machine_stops(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, idle_seconds=0.3)
        job = rig.h3.submit(TASK)
        await rig.until(lambda: rig.h3.phase == "off")
        assert job.status == "done"
        assert "idle" in rig.h3.notice
        assert rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_only_the_newest_clips_are_kept(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        clips = rig.h3.folder / "clips"
        clips.mkdir()
        for age in range(KEPT_CLIPS + 2):
            (clips / f"old{age}.mp4").write_text("x")
            os.utime(clips / f"old{age}.mp4", (1000 - age, 1000 - age))
        job = rig.h3.submit(TASK)
        await rig.until(lambda: not job.active)
        await rig.h3.stop()
        assert len(list(clips.iterdir())) == KEPT_CLIPS
        assert rig.h3.clip(job.id).exists() and not (clips / f"old{KEPT_CLIPS}.mp4").exists()

    asyncio.run(scenario())


def test_missing_program_blocks_the_start(tmp_path):
    rig = Rig(tmp_path)
    (rig.h3.folder / PROGRAM).unlink()
    assert rig.h3.missing() == ["program"]
    with pytest.raises(ColabError):
        rig.h3.submit(TASK)
    assert rig.h3.job is None


def test_sampling_progress():
    assert sampling_step("  |=====>      | 3/8 - 37.04s/it", 8) == 3
    assert sampling_step("  |=====>      | 3/8 - 1.47it/s", 8) == 3
    assert sampling_step("  |##          | 15/551 -  64.85MB/s", 8) is None


def test_routes_check_input_and_share_colab(monkeypatch):
    client = TestClient(main.app)
    good = {"prompt": "a red fox"}
    for bad in ({}, {"prompt": ""}, good | {"size": "huge"}, good | {"seconds": 60}, good | {"seed": -1}):
        assert client.post("/h3/jobs", json=bad).status_code == 422
    assert client.get("/h3/jobs/nope").status_code == 404
    assert client.get("/h3/jobs/nope/result").status_code == 404
    assert client.get("/h3/jobs/..%2Fsecret/result").status_code in (404, 422)
    monkeypatch.setattr(main.colab, "phase", "ready")
    refused = client.post("/h3/jobs", json=good)
    assert refused.status_code == 409 and "Enhance" in refused.json()["detail"]
    monkeypatch.setattr(main.colab, "phase", "off")
    monkeypatch.setattr(main.h3, "phase", "ready")
    refused = client.post("/colab/start")
    assert refused.status_code == 409 and "Video" in refused.json()["detail"]
