"""Choosing the chat model, against a stand-in for Studio."""

import asyncio
import json

import httpx
import pytest

from routers import pixel
from services import chat_models

HOME = "qwen4-35b-a3b-custom"
GLIMMER = "muse-glimmer"


class Studio:
    """Answers like Studio does, and remembers what it was asked."""

    def __init__(self):
        self.status = {
            "phase": "off", "error": "", "notice": "", "missing": [], "gpu": "L4", "gpu_choice": "any", "elapsed": 0, "idle_minutes": 15,
            "model": GLIMMER, "name": "Muse Glimmer", "context": 131072,
            "gpus": [{"id": "L4", "note": ""}, {"id": "T4", "note": "slower"}], "waiting_for_gpu": False,
            "answers_chats": False, "step": "", "percent": None, "usage": {"available": 500.0, "rate": 0.0, "total": 600, "rates": {"T4": 1.32}}, "out_of_units": False,
        }
        self.asked, self.refuse, self.down = [], {}, False
        self.loaded: str | None = HOME  # what runs at home
        self.task_uses = ""  # the model that a project task needs

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("no route")
        path, body = request.url.path, json.loads(request.content or b"{}")
        self.asked.append((path, body))
        if path in self.refuse:
            status, detail = self.refuse[path]
            return httpx.Response(status, json={"detail": detail})
        if path == "/glimmer/start":
            self.status |= {"phase": "starting", "gpu": "L4" if body["gpu"] == "any" else body["gpu"], "gpu_choice": body["gpu"], "step": "Waiting for Google to hand over a machine"}
        if path == "/glimmer/chats":
            self.status["answers_chats"] = body["on"]
        if path == "/glimmer/stop":
            self.status |= {"phase": "off", "answers_chats": False}
        return httpx.Response(200, json=self.status)

    def paths(self):
        return [path for path, _ in self.asked if path != "/glimmer/status"]


@pytest.fixture
def studio(monkeypatch):
    fake, real_client = Studio(), httpx.AsyncClient
    monkeypatch.setattr(chat_models.httpx, "AsyncClient", lambda **options: real_client(transport=httpx.MockTransport(fake), **options))
    monkeypatch.setenv("ORVYN_STUDIO_URL", "http://studio:8000")
    monkeypatch.setenv("LLM_BACKEND", "external")
    monkeypatch.setenv("EXTERNAL_LLM_MODEL", HOME)
    monkeypatch.setattr(chat_models, "home", chat_models.HomeModel())

    async def loaded():
        return fake.loaded

    monkeypatch.setattr(chat_models, "get_loaded_model", loaded)

    async def is_using(model):
        return model == fake.task_uses

    monkeypatch.setattr(chat_models.project_tasks, "is_using", is_using)
    return fake


async def settle():
    """Let work that continues in the background finish."""
    while chat_models._background or chat_models.home.is_loading:
        await asyncio.sleep(0)


def by_place(view):
    return {model["place"]: model for model in view["models"]}


@pytest.mark.parametrize(
    ("model_id", "name"),
    [("qwen4-35b-a3b-custom-tuned", "Qwen4 35B"), ("llama-3.1-8b-instruct", "Llama 3.1 8B"), ("gpt-custom", "gpt-custom"), ("", "")],
)
def test_display_name(model_id, name):
    assert chat_models.display_name(model_id) == name


def test_the_home_model_answers_until_glimmer_is_ready(studio):
    async def scenario():
        before = await chat_models.overview()
        assert (before["active"], before["chosen"]) == (HOME, HOME)
        await chat_models.use_glimmer("A100")
        waiting = await chat_models.overview()
        assert (waiting["active"], waiting["chosen"]) == (HOME, GLIMMER)
        assert by_place(waiting)["colab"]["state"] == "starting" and by_place(waiting)["colab"]["gpu"] == "A100"
        studio.status["phase"] = "ready"
        after = await chat_models.overview()
        assert (after["active"], after["chosen"]) == (GLIMMER, GLIMMER)
        assert studio.paths() == ["/glimmer/start", "/glimmer/chats"]

    asyncio.run(scenario())


def test_choosing_glimmer_again_does_not_start_a_second_machine(studio):
    async def scenario():
        studio.status["phase"] = "ready"
        await chat_models.use_glimmer("L4")
        assert studio.paths() == ["/glimmer/chats"]

    asyncio.run(scenario())


def test_another_gpu_can_be_asked_for_only_while_google_has_none(studio):
    async def scenario():
        await chat_models.use_glimmer()
        assert studio.asked[1] == ("/glimmer/start", {"gpu": "any"})
        studio.asked.clear()
        await chat_models.use_glimmer("T4")  # the L4 is on its way already
        assert studio.paths() == ["/glimmer/chats"]
        studio.status["waiting_for_gpu"] = True
        await chat_models.use_glimmer()  # says nothing about the GPU, so that stays
        assert studio.paths() == ["/glimmer/chats"] * 2
        await chat_models.use_glimmer("T4")
        assert studio.paths()[2:] == ["/glimmer/start", "/glimmer/chats"] and studio.status["gpu"] == "T4"

    asyncio.run(scenario())


