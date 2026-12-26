"""The host agent's /v1/project-tasks requests."""

from __future__ import annotations

from typing import Any, Mapping

from .projects import ProjectError
from .service import ProjectTasks

PREFIX = "/v1/project-tasks"


def answer(tasks: ProjectTasks, method: str, path: str, query: Mapping[str, str], body: Mapping[str, Any]) -> tuple[int, dict[str, Any]]:
    """Do what a request asks. Returns the HTTP status and what to send back."""
    parts = path[len(PREFIX):].strip("/").split("/")
    try:
        if method == "GET":
            return 200, _read(tasks, parts, query)
        return 200, _change(tasks, parts, body)
    except LookupError as exc:
        return 404, {"error": str(exc.args[0]) if exc.args else "Not found"}
    except ProjectError as exc:
        return 409, {"error": str(exc)}
    except (TypeError, ValueError):
        return 400, {"error": "This request is not complete."}


def _read(tasks: ProjectTasks, parts: list[str], query: Mapping[str, str]) -> dict[str, Any]:
    if parts == [""]:
        return {"tasks": tasks.overview()}
    if parts == ["projects"]:
        return {"projects": tasks.projects()}
    if len(parts) == 1:
        return tasks.detail(parts[0], int(query.get("after") or 0))
    if len(parts) == 2 and parts[1] == "changes":
        return {"files": tasks.changes(parts[0])}
    if len(parts) == 2 and parts[1] == "file":
        return tasks.file(parts[0], _text(query, "path"))
    raise LookupError("Not found")


def _change(tasks: ProjectTasks, parts: list[str], body: Mapping[str, Any]) -> dict[str, Any]:
    if parts == [""]:
        made = tasks.create(_text(body, "project"), _text(body, "prompt"), _text(body, "model"), _text(body, "modelName"), body.get("planFirst") is True)
        return {"task": made}
    if parts == ["projects", "new"]:
        return {"project": tasks.create_project(_text(body, "name"), _text(body, "address", True))}
    if parts == ["projects"]:
        return {"project": tasks.describe_project(_text(body, "project"), _text(body, "notes", True), _text(body, "checks", True))}
    if len(parts) != 2:
        raise LookupError("Not found")
    task_id, action = parts
    if action == "ask":
        return {"task": tasks.ask(task_id, _text(body, "prompt"), _text(body, "model"), _text(body, "modelName"))}
    if action == "build":
        return {"task": tasks.build(task_id, _text(body, "plan"), _text(body, "model"), _text(body, "modelName"))}
    if action == "discard":
        tasks.discard(task_id)
        return {"task": None}
    if action in ("stop", "add", "undo"):
        return {"task": getattr(tasks, action)(task_id)}
    raise LookupError("Not found")


def _text(body: Mapping[str, Any], name: str, may_be_empty: bool = False) -> str:
    value = body.get(name)
    if not isinstance(value, str) or not (value or may_be_empty):
        raise ValueError(name)
    return value
