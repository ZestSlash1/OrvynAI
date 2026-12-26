"""Starts, watches and stops Google Colab GPU machines.

Uses Google's own `colab` command line tool. A running machine costs compute
units, so every way out of `_run` stops it: a failed start, a worker that goes
away, an idle timeout, the Stop button and a restart of this service.
"""

import asyncio
import base64
import json
import os
import re
import shutil
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, ClassVar

SESSION = "orvyn-studio"
# The GPU proxy keeps listing a stopped worker for up to about a minute.
SETTLE_SECONDS = 90
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
# How the tool words the two ways in which Google turns a request down for now.
NONE_FREE = re.compile(r"HTTP 50[234] while allocating")
ONE_AT_A_TIME = re.compile(r"Allocation refused")
NOT_OFFERED = re.compile(r"Backend rejected accelerator")
SEND_TRIES = 3
CONNECTION_LOST = "Connection was lost."
# Below this a machine is not worth starting, and with this little time left its work moves elsewhere.
LEAST_UNITS = 0.5
LAST_MINUTES = 10

ANY = "any"  # whichever Google has free, in this order: the usual one, then the cheapest first
ORDER = ("L4", "T4", "G4", "A100")
ANY_NOTE = "The first one that is free: L4, then T4, G4 and A100"

PLAN_UNITS = 600  # what the bar counts as full, like Studio's own: a month of Colab Pro+
KNOWN_RATES = {"T4": 1.32}  # units an hour, as measured. Others are learned when they run
USED_UP = "Your Colab units are used up"
GPU_NOTES = {
    "L4": "The usual choice",
    "T4": "Nearly always free and uses fewer units, but slower",
    "G4": "Faster, and uses more units an hour",
    "A100": "Faster, and uses more units an hour",
}


class ColabError(Exception):
    """A Colab problem, worded for the person using the page."""


class NoCapacity(ColabError):
    """Google turned the request down for now. The same request can work a little later."""

    def __init__(self, why: str) -> None:
        super().__init__(f"{why}. Try again in a few minutes.")
        self.why = why


class NoneFree(NoCapacity):
    """Google has none of this kind of GPU for now. It may have another kind."""


class NotOffered(ColabError):
    """Google does not give this account this kind of GPU. It may give another kind."""


class ConnectionLost(ColabError):
    """Contact ended while work was running. The machine may still be doing it."""


@dataclass(frozen=True)
class ColabConfig:
    home: Path
    register_token: str
    gpu: str = "L4"
    idle_seconds: float = 5 * 60
    # The worker stops itself when idle; this service steps in only if it did not.
    idle_grace_seconds: float = 15 * 60
    start_seconds: float = 25 * 60
    lost_seconds: float = 5 * 60
    poll_seconds: float = 15
    usage_seconds: float = 60
    command: tuple[str, ...] = ("colab",)

    @property
    def notebook(self) -> Path:
        return self.home / "colab-worker.ipynb"

    @property
    def credentials(self) -> Path:
        return self.home / ".local/share/python_keyring/keyring_pass.cfg"


def config_from_env() -> ColabConfig:
    return ColabConfig(
        home=Path(os.environ.get("COLAB_HOME", "/data")),
        register_token=os.environ.get("ORVYN_REGISTER_TOKEN", "").strip(),
        gpu=os.environ.get("COLAB_GPU", "L4").strip(),
        idle_seconds=float(os.environ.get("COLAB_IDLE_MINUTES", "5")) * 60,
    )


def parse_usage(text: str) -> dict[str, float]:
    """Read the balance and hourly rate from `colab usage`."""
    balance = re.search(r"Current balance: ([\d.]+)", text)
    rate = re.search(r"Usage rate: ([\d.]+)", text)
    if not balance or not rate:
        raise ColabError("Colab returned a balance this page cannot read.")
    return {"available": float(balance[1]), "rate": float(rate[1])}


async def run_tool(config: ColabConfig, *args: str, timeout: float, env: dict[str, str] | None = None) -> tuple[int, str]:
    """Run one `colab` command to its end. Returns its exit code and what it printed."""
    process = await asyncio.create_subprocess_exec(
        *config.command, *args, env=os.environ | (env or {}),
        stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
    )
    try:
        output, _ = await asyncio.wait_for(process.communicate(), timeout)
    except TimeoutError as exc:
        raise ColabError(f"Colab did not answer within {timeout:.0f} seconds.") from exc
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    return process.returncode or 0, output.decode(errors="replace")


