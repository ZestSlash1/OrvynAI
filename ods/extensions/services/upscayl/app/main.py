import asyncio
import os
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import replace
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi import Path as PathParam
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from app.colab import Colab, ColabError, Machine, config_from_env
from app.glimmer import USED_UP, Glimmer, ModelAnswer
from app.h3 import H3, make_task

UPSCAYL_REMOTE_URL = os.environ["UPSCAYL_REMOTE_URL"].rstrip("/")
UPSCAYL_TOKEN = os.environ["UPSCAYL_TOKEN"]
KANDINSKY_SR_URL = os.environ.get("KANDINSKY_SR_URL", "https://strata.mettel.in/enhance").strip().rstrip("/")
KANDINSKY_HEALTH_URL = os.environ.get("KANDINSKY_HEALTH_URL", "https://strata.mettel.in/health").strip().rstrip("/")
KANDINSKY_BASE_URL = KANDINSKY_HEALTH_URL.removesuffix("/health")

JobId = Annotated[str, PathParam(pattern=r"^[A-Za-z0-9_-]{1,128}$")]

if not UPSCAYL_REMOTE_URL:
    raise RuntimeError("UPSCAYL_REMOTE_URL must be set")
if not UPSCAYL_TOKEN:
    raise RuntimeError("UPSCAYL_TOKEN must be set")


async def _read_kandinsky_health() -> dict[str, Any] | None:
    """The GPU proxy's status, or None while it cannot be reached."""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(KANDINSKY_HEALTH_URL)
    except httpx.RequestError:
        return None
    return resp.json() if resp.status_code == 200 else None


colab = Colab(config_from_env(), _read_kandinsky_health)
h3 = H3(replace(config_from_env(), gpu="L4"))  # the saved video program only fits an L4
glimmer = Glimmer(replace(
    config_from_env(), gpu="L4", poll_seconds=5, lost_seconds=90,
    idle_seconds=float(os.environ.get("GLIMMER_IDLE_MINUTES", "15")) * 60,
))
glimmer.balance = colab.balance  # one account, so one balance
COLAB_USERS: dict[str, Machine] = {"Enhance": colab, "Video": h3, "Muse Glimmer": glimmer}


async def _stop_leftovers() -> None:
    for machine in COLAB_USERS.values():
        await machine.stop_leftover()


def _refuse_if_colab_is_taken(wanted_by: Machine) -> None:
    """Google gives this account one GPU machine at a time."""
    for name, machine in COLAB_USERS.items():
        if machine is not wanted_by and machine.phase != "off":
            raise HTTPException(status_code=409, detail=f"{name} is using Colab. Stop it first.")


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    async with httpx.AsyncClient(
        base_url=UPSCAYL_REMOTE_URL,
        headers={"Authorization": f"Bearer {UPSCAYL_TOKEN}"},
        timeout=330,
    ) as client:
        application.state.client = client
        leftover = asyncio.create_task(_stop_leftovers())
        yield
        await leftover
        await asyncio.gather(h3.stop(), glimmer.stop())
        await colab.close()  # last, because the others look at the balance until they stop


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
    return FileResponse(INDEX_HTML, headers={"Cache-Control": "no-store"})


@app.get("/app.js")
async def app_js() -> FileResponse:
    return FileResponse(STATIC_DIR / "app.js", media_type="text/javascript", headers={"Cache-Control": "no-store"})


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


async def _kandinsky(method: str, url: str, timeout: float, **kwargs: Any) -> httpx.Response:
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            return await client.request(method, url, **kwargs)
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="Kandinsky SR backend timed out") from exc
    except httpx.RequestError as exc:
        raise HTTPException(status_code=502, detail="Kandinsky SR backend unreachable") from exc


def _relay(resp: httpx.Response) -> Response:
    headers = {
        name: resp.headers[name]
        for name in ("x-output-width", "x-output-height", "x-elapsed-ms", "x-kandinsky-backend")
        if name in resp.headers
    }
    return Response(
        content=resp.content,
        status_code=resp.status_code,
        media_type=resp.headers.get("content-type"),
        headers=headers,
    )


@app.get("/kandinsky-sr/status")
async def kandinsky_sr_status() -> dict[str, Any]:
    resp = await _kandinsky("GET", KANDINSKY_HEALTH_URL, 4.0)
    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail=f"Kandinsky SR status returned HTTP {resp.status_code}")
    data = resp.json()
    active = data.get("active_kandinsky_backend", "offline")
    remote_provider = str(data.get("remote_provider") or "kaggle").strip().lower()
    remote_gpu = str(data.get("remote_gpu") or "").strip()
    if active == "remote" and remote_provider == "colab":
        backend, label = "colab", f"Colab {remote_gpu}".strip()
    elif active == "remote":
        backend, label = "kaggle", "Kaggle GPU"
    elif active == "local":
        backend, label = "rtx3060", "Local RTX 3060"
    else:
        backend, label = "offline", "Offline"
    return {
        "backend": backend,
        "label": label,
        "remote_provider": remote_provider,
        "remote_gpu": remote_gpu,
        "colab_cu": data.get("colab_cu"),
        "remote_resources": data.get("remote_resources"),
        "remote_history": data.get("remote_history") or [],
        "remote_online": bool(data.get("kandinsky_remote_reachable")),
        "local_online": bool(data.get("kandinsky_local_reachable")),
        "waking": bool(data.get("kaggle_waking")),
        "wake_available": bool(data.get("kaggle_wake_available")),
        "busy": bool(data.get("busy")),
    }


@app.post("/kandinsky-sr/wake")
async def kandinsky_sr_wake() -> Response:
    return _relay(await _kandinsky("POST", f"{KANDINSKY_BASE_URL}/kandinsky-sr/wake", 65.0))


