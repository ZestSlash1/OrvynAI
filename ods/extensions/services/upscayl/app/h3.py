"""Makes MiniMax H3 video clips on a Colab machine, one at a time.

A job starts the machine when it is off. The machine then waits for more jobs
and stops when idle. Work is sent with `colab exec`, so no tunnel is needed.
"""

import asyncio
import base64
import json
import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.colab import ColabError, Machine, last_line
from app.h3_worker import MARK

WORKER = Path(__file__).with_name("h3_worker.py")
# Built by colab/minimax-h3-test.ipynb. The name holds the version and GPU type.
PROGRAM = "sd-cli-addada6-cuda89.gz"
REMOTE_PROGRAM = f"/content/{PROGRAM}"
REMOTE_CLIP = "/content/h3/clip.mp4"

# The MiniMax H3 Community License does not cover use in the EU, UK, South Korea or US.
EXCLUDED_COUNTRIES = frozenset(
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB KR US".split()
)
MACHINE_TRIES = 4
SEND_TRIES = 3
CONNECTION_LOST = "Connection was lost."
KEPT_CLIPS = 20

SIZES = {"wide": (960, 544), "tall": (544, 960), "square": (704, 704), "small": (640, 384)}
FRAMES = {2: 56, 5: 124}  # seconds: frames. H3 needs 5 plus a multiple of 17.
QUALITIES = {"standard": "Q4_K", "high": "Q6_K"}
STEPS = 8


@dataclass
class Job:
    task: dict[str, Any]
    id: str = field(default_factory=lambda: secrets.token_hex(8))
    status: str = "queued"  # queued, running, done, error
    phase: str = "Starting Colab"
    step: int | None = None
    error: str = ""

    @property
    def active(self) -> bool:
        return self.status in ("queued", "running")

    def view(self) -> dict[str, Any]:
        return {
            "id": self.id, "status": self.status, "phase": self.phase, "step": self.step, "steps": STEPS,
            "error": self.error, "width": self.task["width"], "height": self.task["height"], "seed": self.task["seed"],
        }


def make_task(prompt: str, size: str, seconds: int, quality: str, seed: int) -> dict[str, Any]:
    width, height = SIZES[size]
    return {
        "action": "generate", "prompt": prompt, "width": width, "height": height, "frames": FRAMES[seconds],
        "quality": QUALITIES[quality], "steps": STEPS, "seed": seed, "output": REMOTE_CLIP,
    }


@dataclass
class H3(Machine):
    session = "orvyn-video"
    job: Job | None = None
    start_wait: float = 90  # seconds for the worker to say it started
    _wake: asyncio.Event = field(default_factory=asyncio.Event, repr=False)

    @property
    def folder(self) -> Path:
        return self.config.home / "h3"

    def clip(self, job_id: str) -> Path:
        return self.folder / "clips" / f"{job_id}.mp4"

    def missing(self) -> list[str]:
        checks = {
            "signin": self.config.credentials.is_file(),
            "program": (self.folder / PROGRAM).is_file(),
        }
        return [name for name, done in checks.items() if not done]

    def status(self) -> dict[str, Any]:
        return super().status() | {"job": self.job.view() if self.job else None}

    def submit(self, task: dict[str, Any]) -> Job:
        if self.job and self.job.active:
            raise ColabError("A video is already being made.")
        if self.phase not in ("off", "ready"):
            raise ColabError("The video machine is still stopping. Try again in a minute.")
        if self.phase == "off":
            self.start()
        self.job = Job(task)
        self._wake.set()
        return self.job

    async def stop(self) -> None:
        await super().stop()
        self._end_job()  # also when the machine was stopped before it began

    async def _serve(self) -> str:
        await self._find_allowed_machine()
        self._show("Uploading the video program")
        code, text = await self._cli("upload", "-s", self.session, str(self.folder / PROGRAM), REMOTE_PROGRAM, timeout=900)
        if code:
            raise ColabError(f"Could not send the video program to Colab: {last_line(text)}")
        await self._remote({"action": "setup", "program": REMOTE_PROGRAM, "quality": self._quality()}, silence=1800)
        self.phase = "ready"
        while True:
            self._wake.clear()
            if self.job and self.job.active:
                await self._make_clip(self.job)
            try:
                await asyncio.wait_for(self._wake.wait(), self.config.idle_seconds)
            except TimeoutError:
                if self._wake.is_set():
                    continue  # a job arrived at the last moment
                return "The video machine stopped because it was idle."

    def _quality(self) -> str:
        return self.job.task["quality"] if self.job else QUALITIES["standard"]

    async def _find_allowed_machine(self) -> None:
        for attempt in range(MACHINE_TRIES):
            if attempt:
                await self._release()
                await self._create_machine()
            self._show("Checking which country the machine is in")
            country = (await self._remote({"action": "locate"}, silence=120)).get("country", "unknown")
            if country != "unknown" and country not in EXCLUDED_COUNTRIES:
                return
        raise ColabError(
            f"Colab only offered machines where the H3 licence does not apply (last one: {country}). Try again later."
        )

    async def _make_clip(self, job: Job) -> None:
        job.status, job.phase = "running", "Sending your prompt"
        clip = self.clip(job.id)
        clip.parent.mkdir(parents=True, exist_ok=True)
        partial = clip.with_suffix(".part")
        try:
            await self._remote(job.task, silence=1800)
            self._show("Saving the video")
            code, text = await self._cli("download", "-s", self.session, REMOTE_CLIP, str(partial), timeout=300)
            if code:
                raise ColabError(f"Could not fetch the video from Colab: {last_line(text)}")
        except ColabError as exc:
            # The machine stays up for another try, and stops by itself when idle.
            job.status, job.error = "error", str(exc)
            return
        partial.rename(clip)
        job.status = "done"
        for old in sorted(clip.parent.glob("*.mp4"), key=lambda path: path.stat().st_mtime)[:-KEPT_CLIPS]:
            old.unlink()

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
            raise ColabError("The connection to Colab was lost before the work was finished.")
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
                if line.startswith(MARK):
                    event = json.loads(line.removeprefix(MARK))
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
            *self.config.command, "exec", "-s", self.session, "-f", str(WORKER),
            "--timeout", f"{silence:.0f}", "--env", f"H3_TASK={payload}",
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

    def _show(self, phase: str, step: int | None = None) -> None:
        if self.job and self.job.active:
            self.job.phase, self.job.step = phase, step

    async def _cleanup(self) -> None:
        self._end_job()

    def _end_job(self) -> None:
        if self.job and self.job.active:
            self.job.status = "error"
            self.job.error = self.error or "Colab was stopped before the video was finished."