@dataclass
class Balance:
    """The account's compute units. Google is asked at most once in `usage_seconds`, and only while someone looks."""

    config: ColabConfig
    units: dict[str, float] | None = field(default=None, init=False)  # None while unknown
    error: str = field(default="", init=False)
    _read_at: float | None = field(default=None, init=False)
    _reading: asyncio.Task[None] | None = field(default=None, init=False, repr=False)

    @property
    def is_used_up(self) -> bool:
        """Whether too little is left to work with. Google takes a machine away without a word when nothing is left."""
        if not self.units:
            return False
        return self.units["available"] <= max(LEAST_UNITS, self.units["rate"] * LAST_MINUTES / 60)

    def latest(self) -> dict[str, float] | None:
        """What is known now. A newer figure is asked for beside this when it is time."""
        now = time.monotonic()
        fresh = self._read_at is not None and now - self._read_at < self.config.usage_seconds
        if not fresh and self.config.credentials.is_file():
            self._read_at = now
            self._reading = asyncio.create_task(self._read())
        return self.units

    async def settle(self) -> None:
        """Wait for a figure that was asked for."""
        if self._reading:
            await asyncio.wait([self._reading])

    def forget(self) -> None:
        """Ask again next time, because the rate just changed."""
        self._read_at = None

    async def _read(self) -> None:
        try:
            code, text = await run_tool(self.config, "usage", timeout=60)
            if code:
                raise ColabError(f"Could not read your Colab balance: {last_line(text)}")
            self.units, self.error = parse_usage(text), ""
        except ColabError as exc:
            self.error = str(exc)  # the last figure stays: forgetting that nothing is left would start work again


def last_line(text: str) -> str:
    lines = [line.strip() for line in ANSI.sub("", text).splitlines() if line.strip()]
    return lines[-1][:300] if lines else "no details were given"


def worker_state(health: dict[str, Any] | None) -> tuple[bool, bool]:
    """Return (the Colab image worker is online, it is busy)."""
    if not health:
        return False, False
    online = bool(health.get("kandinsky_remote_reachable")) and health.get("remote_provider") == "colab"
    return online, online and bool(health.get("busy"))