def test_going_home_moves_chats_first_and_then_returns_the_machine(studio):
    async def scenario():
        studio.status |= {"phase": "ready", "answers_chats": True}
        await chat_models.use_home()
        await settle()
        assert studio.asked[1:2] == [("/glimmer/chats", {"on": False})]
        assert studio.paths() == ["/glimmer/chats", "/glimmer/stop"]
        assert "/home-model/load" not in studio.paths()

    asyncio.run(scenario())


def test_a_project_task_keeps_glimmer(studio):
    async def scenario():
        studio.status |= {"phase": "ready", "answers_chats": True}
        studio.task_uses = GLIMMER
        await chat_models.use_home()
        await settle()
        assert studio.paths() == ["/glimmer/chats"]
        with pytest.raises(chat_models.ChatModelError, match="project task"):
            await chat_models.stop_glimmer()

    asyncio.run(scenario())


def test_a_stopped_home_model_is_loaded_when_chosen(studio):
    async def scenario():
        studio.loaded = None
        assert by_place(await chat_models.overview())["home"]["state"] == "offline"
        await chat_models.use_home()
        assert by_place(await chat_models.overview())["home"]["state"] in ("starting", "offline")
        await settle()
        assert studio.paths() == ["/home-model/load"]
        studio.loaded = HOME
        assert by_place(await chat_models.overview())["home"]["state"] == "ready"

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("status", "detail", "message"),
    [(502, "upscayl host unreachable", "did not answer"), (404, "Not Found", "older version"), (502, "qwen4 did not start: no memory", "no memory")],
)
def test_a_home_model_that_cannot_load_says_why(studio, status, detail, message):
    async def scenario():
        studio.loaded = None
        studio.refuse["/home-model/load"] = (status, detail)
        await chat_models.use_home()
        await settle()
        at_home = by_place(await chat_models.overview())["home"]
        assert at_home["state"] == "offline" and message in at_home["error"]
        studio.loaded = HOME
        assert by_place(await chat_models.overview())["home"]["error"] == ""

    asyncio.run(scenario())


def test_without_studio_the_home_model_still_shows(studio):
    async def scenario():
        studio.down = True
        view = await chat_models.overview()
        assert view["active"] == HOME and list(by_place(view)) == ["home"]
        with pytest.raises(chat_models.ChatModelError, match="Studio"):
            await chat_models.use_glimmer("L4")
        await chat_models.use_home()
        await settle()

    asyncio.run(scenario())


def test_portal_names_the_model_that_really_answers(studio, monkeypatch):
    monkeypatch.setattr(pixel, "read_live_env_value", lambda key, default="": {
        "LLM_BACKEND": "external", "ODS_MODEL_SWITCHBOARD": "observe",
        "EXTERNAL_LLM_PROVIDER": "openai-compatible", "EXTERNAL_LLM_MODEL": HOME}.get(key, default))

    async def loaded():
        return HOME

    async def context(_model):
        return 65536

    monkeypatch.setattr(pixel, "get_loaded_model", loaded)
    monkeypatch.setattr(pixel, "get_llama_context_size", context)
    at_home = {"source": "external-host", "model": HOME, "contextLength": 65536}
    assert asyncio.run(pixel._verified_external_host_runtime({"status": "idle"})) == at_home
    studio.status |= {"phase": "starting", "answers_chats": True}
    assert asyncio.run(pixel._verified_external_host_runtime({"status": "idle"})) == at_home
    studio.status["phase"] = "ready"
    assert asyncio.run(pixel._verified_external_host_runtime({"status": "idle"})) == {
        "source": "external-host", "model": GLIMMER, "contextLength": 131072}


def test_routes(studio, test_client):
    headers = test_client.auth_headers
    assert test_client.get("/api/chat-models").status_code == 401
    assert test_client.get("/api/chat-models", headers=headers).json()["active"] == HOME
    for bad in ({}, {"model": ""}, {"model": GLIMMER, "gpu": "K80"}):
        assert test_client.post("/api/chat-models/use", headers=headers, json=bad).status_code == 422
    assert test_client.post("/api/chat-models/use", headers=headers, json={"model": "other"}).status_code == 404
    started = test_client.post("/api/chat-models/use", headers=headers, json={"model": GLIMMER})
    assert started.status_code == 202 and started.json()["chosen"] == GLIMMER
    studio.refuse["/glimmer/stop"] = (409, "Video is using Colab. Stop it first.")
    refused = test_client.post("/api/chat-models/colab/stop", headers=headers)
    assert refused.status_code == 409 and refused.json()["detail"] == "Video is using Colab. Stop it first."


def test_an_install_without_studio_offers_no_choice(studio, test_client, monkeypatch):
    monkeypatch.delenv("ORVYN_STUDIO_URL")
    headers = test_client.auth_headers
    assert test_client.get("/api/chat-models", headers=headers).json() == {"active": None, "chosen": None, "models": []}
    assert test_client.post("/api/chat-models/use", headers=headers, json={"model": HOME}).status_code == 404
