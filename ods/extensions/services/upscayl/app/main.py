import asyncio
import time
import uuid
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
KANDINSKY_SR_URL = os.environ.get("KANDINSKY_SR_URL", "https://strata.mettel.in/enhance").strip().rstrip("/")
KANDINSKY_HEALTH_URL = os.environ.get("KANDINSKY_HEALTH_URL", "https://strata.mettel.in/health").strip().rstrip("/")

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
    return FileResponse(INDEX_HTML, headers={"Cache-Control": "no-store"})


@app.get("/app.js")
async def app_js() -> FileResponse:
    return FileResponse(STATIC_DIR / "app.js", media_type="text/javascript", headers={"Cache-Control": "no-store"})


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/kandinsky-sr/status")
async def kandinsky_sr_status() -> dict[str, Any]:
    if not KANDINSKY_HEALTH_URL:
        return {"backend": "offline", "label": "Offline", "remote_online": False, "local_online": False, "busy": False}
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            r = await client.get(KANDINSKY_HEALTH_URL)
            if r.status_code == 200:
                data = r.json()
                active = data.get("active_kandinsky_backend", "offline")
                remote_provider = str(data.get("remote_provider") or "kaggle").strip().lower()
                remote_gpu = str(data.get("remote_gpu") or "").strip()
                if active == "remote":
                    backend = "colab" if remote_provider == "colab" else "kaggle"
                    label = f"Colab {remote_gpu}".strip() if backend == "colab" else "Kaggle GPU"
                elif active == "local":
                    backend = "rtx3060"
                    label = "Local RTX 3060"
                else:
                    backend = "offline"
                    label = "Offline"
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
    except Exception:
        pass
    return {"backend": "offline", "label": "Offline", "remote_online": False, "local_online": False, "waking": False, "wake_available": False, "busy": False}


@app.post("/kandinsky-sr/wake")
async def kandinsky_sr_wake() -> Response:
    wake_url = KANDINSKY_HEALTH_URL.rsplit("/health", 1)[0] + "/kandinsky-sr/wake"
    try:
        async with httpx.AsyncClient(timeout=65.0) as client:
            r = await client.post(wake_url)
            return Response(content=r.content, status_code=r.status_code, media_type="application/json")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to contact wake endpoint: {exc}") from exc


@app.post("/kandinsky-sr/colab-cu")
async def kandinsky_sr_colab_cu(request: Request) -> Response:
    cu_url = KANDINSKY_HEALTH_URL.rsplit("/health", 1)[0] + "/colab/cu"
    body = await request.body()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(cu_url, content=body, headers={"Content-Type": "application/json"})
            return Response(content=r.content, status_code=r.status_code, media_type="application/json")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to sync Colab CU: {exc}") from exc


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


@app.post("/kandinsky-sr")
async def kandinsky_sr(
    file: UploadFile = File(...),
    scale: str = Form("2"),
    creativity: str = Form("4"),
) -> Response:
    content = await file.read()
    if KANDINSKY_SR_URL:
        files = {
            "image": (
                file.filename or "image.png",
                content,
                file.content_type or "application/octet-stream",
            )
        }
        try:
            async with httpx.AsyncClient(timeout=600.0) as sr_client:
                resp = await sr_client.post(
                    KANDINSKY_SR_URL,
                    files=files,
                    data={"scale": scale, "creativity": creativity},
                )
        except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
            raise HTTPException(status_code=502, detail="Kandinsky SR backend unreachable") from exc
        except httpx.ReadTimeout as exc:
            raise HTTPException(status_code=504, detail="Kandinsky SR backend timed out") from exc
        headers: dict[str, str] = {}
        for h in ("x-output-width", "x-output-height", "x-elapsed-ms", "x-kandinsky-backend"):
            val = resp.headers.get(h)
            if val is not None:
                headers[h] = val
        return Response(
            content=resp.content,
            status_code=resp.status_code,
            media_type=resp.headers.get("content-type"),
            headers=headers,
        )

    files = {
        "file": (
            file.filename or "image.png",
            content,
            file.content_type or "application/octet-stream",
        )
    }
    return await _forward(
        "POST",
        "/kandinsky-sr",
        files=files,
        data={"scale": scale, "creativity": creativity},
        timeout=900,
    )


_local_jobs: dict[str, dict[str, Any]] = {}


