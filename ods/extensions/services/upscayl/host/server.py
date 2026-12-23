from __future__ import annotations

import asyncio
import hmac
import os
import subprocess
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field, field_validator

import kandinsky
import qwen

UPSCAYL_BIN = os.environ.get("UPSCAYL_BIN", "bin/upscayl-bin.exe")
UPSCAYL_MODELS = os.environ.get("UPSCAYL_MODELS", "models")
UPSCAYL_TOKEN = os.environ["UPSCAYL_TOKEN"]
if not UPSCAYL_TOKEN:
    raise RuntimeError("UPSCAYL_TOKEN must not be empty")
UPSCAYL_MAX_MB = int(os.environ.get("UPSCAYL_MAX_MB", "25"))
UPSCAYL_TIMEOUT_S = int(os.environ.get("UPSCAYL_TIMEOUT_S", "300"))

MAX_BYTES = UPSCAYL_MAX_MB * 1024 * 1024
ALLOWED_SCALES = (2, 3, 4)
SAFE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}

_gpu_lock = asyncio.Lock()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    task = asyncio.create_task(qwen.idle_restorer(_gpu_lock))
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="Upscayl Host Service", lifespan=lifespan)


def require_auth(authorization: str | None = Header(default=None)) -> None:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Unauthorized")
    token = authorization[len("Bearer ") :]
    if not hmac.compare_digest(token, UPSCAYL_TOKEN):
        raise HTTPException(status_code=401, detail="Unauthorized")


def list_models() -> list[str]:
    models_dir = Path(UPSCAYL_MODELS)
    if not models_dir.is_dir():
        return []
    return sorted(
        p.stem
        for p in models_dir.glob("*.param")
        if p.is_file() and p.with_suffix(".bin").is_file()
    )


def _input_suffix(filename: str | None) -> str:
    if filename:
        suffix = Path(filename).suffix.lower()
        if suffix in SAFE_SUFFIXES:
            return suffix
    return ".png"


def _run_upscayl(
    in_path: Path, out_path: Path, model: str, scale: int
) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        [
            UPSCAYL_BIN,
            "-i",
            str(in_path),
            "-o",
            str(out_path),
            "-n",
            model,
            "-s",
            str(scale),
            "-f",
            "png",
            "-m",
            UPSCAYL_MODELS,
        ],
        capture_output=True,
        timeout=UPSCAYL_TIMEOUT_S,
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/models", dependencies=[Depends(require_auth)])
def models() -> dict[str, list[str]]:
    return {"models": list_models()}


@app.post("/qwen/load", dependencies=[Depends(require_auth)])
async def load_qwen() -> dict[str, str]:
    """Load the chat model. An image job that is using the GPU finishes first."""
    async with _gpu_lock:
        try:
            return {"status": await asyncio.to_thread(qwen.load)}
        except subprocess.TimeoutExpired as exc:
            raise HTTPException(status_code=504, detail="Qwen took too long to start") from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/upscale", dependencies=[Depends(require_auth)])
async def upscale(
    file: UploadFile = File(...),
    model: str = Form("upscayl-standard-4x"),
    scale: int = Form(4),
) -> Response:
    if model not in list_models():
        raise HTTPException(status_code=400, detail=f"Unknown model: {model}")
    if scale not in ALLOWED_SCALES:
        raise HTTPException(status_code=400, detail="Scale must be 2, 3, or 4")

    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(
            status_code=413, detail=f"File exceeds {UPSCAYL_MAX_MB} MB limit"
        )

    suffix = _input_suffix(file.filename)
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        in_path = tmp_dir / f"input{suffix}"
        out_path = tmp_dir / "output.png"
        in_path.write_bytes(data)

        async with _gpu_lock:
            offload = await asyncio.to_thread(qwen.free_gpu)
            try:
                result = await asyncio.to_thread(
                    _run_upscayl, in_path, out_path, model, scale
                )
            except subprocess.TimeoutExpired as exc:
                raise HTTPException(status_code=504, detail="Upscale timed out") from exc
            finally:
                qwen.note_job_end()

        if result.returncode != 0:
            stderr_tail = result.stderr.decode("utf-8", errors="replace")[-300:]
            raise HTTPException(
                status_code=502, detail=stderr_tail or "upscayl-bin failed"
            )

        output_bytes = out_path.read_bytes()

    return Response(
        content=output_bytes,
        media_type="image/png",
        headers={"X-Qwen-Offload": offload},
    )


class GenerateRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=1000)
    negative: str = Field(default="", max_length=1000)
    width: int = Field(default=768, ge=512, le=1024)
    height: int = Field(default=768, ge=512, le=1024)
    steps: int = Field(default=25, ge=10, le=50)
    seed: int | None = None

    @field_validator("width", "height")
    @classmethod
    def _must_be_multiple_of_64(cls, value: int) -> int:
        if value % 64 != 0:
            raise ValueError("must be a multiple of 64")
        return value


@app.get("/tools", dependencies=[Depends(require_auth)])
def tools() -> dict[str, object]:
    return {
        "tools": [
            {"id": "upscayl", "available": bool(list_models())},
            {"id": "kandinsky", "available": kandinsky.available()},
        ],
        "qwen_offload": qwen.ENABLED,
    }


@app.post("/generate", dependencies=[Depends(require_auth)])
async def generate(req: GenerateRequest) -> Response:
    if not kandinsky.available():
        raise HTTPException(
            status_code=503, detail="kandinsky is not installed on this host"
        )

    async with _gpu_lock:
        offload = await asyncio.to_thread(qwen.free_gpu)
        try:
            image_bytes = await asyncio.to_thread(
                kandinsky.generate,
                req.prompt,
                req.negative,
                req.width,
                req.height,
                req.steps,
                req.seed,
            )
        except kandinsky.GpuBusy as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        finally:
            qwen.note_job_end()

    return Response(
        content=image_bytes,
        media_type="image/png",
        headers={"X-Qwen-Offload": offload},
    )