@app.post("/kandinsky-sr/colab-cu")
async def kandinsky_sr_colab_cu(request: Request) -> Response:
    return _relay(await _kandinsky(
        "POST",
        f"{KANDINSKY_BASE_URL}/colab/cu",
        10.0,
        content=await request.body(),
        headers={"Content-Type": "application/json"},
    ))


@app.get("/colab/status")
async def colab_status() -> dict[str, Any]:
    return colab.status()


@app.post("/colab/start", status_code=202)
async def colab_start() -> dict[str, Any]:
    _refuse_if_colab_is_taken(wanted_by=colab)
    try:
        colab.start()
    except ColabError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return colab.status()


@app.post("/colab/stop")
async def colab_stop() -> dict[str, Any]:
    await colab.stop()
    return colab.status()


class VideoRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=4000)
    size: Literal["wide", "tall", "square", "small"] = "wide"
    seconds: Literal[2, 5] = 5
    quality: Literal["standard", "high"] = "standard"
    seed: int | None = Field(default=None, ge=0, lt=2**31)


@app.get("/h3/status")
async def h3_status() -> dict[str, Any]:
    return h3.status()


@app.post("/h3/jobs", status_code=202)
async def h3_create_job(video: VideoRequest) -> dict[str, Any]:
    _refuse_if_colab_is_taken(wanted_by=h3)
    seed = secrets.randbelow(2**31) if video.seed is None else video.seed
    try:
        return h3.submit(make_task(video.prompt, video.size, video.seconds, video.quality, seed)).view()
    except ColabError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/h3/jobs/{job_id}")
async def h3_get_job(job_id: JobId) -> dict[str, Any]:
    if not h3.job or h3.job.id != job_id:
        raise HTTPException(status_code=404, detail="Studio no longer has this video job.")
    return h3.job.view()


@app.get("/h3/jobs/{job_id}/result")
async def h3_get_job_result(job_id: JobId) -> FileResponse:
    clip = h3.clip(job_id)
    if not clip.is_file():
        raise HTTPException(status_code=404, detail="This video is not available.")
    return FileResponse(clip, media_type="video/mp4")


@app.post("/h3/stop")
async def h3_stop() -> dict[str, Any]:
    await h3.stop()
    return h3.status()


class GlimmerStart(BaseModel):
    gpu: Literal["any", "L4", "A100", "G4", "T4"] = "any"


class GlimmerChats(BaseModel):
    on: bool


@app.get("/glimmer/status")
async def glimmer_status() -> dict[str, Any]:
    return glimmer.status()


@app.post("/glimmer/start", status_code=202)
async def glimmer_start(body: GlimmerStart) -> dict[str, Any]:
    _refuse_if_colab_is_taken(wanted_by=glimmer)
    try:
        glimmer.start_on(body.gpu)
    except ColabError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return glimmer.status()


@app.post("/glimmer/chats")
async def glimmer_chats(body: GlimmerChats) -> dict[str, Any]:
    """Choose whether chats go to Glimmer. They do so once it is ready."""
    if body.on and glimmer.phase not in ("starting", "ready"):
        raise HTTPException(status_code=409, detail="Muse Glimmer is not running.")
    glimmer.answers_chats = body.on
    return glimmer.status()


@app.post("/glimmer/keep")
async def glimmer_keep() -> dict[str, Any]:
    """A project task still needs Glimmer, also while it only runs the project's tests."""
    glimmer.touch()
    return glimmer.status()


@app.post("/glimmer/stop")
async def glimmer_stop() -> dict[str, Any]:
    await glimmer.stop()
    return glimmer.status()


@app.post("/home-model/load")
async def home_model_load() -> Response:
    """Ask the GPU machine at home to load its own chat model, and wait until it has."""
    return await _forward("POST", "/qwen/load")


@app.get("/glimmer/answering")
async def glimmer_answering() -> dict[str, bool]:
    """The model gateway asks this before each chat request."""
    return {"answering": glimmer.answering}


@app.api_route("/glimmer/v1/{path:path}", methods=["GET", "POST"])
async def glimmer_model(path: str, request: Request) -> Response:
    if glimmer.phase != "ready":
        raise HTTPException(status_code=503, detail="Muse Glimmer is not running.")
    if not glimmer.takes_requests:
        # Not a 5xx or 429, after which programs ask again: a new answer would only be cut off.
        return JSONResponse({"error": {"message": f"{USED_UP}.", "type": "out_of_units"}}, 424)
    return ModelAnswer(glimmer, request.method, f"/v1/{path}", await request.body())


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


@app.post("/kandinsky-sr/jobs")
async def kandinsky_sr_create_job(
    file: UploadFile = File(...),
    scale: str = Form("2"),
    creativity: str = Form("4"),
) -> Response:
    colab.touch()
    image = (file.filename or "image.png", await file.read(), file.content_type or "application/octet-stream")
    return _relay(await _kandinsky(
        "POST",
        f"{KANDINSKY_SR_URL}/jobs",
        60.0,
        files={"image": image},
        data={"scale": scale, "creativity": creativity},
    ))


@app.get("/kandinsky-sr/jobs/{job_id}")
async def kandinsky_sr_get_job(job_id: JobId) -> Response:
    return _relay(await _kandinsky("GET", f"{KANDINSKY_SR_URL}/jobs/{job_id}", 15.0))


@app.get("/kandinsky-sr/jobs/{job_id}/result")
async def kandinsky_sr_get_job_result(job_id: JobId) -> Response:
    return _relay(await _kandinsky("GET", f"{KANDINSKY_SR_URL}/jobs/{job_id}/result", 60.0))