async def _run_sync_fallback_job(job_id: str, filename: str, content: bytes, content_type: str, scale: str, creativity: str) -> None:
    job = _local_jobs[job_id]
    job["status"] = "running"
    t0 = time.monotonic()
    try:
        files = {"image": (filename, content, content_type)}
        async with httpx.AsyncClient(timeout=600.0) as client:
            resp = await client.post(KANDINSKY_SR_URL, files=files, data={"scale": scale, "creativity": creativity})
        if resp.status_code != 200:
            job["status"] = "error"
            job["error"] = resp.text[:400] or f"HTTP {resp.status_code}"
            return
        job["status"] = "done"
        job["png_bytes"] = resp.content
        job["width"] = resp.headers.get("x-output-width")
        job["height"] = resp.headers.get("x-output-height")
        job["elapsed_ms"] = int(resp.headers.get("x-elapsed-ms") or int((time.monotonic() - t0) * 1000))
        job["backend"] = resp.headers.get("x-kandinsky-backend", "remote")
    except Exception as exc:
        job["status"] = "error"
        job["error"] = str(exc) or repr(exc)


@app.post("/kandinsky-sr/jobs")
async def kandinsky_sr_create_job(
    file: UploadFile = File(...),
    scale: str = Form("2"),
    creativity: str = Form("4"),
) -> Response:
    content = await file.read()
    filename = file.filename or "image.png"
    content_type = file.content_type or "application/octet-stream"
    jobs_url = KANDINSKY_SR_URL + "/jobs"
    files = {"image": (filename, content, content_type)}
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(jobs_url, files=files, data={"scale": scale, "creativity": creativity})
            if resp.status_code == 200:
                return Response(content=resp.content, status_code=200, media_type="application/json")
            if resp.status_code not in (401, 404, 405):
                return Response(content=resp.content, status_code=resp.status_code, media_type=resp.headers.get("content-type", "application/json"))
    except Exception:
        pass

    # Fallback: run synchronous /enhance in ods-upscayl background task until OrvynProxy is restarted
    while len(_local_jobs) >= 15:
        _local_jobs.pop(next(iter(_local_jobs)), None)
    job_id = "loc_" + uuid.uuid4().hex[:12]
    _local_jobs[job_id] = {
        "status": "queued",
        "created_at": time.monotonic(),
        "png_bytes": None,
        "width": None,
        "height": None,
        "elapsed_ms": None,
        "backend": "remote",
        "error": None,
    }
    asyncio.create_task(_run_sync_fallback_job(job_id, filename, content, content_type, scale, creativity))
    import json
    return Response(content=json.dumps({"job_id": job_id, "status": "queued"}), status_code=200, media_type="application/json")


@app.get("/kandinsky-sr/jobs/{job_id}")
async def kandinsky_sr_get_job(job_id: str) -> Response:
    if job_id.startswith("loc_"):
        import json
        job = _local_jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        elapsed_ms = job["elapsed_ms"] if job["elapsed_ms"] is not None else int((time.monotonic() - job["created_at"]) * 1000)
        return Response(
            content=json.dumps({
                "job_id": job_id,
                "status": job["status"],
                "backend": job["backend"],
                "width": job["width"],
                "height": job["height"],
                "elapsed_ms": elapsed_ms,
                "error": job["error"],
            }),
            status_code=200,
            media_type="application/json",
        )
    url = f"{KANDINSKY_SR_URL}/jobs/{job_id}"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(url)
            return Response(content=resp.content, status_code=resp.status_code, media_type=resp.headers.get("content-type", "application/json"))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to poll job: {exc}") from exc


@app.get("/kandinsky-sr/jobs/{job_id}/result")
async def kandinsky_sr_get_job_result(job_id: str) -> Response:
    if job_id.startswith("loc_"):
        job = _local_jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if job["status"] != "done" or job["png_bytes"] is None:
            raise HTTPException(status_code=409, detail=f"Job not ready (status={job['status']})")
        return Response(
            content=job["png_bytes"],
            media_type="image/png",
            headers={
                "X-Output-Width": str(job["width"] or "?"),
                "X-Output-Height": str(job["height"] or "?"),
                "X-Elapsed-Ms": str(job["elapsed_ms"] or 0),
                "X-Kandinsky-Backend": str(job["backend"] or "remote"),
            },
        )
    url = f"{KANDINSKY_SR_URL}/jobs/{job_id}/result"
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.get(url)
            headers = {}
            for h in ("x-output-width", "x-output-height", "x-elapsed-ms", "x-kandinsky-backend"):
                val = resp.headers.get(h)
                if val is not None:
                    headers[h] = val
            return Response(content=resp.content, status_code=resp.status_code, media_type=resp.headers.get("content-type", "image/png"), headers=headers)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to fetch result: {exc}") from exc
