import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse

UPSCAYL_REMOTE_URL = os.environ["UPSCAYL_REMOTE_URL"].rstrip("/")
UPSCAYL_TOKEN = os.environ["UPSCAYL_TOKEN"]

if not UPSCAYL_REMOTE_URL:
    raise RuntimeError("UPSCAYL_REMOTE_URL must be set")
if not UPSCAYL_TOKEN:
    raise RuntimeError("UPSCAYL_TOKEN must be set")


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    async with httpx.AsyncClient(
        base_url=UPSCAYL_REMOTE_URL,
        headers={"Authorization": f"Bearer {UPSCAYL_TOKEN}"},
        timeout=330,
    ) as client:
        application.state.client = client
        yield


app = FastAPI(lifespan=lifespan)
STATIC_DIR = Path(__file__).resolve().parent / "static"
INDEX_HTML = STATIC_DIR / "index.html"


async def _forward(method: str, path: str, **kwargs: Any) -> Response:
    try:
        resp = await app.state.client.request(method, path, **kwargs)
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        raise HTTPException(status_code=502, detail="upscayl host unreachable") from exc
    except httpx.ReadTimeout as exc:
        raise HTTPException(status_code=504, detail="upscayl host timed out") from exc
    headers: dict[str, str] = {}
    offload = resp.headers.get("x-qwen-offload")
    if offload is not None:
        headers["X-Qwen-Offload"] = offload
    return Response(
        content=resp.content,
        status_code=resp.status_code,
        media_type=resp.headers.get("content-type"),
        headers=headers,
    )


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(INDEX_HTML)


@app.get("/app.js")
async def app_js() -> FileResponse:
    return FileResponse(STATIC_DIR / "app.js", media_type="text/javascript")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/tools")
async def tools() -> Response:
    return await _forward("GET", "/tools")


@app.get("/models")
async def models() -> Response:
    return await _forward("GET", "/models")


@app.post("/upscale")
async def upscale(
    file: UploadFile = File(...),
    model: str = Form("upscayl-standard-4x"),
    scale: str = Form("4"),
) -> Response:
    content = await file.read()
    files = {
        "file": (
            file.filename or "image.png",
            content,
            file.content_type or "application/octet-stream",
        )
    }
    return await _forward(
        "POST",
        "/upscale",
        files=files,
        data={"model": model, "scale": scale},
    )


@app.post("/generate")
async def generate(request: Request) -> Response:
    body = await request.body()
    return await _forward(
        "POST",
        "/generate",
        content=body,
        headers={"content-type": "application/json"},
        timeout=900,
    )