@dataclass
class Machine:
    """One Colab machine, from start to stop. Subclasses say what it does in between."""

    config: ColabConfig
    session: ClassVar[str]
    # For `_remote`: the file it runs on the machine, how that file marks the
    # lines that report progress, and the variable that carries its task.
    worker: ClassVar[Path]
    mark: ClassVar[str]
    task_variable: ClassVar[str]
    create_env: ClassVar[dict[str, str]] = {}  # settings for the tool when it asks for a machine
    phase: str = field(default="off", init=False)  # off, starting, ready, stopping
    error: str = field(default="", init=False)
    notice: str = field(default="", init=False)
    start_wait: float = field(default=90, init=False)  # seconds for the worker to say it started
    _started: float = field(default=0, init=False)
    _last_used: float = field(default=0, init=False)
    _stopped: float | None = field(default=None, init=False)
    _task: asyncio.Task[None] | None = field(default=None, init=False, repr=False)
    balance: Balance = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self.balance = Balance(self.config)

    def missing(self) -> list[str]:
        raise NotImplementedError

    async def _serve(self) -> str:
        """Use the machine until it should stop. Returns why it stopped."""
        raise NotImplementedError

    async def _cleanup(self) -> None:
        """Runs after `_serve` ends for any reason, before the machine is stopped."""

    def _show(self, phase: str, step: int | None = None) -> None:
        """Called with each step that work on the machine reports."""

    def status(self) -> dict[str, Any]:
        return {
            "phase": self.phase,
            "error": self.error,
            "notice": self.notice,
            "missing": self.missing(),
            "gpu": self.config.gpu,
            "elapsed": round(time.monotonic() - self._started) if self.phase in ("starting", "ready") else 0,
            "idle_minutes": round(self.config.idle_seconds / 60),
        }

    def start(self) -> None:
        if self.phase != "off":
            raise ColabError("Colab is already starting, running or stopping.")
        if self.missing():
            raise ColabError("Colab is not set up yet.")
        self._begin()
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        if self._task and not self._task.done():
            # Cancelling twice would interrupt the cleanup that stops the machine.
            if self.phase != "stopping":
                self.phase = "stopping"
                self._task.cancel()
            await asyncio.wait([self._task])
            self.phase = "off"  # also when it was cancelled before it began

    async def stop_leftover(self) -> None:
        """Stop a machine that an earlier run of this service left behind."""
        if not self.config.credentials.is_file():
            return
        self.phase = "stopping"
        try:
            _, text = await self._cli("sessions", timeout=60)
            if f"[{self.session}]" in text:
                await self._release()
        except ColabError as exc:
            self.error = str(exc)
        finally:
            self.phase = "off"

    def touch(self) -> None:
        self._last_used = time.monotonic()

    def _begin(self) -> None:
        self.phase, self.error, self.notice = "starting", "", ""
        self._started = self._last_used = time.monotonic()

    async def _run(self) -> None:
        try:
            await self._create_machine()
            self.notice = await self._serve()
        except ColabError as exc:
            self.error = str(exc)
        except asyncio.CancelledError:
            self.notice = "Colab is stopped."  # Stop button or service shutdown
        finally:
            self.phase = "stopping"
            await self._cleanup()
            await self._release_or_report()
            self.phase = "off"
            self._stopped = time.monotonic()

    async def _create_machine(self) -> None:
        creating = asyncio.create_task(
            self._cli("new", "-s", self.session, "--gpu", self.config.gpu, timeout=600, env=self.create_env)
        )
        try:
            code, text = await asyncio.shield(creating)
        except asyncio.CancelledError:
            # Killing this request halfway could leave a machine nobody can stop.
            await creating
            raise
        if code and NONE_FREE.search(text):
            raise NoneFree(f"Google has no {self.config.gpu} free right now")
        if code and ONE_AT_A_TIME.search(text):
            raise NoCapacity("Google gives you one GPU machine at a time, and another one of yours may still be running")
        if code and NOT_OFFERED.search(text):
            raise NotOffered(f"Google does not give your account a {self.config.gpu} now.")
        if code:
            raise ColabError(f"Google could not start a {self.config.gpu} machine: {last_line(text)}")

    async def _release(self) -> None:
        code, text = await self._cli("stop", "-s", self.session, timeout=60)
        if not code or "not found" in text:
            return
        # An idle worker releases its own machine, and stopping it again fails.
        listed_code, listed = await self._cli("sessions", timeout=60)
        if listed_code or f"[{self.session}]" in listed or "[?]" in listed:
            raise ColabError(last_line(text))

    async def _release_or_report(self) -> None:
        try:
            await self._release()
        except ColabError as exc:
            self.error = f"Could not stop the Colab machine, so it may still be using credits. Stop it in Colab. ({exc})"

    async def _cli(self, *args: str, timeout: float, env: dict[str, str] | None = None) -> tuple[int, str]:
        return await run_tool(self.config, *args, timeout=timeout, env=env)

    async def _remote(self, task: dict[str, Any], silence: float) -> dict[str, Any]:
        """Run one worker action on the machine. Returns everything it reported."""
        # The `colab` tool sometimes loses its connection before it sends anything.
        # Nothing has run then, so sending the same work again is safe.
        for _ in range(SEND_TRIES):
            reported = await self._send(task, silence)
            if reported:
                break
        else:
            raise ColabError("Could not reach the Colab machine. Try again, or stop the machine and start over.")
        if "error" in reported:
            raise ColabError(reported["error"])
        if not reported.get("done"):
            raise ConnectionLost("The connection to Colab was lost before the work was finished.")
        return reported

    async def _send(self, task: dict[str, Any], silence: float) -> dict[str, Any]:
        """Send one action and follow it. Returns {} when it never started."""
        process = await self._launch(task, silence)
        reported: dict[str, Any] = {}
        try:
            while True:
                limit = silence if reported else self.start_wait
                line = (await asyncio.wait_for(process.stdout.readline(), limit)).decode(errors="replace")
                # After losing its connection the tool prints this but may never exit.
                if not line or CONNECTION_LOST in line:
                    break
                if line.startswith(self.mark):
                    event = json.loads(line.removeprefix(self.mark))
                    reported |= event
                    if "phase" in event:
                        self._show(event["phase"], event.get("step"))
        except TimeoutError:
            pass  # silent for too long; the caller sees that it never started or finished
        finally:
            if process.returncode is None:
                process.kill()
            await process.wait()
        return reported

    async def _launch(self, task: dict[str, Any], silence: float) -> asyncio.subprocess.Process:
        payload = base64.b64encode(json.dumps(task).encode()).decode()
        launching = asyncio.create_task(asyncio.create_subprocess_exec(
            *self.config.command, "exec", "-s", self.session, "-f", str(self.worker),
            "--timeout", f"{silence:.0f}", "--env", f"{self.task_variable}={payload}",
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            limit=2**20, env=os.environ | {"PYTHONUNBUFFERED": "1"},  # so progress arrives as it happens
        ))
        try:
            return await asyncio.shield(launching)
        except asyncio.CancelledError:
            # As in Colab._serve: let the launch finish, then stop it.
            process = await launching
            process.kill()
            await process.wait()
            raise


