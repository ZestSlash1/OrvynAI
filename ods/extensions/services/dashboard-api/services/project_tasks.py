"""Project tasks, which the host agent runs (bin/project_tasks)."""

from __future__ import annotations

import json
from typing import Any

from host_agent_client import AgentClientError, AgentHTTPError, async_request_json

ACTIVE = frozenset({"queued", "preparing", "waiting", "working"})
_PASSED_ON = frozenset({400, 404, 409})


class ProjectTaskError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


async def ask(method: str, path: str = "", payload: dict[str, Any] | None = None, params: dict[str, Any] | None = None, seconds: float = 60) -> dict[str, Any]:
    """Ask the host agent. Its own refusals are already worded for the owner."""
    try:
        return await async_request_json(method, f"/v1/project-tasks{path}", payload=payload, params=params, timeout=seconds)
    except AgentHTTPError as exc:
        if exc.status_code in _PASSED_ON:
            raise ProjectTaskError(exc.status_code, _reason(exc)) from exc
        raise ProjectTaskError(503, "Project tasks are not available right now.") from exc
    except AgentClientError as exc:
        raise ProjectTaskError(503, "Orvyn's host agent is not answering, so project tasks are not available right now.") from exc


def _reason(error: AgentHTTPError) -> str:
    try:
        reason = json.loads(error.response_text)["error"]
    except (ValueError, KeyError, TypeError):
        reason = ""
    # An agent from before project tasks answers every unknown path like this.
    return "Restart Orvyn's host agent to use project tasks." if reason in ("", "Not found") else str(reason)


async def is_using(model: str) -> bool:
    """Whether a task needs this model now."""
    try:
        tasks = (await ask("GET"))["tasks"]
    except ProjectTaskError:
        return False
    return any(task["state"] in ACTIVE and task["model"] == model for task in tasks)
