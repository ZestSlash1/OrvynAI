"""Starts, watches and stops Google Colab GPU machines.

Uses Google's own `colab` command line tool. A running machine costs compute
units, so every way out of `_run` stops it: a failed start, a worker that goes
away, an idle timeout, the Stop button and a restart of this service.
"""

import asyncio
import os
import re
import shutil
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, ClassVar

SESSION = "orvyn-studio"
# The GPU proxy keeps listing a stopped worker for up to about a minute.
SETTLE_SECONDS = 90
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


class ColabError(Exception):
    """A Colab problem, worded for the person using the page."""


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
    usage_seconds: float = 5 * 60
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
    phase: str = field(default="off", init=False)  # off, starting, ready, stopping
    error: str = field(default="", init=False)
    notice: str = field(default="", init=False)
    _started: float = field(default=0, init=False)
    _last_used: float = field(default=0, init=False)
    _stopped: float | None = field(default=None, init=False)
    _task: asyncio.Task[None] | None = field(default=None, init=False, repr=False)

    def missing(self) -> list[str]:
        raise NotImplementedError

    async def _serve(self) -> str:
        """Use the machine until it should stop. Returns why it stopped."""
        raise NotImplementedError

    async def _cleanup(self) -> None:
        """Runs after `_serve` ends for any reason, before the machine is stopped."""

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
        creating = asyncio.create_task(self._cli("new", "-s", self.session, "--gpu", self.config.gpu, timeout=600))
        try:
            code, text = await asyncio.shield(creating)
        except asyncio.CancelledError:
            # Killing this request halfway could leave a machine nobody can stop.
            await creating
            raise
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

    async def _cli(self, *args: str, timeout: float) -> tuple[int, str]:
        process = await asyncio.create_subprocess_exec(
            *self.config.command, *args,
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
class Colab(Machine):
    """The Kandinsky SR worker, which registers itself with the GPU proxy."""

    session = SESSION
    read_health: Callable[[], Awaitable[dict[str, Any] | None]]
    usage: dict[str, float] | None = None
    usage_error: str = ""
    _usage_read: float | None = None
    _worker: asyncio.subprocess.Process | None = field(default=None, repr=False)
    _usage_task: asyncio.Task[None] | None = field(default=None, repr=False)

    def missing(self) -> list[str]:
        checks = {
            "signin": self.config.credentials.is_file(),
            "notebook": self.config.notebook.is_file(),
            "token": bool(self.config.register_token),
        }
        return [name for name, done in checks.items() if not done]

    def status(self) -> dict[str, Any]:
        self._refresh_usage()
        return super().status() | {
            "just_stopped": self._stopped is not None and time.monotonic() - self._stopped < SETTLE_SECONDS,
            "usage": self.usage,
            "usage_error": self.usage_error,
        }

    async def close(self) -> None:
        """Stop the machine and let a balance lookup finish before shutdown."""
        await self.stop()
        if self._usage_task:
            await self._usage_task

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
        self._usage_read = None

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

    def _refresh_usage(self) -> None:
        now = time.monotonic()
        fresh = self._usage_read is not None and now - self._usage_read < self.config.usage_seconds
        if fresh or not self.config.credentials.is_file():
            return
        self._usage_read = now
        self._usage_task = asyncio.create_task(self._read_usage())

    async def _read_usage(self) -> None:
        try:
            code, text = await self._cli("usage", timeout=60)
            if code:
                raise ColabError(f"Could not read your Colab balance: {last_line(text)}")
            self.usage, self.usage_error = parse_usage(text), ""
        except ColabError as exc:
            self.usage, self.usage_error = None, str(exc)