@dataclass
class GpuSeeker(Machine):
    """A machine that keeps asking for a GPU: one kind, or whichever Google has free."""

    create_env = {"COLAB_CLI_ASSIGN_RETRIES": "0"}  # `_create_machine` asks again itself
    ask_again_seconds: float = field(default=20, kw_only=True)
    give_up_seconds: float = field(default=30 * 60, kw_only=True)  # of asking for a GPU that Google has none of
    give_up_any_seconds: float = field(default=10 * 60, kw_only=True)  # when it has none of any kind
    step: str = field(default="", init=False)
    percent: int | None = field(default=None, init=False)
    waiting_for_gpu: bool = field(default=False, init=False)
    _wanted_gpu: str = field(default=ANY, init=False)

    def status(self) -> dict[str, Any]:
        return super().status() | {
            "gpu": self.config.gpu if self._wanted_gpu == ANY else self._wanted_gpu, "gpu_choice": self._wanted_gpu,
            "gpus": [{"id": ANY, "note": ANY_NOTE}, *({"id": name, "note": GPU_NOTES[name]} for name in ORDER)],
            "step": self.step, "percent": self.percent, "waiting_for_gpu": self.waiting_for_gpu,
            "usage": self._usage(), "out_of_units": self.balance.is_used_up,
        }

    def _usage(self) -> dict[str, Any] | None:
        units = self.balance.latest()
        return units and units | {"total": max(PLAN_UNITS, units["available"]), "rates": self._rates()}

    def _rates(self) -> dict[str, float]:
        """What each kind of GPU used in an hour when it last ran."""
        saved = self.config.home / "gpu-rates.json"
        return KNOWN_RATES | (json.loads(saved.read_text()) if saved.is_file() else {})

    def _learn_rate(self) -> None:
        units = self.balance.latest()
        rates = self._rates()
        if units and units["rate"] > 0 and rates.get(self.config.gpu) != units["rate"]:
            (self.config.home / "gpu-rates.json").write_text(json.dumps(rates | {self.config.gpu: units["rate"]}))

    def start_on(self, gpu: str) -> None:
        """Start on this kind of GPU, or on any. While Google has none of another kind, ask for this one instead."""
        if not self.waiting_for_gpu:
            self.start()
        self._wanted_gpu = gpu
        if gpu == ANY:
            self.config = replace(self.config, gpu=ORDER[0])
        self._show(f"Asking Google for a GPU ({self.config.gpu if gpu == ANY else gpu})")

    async def _create_machine(self) -> None:
        """Ask until Google has a GPU. The model at home keeps answering chats meanwhile."""
        self.balance.latest()
        await self.balance.settle()
        if self.balance.is_used_up:
            raise ColabError(f"{USED_UP}.")
        began = time.monotonic()
        try:
            while refusal := await self._ask_for(wanted := self._wanted_gpu):
                if time.monotonic() - began >= (self.give_up_any_seconds if wanted == ANY else self.give_up_seconds):
                    raise refusal
                if self._wanted_gpu == wanted:
                    self._show(f"{refusal.why}. Still asking")
                    await asyncio.sleep(self.ask_again_seconds)
        finally:
            self.waiting_for_gpu = False
        self._wanted_gpu = self.config.gpu  # another kind may have been chosen just as this one came
        self._started = time.monotonic()  # from here on the machine uses units

    async def _ask_for(self, wanted: str) -> NoCapacity | None:
        """Ask once for this kind of GPU, or for each kind in turn. Returns why there is none, or None when one came."""
        if wanted != ANY:
            self.config = replace(self.config, gpu=wanted)
            try:
                await super()._create_machine()
            except NoCapacity as exc:
                self.waiting_for_gpu = True
                return exc
            return None
        refusals: list[ColabError] = []
        for gpu in ORDER:
            if refusals:
                self._show(f"Google has no {self.config.gpu} for you right now. Asking for a {gpu}")
            self.config = replace(self.config, gpu=gpu)
            try:
                await super()._create_machine()
                return None
            except (NoCapacity, NotOffered) as exc:
                refusals.append(exc)
                self.waiting_for_gpu = True
            if self._wanted_gpu != wanted:  # one kind was chosen meanwhile
                return NoCapacity("Google has none so far")
        later = [refusal for refusal in refusals if isinstance(refusal, NoCapacity)]
        if not later:
            raise ColabError("Google does not give your account a GPU now.")
        return next((refusal for refusal in later if not isinstance(refusal, NoneFree)), NoneFree("Google has no GPU free right now"))

    def _show(self, phase: str, step: int | None = None) -> None:
        self.step, self.percent = phase, step


