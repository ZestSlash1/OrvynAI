"""Makes and edits pictures with FLUX.2 klein on a Colab machine, one at a time.

One model does both: without photos it makes a new picture, with photos it edits
them. The machine starts by itself for a job, waits for more, and stops when idle.
"""

import asyncio
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.colab import USED_UP, ColabError, GpuSeeker, last_line
from app.images_worker import MARK

WORKER = Path(__file__).with_name("images_worker.py")

NAME = "FLUX.2 klein"
REPO = "black-forest-labs/FLUX.2-klein-4B"  # Apache 2.0
REVISION = "e7b7dc27f91deacad38e78976d1f2b499d76a294"
STEPS = 4  # the model is made for exactly this many
MAX_PHOTOS = 4
KEPT_PICTURES = 40
FOLDER = "/content/images"
OUTPUT = f"{FOLDER}/picture.png"

# Width to height. "photo" keeps the shape of the first photo.
SHAPES = {"square": (1, 1), "landscape": (4, 3), "portrait": (3, 4), "wide": (16, 9), "tall": (9, 16)}


@dataclass
class Job:
    prompt: str
    shape: str
    seed: int
    photos: list[Path]
    id: str = field(default_factory=lambda: secrets.token_hex(8))
    status: str = "queued"  # queued, running, done, error
    phase: str = "Starting Colab"
    step: int | None = None
    error: str = ""
    width: int | None = None
    height: int | None = None

    @property
    def active(self) -> bool:
        return self.status in ("queued", "running")

    def view(self) -> dict[str, Any]:
        return {
            "id": self.id, "status": self.status, "phase": self.phase, "step": self.step, "error": self.error,
            "width": self.width, "height": self.height, "seed": self.seed, "photos": len(self.photos),
        }


@dataclass
class Images(GpuSeeker):
    session = "orvyn-images"
    worker = WORKER
    mark = MARK
    task_variable = "IMAGES_TASK"
    job: Job | None = None
    _wake: asyncio.Event = field(default_factory=asyncio.Event, repr=False)

    @property
    def folder(self) -> Path:
        return self.config.home / "images"

    def picture(self, job_id: str) -> Path:
        return self.folder / "pictures" / f"{job_id}.png"

    def missing(self) -> list[str]:
        return [] if self.config.credentials.is_file() else ["signin"]

    def status(self) -> dict[str, Any]:
        return super().status() | {"name": NAME, "job": self.job.view() if self.job else None}

    def check_free(self) -> None:
        """Raise when a new job cannot be taken now."""
        if self.job and self.job.active:
            raise ColabError("A picture is already being made.")
        if self.phase == "stopping":
            raise ColabError("The Colab machine is still stopping. Try again in a minute.")

    def submit(self, prompt: str, shape: str, seed: int, photos: list[bytes], gpu: str) -> Job:
        self.check_free()
        if self.phase == "off":
            self.start_on(gpu)
        job = Job(prompt, shape, seed, [])
        folder = self.folder / "photos"
        folder.mkdir(parents=True, exist_ok=True)
        for number, content in enumerate(photos):
            path = folder / f"{job.id}-{number}"
            path.write_bytes(content)
            job.photos.append(path)
        job.phase = self.step or ("Getting ready" if self.phase == "ready" else "Starting Colab")
        self.job = job
        self._wake.set()
        return job

    async def stop(self) -> None:
        await super().stop()
        self._end_job()  # also when the machine was stopped before it began

    async def _serve(self) -> str:
        await self._remote({"action": "setup", "repo": REPO, "revision": REVISION}, silence=900)
        self.phase = "ready"
        self._show("")
        self.balance.forget()  # the rate is known from here on
        while True:
            self._wake.clear()
            if self.job and self.job.active:
                await self._make(self.job)
            self.balance.latest()
            await self.balance.settle()
            self._learn_rate()
            if self.balance.is_used_up:
                return f"{USED_UP}, so Colab was stopped."
            try:
                await asyncio.wait_for(self._wake.wait(), self.config.idle_seconds)
            except TimeoutError:
                if self._wake.is_set():
                    continue  # a job arrived at the last moment
                return "Colab stopped because it was idle."

    async def _make(self, job: Job) -> None:
        job.status = "running"
        self._show("Sending your photos" if job.photos else "Sending your prompt")
        picture = self.picture(job.id)
        picture.parent.mkdir(parents=True, exist_ok=True)
        partial = picture.with_suffix(".part")
        try:
            remote_photos = []
            for number, photo in enumerate(job.photos):
                remote_photos.append(f"{FOLDER}/photo-{number}")
                await self._copy("upload", str(photo), remote_photos[-1])
            made = await self._remote({
                "action": "make", "repo": REPO, "revision": REVISION, "prompt": job.prompt, "photos": remote_photos,
                "shape": SHAPES.get(job.shape), "steps": STEPS, "seed": job.seed, "output": OUTPUT,
            }, silence=600)
            self._show("Saving the picture")
            await self._copy("download", OUTPUT, str(partial))
        except ColabError as exc:
            # The machine stays up for another try, and stops by itself when idle.
            job.status, job.error = "error", str(exc)
            return
        finally:
            self._forget_photos(job)
        partial.rename(picture)
        job.width, job.height, job.status = made["width"], made["height"], "done"
        self._show("")
        for old in sorted(picture.parent.glob("*.png"), key=lambda path: path.stat().st_mtime)[:-KEPT_PICTURES]:
            old.unlink()

    async def _copy(self, direction: str, source: str, target: str) -> None:
        code, text = await self._cli(direction, "-s", self.session, source, target, timeout=180)
        if code:
            raise ColabError(f"Could not {direction} a picture: {last_line(text)}")

    def _show(self, phase: str, step: int | None = None) -> None:
        super()._show(phase, step)
        if phase and self.job and self.job.active:
            self.job.phase, self.job.step = phase, step

    async def _cleanup(self) -> None:
        self._end_job()
        self.balance.forget()
        self._show("")

    def _end_job(self) -> None:
        if self.job and self.job.active:
            self.job.status = "error"
            self.job.error = self.error or "Colab was stopped before the picture was finished."
            self._forget_photos(self.job)

    @staticmethod
    def _forget_photos(job: Job) -> None:
        for photo in job.photos:
            photo.unlink(missing_ok=True)
