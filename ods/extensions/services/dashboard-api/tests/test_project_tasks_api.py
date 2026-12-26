"""The dashboard's project task routes, with a stand-in for the host agent."""

import asyncio

import pytest

from host_agent_client import AgentHTTPError, AgentUnavailable
from routers import project_tasks as router
from services import project_tasks

TASK = "20261223-0123abcd"


@pytest.fixture
def host(monkeypatch):
    class Host:
        asked: list = []
        reply: dict = {"tasks": []}
        problem: Exception | None = None

    async def request(method, path, *, payload=None, params=None, timeout=5):
        Host.asked.append((method, path, payload, params))
        if Host.problem:
            raise Host.problem
        return Host.reply

    async def overview():
        return {"models": [{"id": "qwen", "name": "Qwen4 35B"}]}

    Host.asked = []
    monkeypatch.setattr(project_tasks, "async_request_json", request)
    monkeypatch.setattr(router.chat_models, "overview", overview)
    return Host


def test_routes_pass_requests_on(host, test_client):
    headers = test_client.auth_headers
    assert test_client.get("/api/project-tasks").status_code == 401
    assert test_client.get("/api/project-tasks", headers=headers).json() == {"tasks": []}
    test_client.get("/api/project-tasks/projects", headers=headers)
    test_client.get(f"/api/project-tasks/{TASK}?after=3", headers=headers)
    test_client.get(f"/api/project-tasks/{TASK}/changes", headers=headers)
    test_client.get(f"/api/project-tasks/{TASK}/file?path=src/a%20b.js", headers=headers)
    made = test_client.post("/api/project-tasks", headers=headers, json={"project": "server/site", "prompt": "do it", "model": "qwen"})
    assert made.status_code == 202
    test_client.post(f"/api/project-tasks/{TASK}/ask", headers=headers, json={"prompt": "more", "model": "qwen"})
    test_client.post(f"/api/project-tasks/{TASK}/build", headers=headers, json={"plan": "- [ ] It", "model": "qwen"})
    test_client.post("/api/project-tasks/projects", headers=headers, json={"project": "server/site", "notes": "Cents.", "checks": ""})
    assert test_client.post("/api/project-tasks/projects/new", headers=headers, json={"name": "shop"}).status_code == 201
    test_client.post(f"/api/project-tasks/{TASK}/add", headers=headers)
    assert host.asked == [
        ("GET", "/v1/project-tasks", None, None),
        ("GET", "/v1/project-tasks/projects", None, None),
        ("GET", f"/v1/project-tasks/{TASK}", None, {"after": 3}),
        ("GET", f"/v1/project-tasks/{TASK}/changes", None, None),
        ("GET", f"/v1/project-tasks/{TASK}/file", None, {"path": "src/a b.js"}),
        ("POST", "/v1/project-tasks", {"project": "server/site", "prompt": "do it", "model": "qwen", "modelName": "Qwen4 35B", "planFirst": False}, None),
        ("POST", f"/v1/project-tasks/{TASK}/ask", {"prompt": "more", "model": "qwen", "modelName": "Qwen4 35B"}, None),
        ("POST", f"/v1/project-tasks/{TASK}/build", {"plan": "- [ ] It", "model": "qwen", "modelName": "Qwen4 35B"}, None),
        ("POST", "/v1/project-tasks/projects", {"project": "server/site", "notes": "Cents.", "checks": ""}, None),
        ("POST", "/v1/project-tasks/projects/new", {"name": "shop", "address": ""}, None),
        ("POST", f"/v1/project-tasks/{TASK}/add", {}, None),
    ]


def test_bad_requests_never_reach_the_host(host, test_client):
    headers = test_client.auth_headers
    for path in ("/nope", f"/{TASK}x", f"/{TASK}?after=-1", f"/{TASK}/file", f"/{TASK}/file?path="):
        assert test_client.get(f"/api/project-tasks{path}", headers=headers).status_code == 422
    assert test_client.post(f"/api/project-tasks/{TASK}/explode", headers=headers).status_code == 422
    good = {"project": "server/site", "prompt": "do it", "model": "qwen"}
    for bad in ({}, good | {"prompt": ""}, good | {"prompt": "x" * 40_001}):
        assert test_client.post("/api/project-tasks", headers=headers, json=bad).status_code == 422
    assert test_client.post("/api/project-tasks", headers=headers, json=good | {"model": "gpt"}).status_code == 404
    assert test_client.post(f"/api/project-tasks/{TASK}/build", headers=headers, json={"plan": "", "model": "qwen"}).status_code == 422
    assert test_client.post("/api/project-tasks/projects", headers=headers, json={"project": "server/site", "notes": "x" * 8001, "checks": ""}).status_code == 422
    assert host.asked == []


@pytest.mark.parametrize(
    ("problem", "status", "detail"),
    [
        (AgentHTTPError(409, "", '{"error": "This task changed nothing."}'), 409, "This task changed nothing."),
        (AgentHTTPError(404, "", '{"error": "Not found"}'), 404, "Restart Orvyn's host agent"),
        (AgentHTTPError(500, "", "boom"), 503, "not available"),
        (AgentUnavailable("down"), 503, "host agent is not answering"),
    ],
)
def test_the_hosts_refusals_reach_the_owner(host, test_client, problem, status, detail):
    host.problem = problem
    answer = test_client.post(f"/api/project-tasks/{TASK}/add", headers=test_client.auth_headers)
    assert answer.status_code == status and detail in answer.json()["detail"]


def test_which_model_a_task_needs(host):
    host.reply = {"tasks": [{"state": "review", "model": "qwen"}, {"state": "working", "model": "glimmer"}]}
    assert asyncio.run(project_tasks.is_using("glimmer")) and not asyncio.run(project_tasks.is_using("qwen"))
    host.problem = AgentUnavailable("down")
    assert not asyncio.run(project_tasks.is_using("glimmer"))