@dataclass
class Colab(GpuSeeker):
    """The Kandinsky SR worker, which registers itself with the GPU proxy."""

    session = SESSION
    read_health: Callable[[], Awaitable[dict[str, Any] | None]]
    _worker: asyncio.subprocess.Process | None = field(default=None, repr=False)

    def missing(self) -> list[str]:
        checks = {
            "signin": self.config.credentials.is_file(),
            "notebook": self.config.notebook.is_file(),
            "token": bool(self.config.register_token),
        }
        return [name for name, done in checks.items() if not done]

    def status(self) -> dict[str, Any]:
        return super().status() | {
            "just_stopped": self._stopped is not None and time.monotonic() - self._stopped < SETTLE_SECONDS,
            "usage_error": self.balance.error,
        }

    async def close(self) -> None:
        """Stop the machine and let a balance lookup finish before shutdown."""
        await self.stop()
        await self.balance.settle()

    async def _serve(self) -> str:
        # Python can hang when a command is cancelled while it is being launched,
        # so let the launch finish before acting on a cancellation.
        launching = asyncio.create_task(self._launch_worker())
        try:
            self._worker = await asyncio.shield(launching)
        except asyncio.CancelledError:
            self._worker = await launching
            raise
        return await self._watch(self._worker)

    async def _cleanup(self) -> None:
        if self._worker and self._worker.returncode is None:
            self._worker.kill()
            await self._worker.wait()
        self._worker = None
        self.balance.forget()
        self._show("")

    async def _launch_worker(self) -> asyncio.subprocess.Process:
        # The tool writes its output notebook beside the input, so run a copy.
        run_dir = self.config.home / "run"
        run_dir.mkdir(parents=True, exist_ok=True)
        notebook = run_dir / "worker.ipynb"
        shutil.copyfile(self.config.notebook, notebook)
        with (run_dir / "worker.log").open("wb") as log:
            return await asyncio.create_subprocess_exec(
                *self.config.command, "exec", "-s", self.session, "-f", str(notebook), "--timeout", "0",
                "--env", f"ORVYN_REGISTER_TOKEN={self.config.register_token}",
                "--env", f"KANDINSKY_IDLE_TIMEOUT_SEC={self.config.idle_seconds:.0f}",
                stdin=asyncio.subprocess.DEVNULL, stdout=log, stderr=asyncio.subprocess.STDOUT,
            )

    async def _watch(self, worker: asyncio.subprocess.Process) -> str:
        """Follow the worker until the machine should stop. Returns why."""
        last_online = 0.0
        while True:
            await asyncio.sleep(self.config.poll_seconds)
            online, busy = worker_state(await self.read_health())
            now = time.monotonic()
            if online:
                if self.phase == "starting":
                    self.phase = "ready"
                    self.touch()
                last_online = now
                self._learn_rate()
                if busy:
                    self.touch()
                if now - self._last_used >= self.config.idle_seconds + self.config.idle_grace_seconds:
                    return "Colab stopped because it was idle."
            elif self.phase == "ready":
                if worker.returncode is not None or now - last_online >= self.config.lost_seconds:
                    return "Colab stopped after its worker shut down, which it does when idle."
            elif worker.returncode:
                raise ColabError(f"The worker notebook failed: {self._worker_error()}")
            elif now - self._started >= self.config.start_seconds:
                raise ColabError("The worker did not come online in time, so Colab was stopped.")

    def _worker_error(self) -> str:
        text = (self.config.home / "run/worker.log").read_text(errors="replace")
        return last_line(text.replace(self.config.register_token, "[token]"))
