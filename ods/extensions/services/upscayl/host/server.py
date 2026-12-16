from __future__ import annotations

import asyncio
import hmac
import os
import subprocess
import tempfile
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response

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

app = FastAPI(title="Upscayl Host Service")
_gpu_lock = asyncio.Lock()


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
            try:
                result = await asyncio.to_thread(
                    _run_upscayl, in_path, out_path, model, scale
                )
            except subprocess.TimeoutExpired as exc:
                raise HTTPException(status_code=504, detail="Upscale timed out") from exc

        if result.returncode != 0:
            stderr_tail = result.stderr.decode("utf-8", errors="replace")[-300:]
            raise HTTPException(
                status_code=502, detail=stderr_tail or "upscayl-bin failed"
            )

        output_bytes = out_path.read_bytes()

    return Response(content=output_bytes, media_type="image/png")
