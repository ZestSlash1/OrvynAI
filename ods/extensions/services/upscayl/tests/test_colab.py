"""Colab lifecycle tests against a fake `colab` command."""

import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.colab import SESSION, Colab, ColabConfig, ColabError, parse_usage, worker_state  # noqa: E402

ONLINE = {"kandinsky_remote_reachable": True, "remote_provider": "colab"}
FAKE = """
import pathlib, sys, time
home, command = pathlib.Path(sys.argv[1]), sys.argv[2]
with (home / "calls").open("a") as calls:
    calls.write(" ".join(sys.argv[2:]) + "\\n")
script = home / f"{command}.py"
if script.exists():
    exec(script.read_text())
elif command == "exec":
    time.sleep(30)
elif command == "usage":
    print("Current balance: 412.50 compute units\\nUsage rate: 4.00/hr\\nActive assignments: 1")
"""


class Rig:
    def __init__(self, home: Path, **overrides):
        self.home, self.health = home, None
        (home / "fake.py").write_text(FAKE)
        settings = {"poll_seconds": 0.02, "idle_seconds": 30, "idle_grace_seconds": 0, "start_seconds": 30, "lost_seconds": 30} | overrides
        config = ColabConfig(home, "secret-token", command=(sys.executable, str(home / "fake.py"), str(home)), **settings)
        config.credentials.parent.mkdir(parents=True)
        config.credentials.write_text("x")
        config.notebook.write_text("{}")
        self.colab = Colab(config, self.read_health)

    async def read_health(self):
        return self.health

    def script(self, command: str, code: str) -> None:
        (self.home / f"{command}.py").write_text(code)

    def calls(self) -> list[str]:
        path = self.home / "calls"
        return [line.split()[0] for line in path.read_text().splitlines()] if path.exists() else []

    async def until(self, phase: str) -> None:
        async with asyncio.timeout(10):
            while self.colab.phase != phase:
                await asyncio.sleep(0.01)


def test_start_ready_then_stop(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.colab.start()
        with pytest.raises(ColabError):
            rig.colab.start()
        rig.health = ONLINE
        await rig.until("ready")
        await asyncio.gather(rig.colab.stop(), rig.colab.stop())
        assert (rig.colab.phase, rig.colab.error) == ("off", "")
        assert rig.calls().count("stop") == 1
        assert rig.colab.status()["just_stopped"]
        await rig.colab.close()

    asyncio.run(scenario())


def test_stop_while_google_is_creating_the_machine(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("new", "time.sleep(0.4); (home / 'created').touch()")
        rig.colab.start()
        while "new" not in rig.calls():
            await asyncio.sleep(0.01)
        await rig.colab.stop()
        assert (tmp_path / "created").exists()
        assert [call for call in rig.calls() if call != "usage"] == ["new", "stop"]

    asyncio.run(scenario())


def test_stop_while_the_notebook_is_launching(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        launching, launch = asyncio.Event(), rig.colab._launch_worker

        async def observed_launch():
            launching.set()
            return await launch()

        rig.colab._launch_worker = observed_launch
        rig.colab.start()
        await launching.wait()
        async with asyncio.timeout(10):
            await rig.colab.stop()
        assert rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_stop_before_the_start_began(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.colab.start()
        await rig.colab.stop()
        assert (rig.colab.phase, rig.calls()) == ("off", [])

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("overrides", "scripts", "message"),
    [
        ({}, {"new": "print('No L4 available'); sys.exit(1)"}, "No L4 available"),
        ({}, {"exec": "print('bad secret-token'); sys.exit(1)"}, "bad [token]"),
        ({"start_seconds": 0.1}, {}, "did not come online in time"),
    ],
)
def test_failed_start_stops_the_machine(tmp_path, overrides, scripts, message):
    async def scenario():
        rig = Rig(tmp_path, **overrides)
        for command, code in scripts.items():
            rig.script(command, code)
        rig.colab.start()
        await rig.until("off")
        assert message in rig.colab.error
        assert rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_idle_machine_is_stopped_but_a_busy_one_is_not(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, idle_seconds=0.3)
        rig.health = ONLINE | {"busy": True}
        rig.colab.start()
        await rig.until("ready")
        await asyncio.sleep(0.6)
        assert rig.colab.phase == "ready"
        rig.health = ONLINE
        await rig.until("off")
        assert "idle" in rig.colab.notice
        assert rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_lost_worker_is_stopped(tmp_path):
    async def scenario():
        rig = Rig(tmp_path, lost_seconds=0.1)
        rig.health = ONLINE
        rig.colab.start()
        await rig.until("ready")
        rig.health = None
        await rig.until("off")
        assert "shut down" in rig.colab.notice
        assert rig.calls()[-1] == "stop"

    asyncio.run(scenario())


def test_failed_stop_warns_about_credits(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("stop", "print('network down'); sys.exit(1)")
        rig.script("sessions", f"print('[{SESSION}] m-1 | Hardware: L4')")
        rig.colab.start()
        while "new" not in rig.calls():
            await asyncio.sleep(0.01)
        await rig.colab.stop()
        assert "may still be using credits" in rig.colab.error

    asyncio.run(scenario())


def test_machine_that_released_itself_is_not_an_error(tmp_path):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("stop", "print('HTTP 404'); sys.exit(1)")
        rig.script("sessions", "print('[colab] No active sessions found on server.')")
        rig.colab.start()
        while "new" not in rig.calls():
            await asyncio.sleep(0.01)
        await rig.colab.stop()
        assert rig.colab.error == ""

    asyncio.run(scenario())


@pytest.mark.parametrize(("name", "stopped"), [(SESSION, True), ("someone-else", False)])
def test_only_our_leftover_machine_is_stopped(tmp_path, name, stopped):
    async def scenario():
        rig = Rig(tmp_path)
        rig.script("sessions", f"print('[{name}] m-1 | Hardware: L4')")
        await rig.colab.stop_leftover()
        assert ("stop" in rig.calls()) is stopped
        assert rig.colab.phase == "off"

    asyncio.run(scenario())


def test_incomplete_setup_cannot_start(tmp_path):
    rig = Rig(tmp_path)
    rig.colab.config.notebook.unlink()
    assert rig.colab.missing() == ["notebook"]
    with pytest.raises(ColabError):
        rig.colab.start()


def test_usage_and_worker_state():
    assert parse_usage("Current balance: 589.99 compute units\nUsage rate: 4.00/hr") == {"available": 589.99, "rate": 4.0}
    with pytest.raises(ColabError):
        parse_usage("something else")
    assert worker_state({"kandinsky_remote_reachable": True, "remote_provider": "kaggle"}) == (False, False)
    assert worker_state(ONLINE | {"busy": True}) == (True, True)
