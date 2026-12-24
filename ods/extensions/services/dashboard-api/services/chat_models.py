"""The chat models Orvyn can use: where each one runs, and which one answers now.

One model runs on the owner's own machine (the EXTERNAL_LLM_* settings). The
other, Muse Glimmer, runs on a Google Colab machine that Studio starts and stops
(ORVYN_STUDIO_URL). The model gateway sends chats to Glimmer only while it is
ready, so the model at home keeps answering until then.
"""

from __future__ import annotations

import asyncio
import os
from typing import Any

import httpx

from helpers import get_loaded_model
from services import project_tasks

# Starting a machine is only accepted here; stopping waits until Google has it back.
_ASK_SECONDS = 15
_STOP_SECONDS = 150
_HOME_LOAD_SECONDS = 320
USUAL_GPU = "any"  # whichever Google has free

_background: set[asyncio.Task[None]] = set()


class ChatModelError(Exception):
    """Why a model could not be chosen, worded for the person choosing it."""


def studio_url() -> str:
    return os.environ.get("ORVYN_STUDIO_URL", "").strip().rstrip("/")


def home_model() -> str:
    if os.environ.get("LLM_BACKEND", "").strip().lower() != "external":
        return ""
    return os.environ.get("EXTERNAL_LLM_MODEL", "").strip()


def is_set_up() -> bool:
    return bool(studio_url() and home_model())


def display_name(model_id: str) -> str:
    """`qwen4-35b-a3b-custom` is shown as `Qwen4 35B`: the family and the size."""
    words = model_id.replace("_", "-").split("-")
    size = next((index for index, word in enumerate(words) if word[:1].isdigit() and word[-1:].lower() == "b"), None)
    if size is None:
        return model_id
    return " ".join([*(word[:1].upper() + word[1:] for word in words[:size]), words[size].upper()])


async def _ask_studio(method: str, path: str, body: dict[str, Any] | None = None, seconds: float = _ASK_SECONDS) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=seconds) as client:
            reply = await client.request(method, f"{studio_url()}{path}", json=body)
    except httpx.HTTPError as exc:
        raise ChatModelError("Studio, which runs Google Colab for Orvyn, is not answering.") from exc
    if reply.is_error:
        detail = reply.json().get("detail") if "json" in reply.headers.get("content-type", "") else None
        raise ChatModelError(detail if isinstance(detail, str) else f"Studio refused this (HTTP {reply.status_code}).")
    return reply.json()


async def glimmer_status() -> dict[str, Any] | None:
    """Studio's account of Muse Glimmer, or None while Studio cannot be asked."""
    try:
        return await _ask_studio("GET", "/glimmer/status", seconds=5)
    except ChatModelError:
        return None


def is_answering(glimmer: dict[str, Any] | None) -> bool:
    return bool(glimmer and glimmer["answers_chats"] and glimmer["phase"] == "ready")


class HomeModel:
    """Loads the model on the owner's machine when it is chosen but not running."""

    def __init__(self) -> None:
        self.error = ""
        self._loading: asyncio.Task[None] | None = None

    @property
    def is_loading(self) -> bool:
        return self._loading is not None and not self._loading.done()

    def load(self) -> None:
        if not self.is_loading:
            self.error = ""
            self._loading = asyncio.create_task(self._load())

    async def _load(self) -> None:
        try:
            await _ask_studio("POST", "/home-model/load", seconds=_HOME_LOAD_SECONDS)
        except ChatModelError as exc:
            self.error = _home_problem(str(exc))

    def view(self, loaded: str | None) -> dict[str, Any]:
        model = home_model()
        ready = loaded == model
        if ready:
            self.error = ""
        state = "ready" if ready else "starting" if self.is_loading else "offline"
        return {"id": model, "name": display_name(model), "place": "home", "state": state, "error": self.error}


def _home_problem(detail: str) -> str:
    if "unreachable" in detail or "timed out" in detail:
        return "Your home machine did not answer. Check that it is on and that Orvyn's host service is running there."
    if detail == "Not Found":
        return "Orvyn's host service on your home machine is an older version that cannot load a model yet. Update it there."
    return detail


home = HomeModel()


async def overview() -> dict[str, Any]:
    if not is_set_up():
        return {"active": None, "chosen": None, "models": []}
    glimmer, loaded = await asyncio.gather(glimmer_status(), get_loaded_model())
    at_home = home.view(loaded)
    models = [at_home]
    active = at_home["id"] if at_home["state"] == "ready" else None
    chosen = at_home["id"]
    if glimmer:
        models.append(_colab_view(glimmer))
        active = glimmer["model"] if is_answering(glimmer) else active
        chosen = glimmer["model"] if glimmer["answers_chats"] else chosen
    return {"active": active, "chosen": chosen, "models": models}


def _colab_view(glimmer: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": glimmer["model"], "name": glimmer["name"], "place": "colab", "state": glimmer["phase"],
        "step": glimmer["step"], "percent": glimmer["percent"], "elapsed": glimmer["elapsed"],
        "error": glimmer["error"], "notice": glimmer["notice"], "missing": glimmer["missing"],
        "gpu": glimmer["gpu"], "gpuChoice": glimmer["gpu_choice"], "gpus": glimmer["gpus"], "waitingForGpu": glimmer["waiting_for_gpu"],
        "idleMinutes": glimmer["idle_minutes"], "usage": glimmer["usage"], "outOfUnits": glimmer["out_of_units"],
    }


async def start_glimmer(gpu: str | None = None) -> None:
    """Get Glimmer running, without sending chats to it."""
    glimmer = await _ask_studio("GET", "/glimmer/status")
    if glimmer["phase"] == "stopping":
        raise ChatModelError("Glimmer's last machine is still stopping. Try again in a minute.")
    # Google may have none of one GPU. Until it does, another can be asked for instead.
    asks_for_another = glimmer["waiting_for_gpu"] and gpu not in (None, glimmer["gpu_choice"])
    if glimmer["phase"] == "off" or asks_for_another:
        await _ask_studio("POST", "/glimmer/start", {"gpu": gpu or USUAL_GPU})


async def use_glimmer(gpu: str | None = None) -> None:
    """Send chats to Glimmer as soon as it is ready. The model at home answers until then."""
    await start_glimmer(gpu)
    await _ask_studio("POST", "/glimmer/chats", {"on": True})


async def use_home() -> None:
    """Send chats to the model at home from the next message on, and load it if needed."""
    glimmer = await glimmer_status()
    if glimmer and glimmer["answers_chats"]:
        await _ask_studio("POST", "/glimmer/chats", {"on": False})
    if await get_loaded_model() != home_model():
        home.load()


    release_glimmer()


async def stop_glimmer() -> None:
    glimmer = await _ask_studio("GET", "/glimmer/status")
    if await project_tasks.is_using(glimmer["model"]):
        raise ChatModelError("A project task is using Glimmer. Stop that task first, or let it finish.")
    await _ask_studio("POST", "/glimmer/stop", seconds=_STOP_SECONDS)


def release_glimmer() -> None:
    """Hand Glimmer's machine back, which takes up to a minute, once chats no longer need it."""
    task = asyncio.create_task(_release_glimmer())
    _background.add(task)
    task.add_done_callback(_background.discard)


async def _release_glimmer() -> None:
    glimmer = await glimmer_status()
    if not glimmer or glimmer["phase"] not in ("starting", "ready") or glimmer["answers_chats"]:
        return
    if not await project_tasks.is_using(glimmer["model"]):  # it stops by itself some time after the task
        await stop_glimmer()
