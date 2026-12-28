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
from app.images import MAX_PHOTOS, SHAPES, Images
from app.writer import Action, Goal, WriterError, writer_from_env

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
images = Images(replace(config_from_env(), gpu="L4"))
images.balance = colab.balance
COLAB_USERS: dict[str, Machine] = {"Enhance": colab, "Create": images, "Video": h3, "Muse Glimmer": glimmer}
writer = writer_from_env()

PHOTO_TYPES = ("image/jpeg", "image/png", "image/webp")
Gpu = Literal["any", "L4", "A100", "G4", "T4"]


async def _stop_leftovers() -> None:
    for machine in COLAB_USERS.values():
        await machine.stop_leftover()


def _refuse_if_colab_is_taken(wanted_by: Machine) -> None:
    """Google gives this account one GPU machine at a time."""
    if user := _colab_taken_by(wanted_by):
        raise HTTPException(status_code=409, detail=f"{user} is using Colab. Stop it first.")


def _colab_taken_by(wanted_by: Machine) -> str | None:
    return next((name for name, machine in COLAB_USERS.items() if machine is not wanted_by and machine.phase != "off"), None)


def _colab_view(machine: Machine) -> dict[str, Any]:
    return machine.status() | {"taken_by": _colab_taken_by(machine)}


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
        await asyncio.gather(h3.stop(), glimmer.stop(), images.stop())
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


@app.get("/create.js")
async def create_js() -> FileResponse:
    return FileResponse(STATIC_DIR / "create.js", media_type="text/javascript", headers={"Cache-Control": "no-store"})


@app.get("/alive.js")
async def alive_js() -> FileResponse:
    return FileResponse(STATIC_DIR / "alive.js", media_type="text/javascript", headers={"Cache-Control": "no-store"})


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


class ColabStart(BaseModel):
    gpu: Gpu = "any"


@app.get("/colab/status")
async def colab_status() -> dict[str, Any]:
    return _colab_view(colab)


@app.post("/colab/start", status_code=202)
async def colab_start(body: ColabStart | None = None) -> dict[str, Any]:
    _refuse_if_colab_is_taken(wanted_by=colab)
    try:
        colab.start_on(body.gpu if body else colab.config.gpu)
    except ColabError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return _colab_view(colab)


@app.post("/colab/stop")
async def colab_stop() -> dict[str, Any]:
    await colab.stop()
    return _colab_view(colab)


@app.get("/images/status")
async def images_status() -> dict[str, Any]:
    return _colab_view(images)


@app.post("/images/start", status_code=202)
async def images_start(body: ColabStart) -> dict[str, Any]:
    _refuse_if_colab_is_taken(wanted_by=images)
    try:
        images.start_on(body.gpu)
    except ColabError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return _colab_view(images)


@app.post("/images/stop")
async def images_stop() -> dict[str, Any]:
    await images.stop()
    return _colab_view(images)


async def _read_photos(files: list[UploadFile]) -> list[tuple[str, bytes]]:
    if len(files) > MAX_PHOTOS:
        raise HTTPException(status_code=400, detail=f"Use up to {MAX_PHOTOS} photos at once.")
    photos = [(file.content_type or "", await file.read()) for file in files]
    if any(kind not in PHOTO_TYPES or not content for kind, content in photos):
        raise HTTPException(status_code=400, detail="Photos must be JPEG, PNG or WebP pictures.")
    return photos


@app.post("/images/jobs", status_code=202)
async def images_create_job(
    prompt: Annotated[str, Form(min_length=1, max_length=4000)],
    shape: Annotated[Literal["photo", *SHAPES], Form()] = "square",
    seed: Annotated[int | None, Form(ge=0, lt=2**31)] = None,
    gpu: Annotated[Gpu, Form()] = "any",
    photos: Annotated[list[UploadFile], File()] = [],  # noqa: B006 (FastAPI copies it)
) -> dict[str, Any]:
    """Make a new picture, or edit the photos that come with the prompt."""
    _refuse_if_colab_is_taken(wanted_by=images)
    contents = [content for _, content in await _read_photos(photos)]
    try:
        return images.submit(prompt, shape, secrets.randbelow(2**31) if seed is None else seed, contents, gpu).view()
    except ColabError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/images/jobs/{job_id}")
async def images_get_job(job_id: JobId) -> dict[str, Any]:
    if not images.job or images.job.id != job_id:
        raise HTTPException(status_code=404, detail="Studio no longer has this picture job.")
    return images.job.view()


@app.get("/images/jobs/{job_id}/result")
async def images_get_job_result(job_id: JobId) -> FileResponse:
    picture = images.picture(job_id)
    if not picture.is_file():
        raise HTTPException(status_code=404, detail="This picture is not available.")
    return FileResponse(picture, media_type="image/png")


@app.post("/prompts")
async def write_prompt(
    model: Annotated[Literal["qwen", "glimmer"], Form()],
    action: Annotated[Action, Form()],
    goal: Annotated[Goal, Form()] = "make",
    text: Annotated[str, Form(max_length=4000)] = "",
    style: Annotated[str, Form(max_length=300)] = "",
    photos: Annotated[list[UploadFile], File()] = [],  # noqa: B006 (FastAPI copies it)
) -> dict[str, list[str]]:
    """Let a chat model write or improve a prompt."""
    if model == "glimmer" and not glimmer.takes_requests:
        raise HTTPException(status_code=409, detail="Muse Glimmer is not running. Start it, or let Qwen write.")
    try:
        return {"prompts": await writer.write(model, action, goal, text, style, await _read_photos(photos))}
    except WriterError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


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
    gpu: Gpu = "any"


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
