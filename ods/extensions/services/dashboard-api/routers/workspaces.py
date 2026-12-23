"""Workspace router for browsing, editing, searching, and running commands across machines."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator, AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from security import verify_api_key
from services.workspace_providers import (
    MachineOfflineError,
    WorkspaceError,
    get_providers,
    list_machines_status,
)

router = APIRouter(
    prefix="/api/pixel/machines",
    tags=["workspaces"],
    dependencies=[Depends(verify_api_key)],
)


class CreateProjectRequest(BaseModel):
    name: str
    git_url: str | None = None


class WriteFileRequest(BaseModel):
    project: str
    path: str
    content: str
    base_version: str | None = None


class ExecCommandRequest(BaseModel):
    project: str
    command: str
    timeout_sec: int = 60


class StreamCommandRequest(BaseModel):
    project: str
    command: str


_KEEPALIVE_SECONDS = 15.0


def _get_provider(machine_id: str):
    providers = get_providers()
    provider = providers.get(machine_id)
    if provider is None:
        raise HTTPException(status_code=404, detail=f"Unknown machine: {machine_id}")
    return provider


def _handle_error(exc: Exception) -> JSONResponse:
    if isinstance(exc, MachineOfflineError):
        return JSONResponse(
            status_code=503,
            content={
                "error": "machine_offline",
                "machine_id": exc.machine_id,
                "detail": exc.detail,
            },
        )
    if isinstance(exc, WorkspaceError):
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
        )
    raise exc


@router.get("")
async def get_machines() -> dict[str, Any]:
    machines = await list_machines_status()
    return {"machines": machines}


@router.get("/{machine_id}/projects")
async def list_projects(machine_id: str):
    provider = _get_provider(machine_id)
    try:
        projects = await provider.list_projects()
        return {"machine_id": machine_id, "projects": projects}
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


@router.post("/{machine_id}/projects")
async def create_project(machine_id: str, body: CreateProjectRequest):
    provider = _get_provider(machine_id)
    try:
        project = await provider.create_project(body.name, git_url=body.git_url)
        return {"machine_id": machine_id, "project": project}
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


@router.get("/{machine_id}/tree")
async def get_tree(
    machine_id: str,
    project: str = Query(...),
    max_depth: int = Query(4, ge=1, le=12),
):
    provider = _get_provider(machine_id)
    try:
        return await provider.get_tree(project, max_depth=max_depth)
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


@router.get("/{machine_id}/file")
async def read_file(
    machine_id: str,
    project: str = Query(...),
    path: str = Query(...),
):
    provider = _get_provider(machine_id)
    try:
        return await provider.read_file(project, path)
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


@router.put("/{machine_id}/file")
async def write_file(machine_id: str, body: WriteFileRequest):
    provider = _get_provider(machine_id)
    try:
        return await provider.write_file(
            body.project,
            body.path,
            body.content,
            base_version=body.base_version,
        )
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


@router.get("/{machine_id}/search")
async def search_files(
    machine_id: str,
    project: str = Query(...),
    q: str = Query(...),
    max_results: int = Query(50, ge=1, le=200),
):
    provider = _get_provider(machine_id)
    try:
        return await provider.search(project, q, max_results=max_results)
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


@router.post("/{machine_id}/exec")
async def exec_command(machine_id: str, body: ExecCommandRequest):
    provider = _get_provider(machine_id)
    try:
        return await provider.exec_command(
            body.project,
            body.command,
            timeout_sec=body.timeout_sec,
        )
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)


def _event_line(event: dict[str, Any]) -> bytes:
    return json.dumps(event).encode() + b"\n"


async def _client_left(request: Request) -> None:
    """Returns once the page has closed the connection.

    request.is_disconnected() never turns true here: it only peeks, and the
    same-origin check in main.py wraps every request in a layer that must be waited on.
    """
    while (await request.receive())["type"] != "http.disconnect":
        pass


async def _command_events(
    events: AsyncGenerator[dict[str, Any], None], request: Request,
) -> AsyncIterator[bytes]:
    """One JSON object per line. Leaving the page or pressing Stop ends the command."""
    pending = asyncio.ensure_future(anext(events))
    left = asyncio.ensure_future(_client_left(request))
    try:
        while True:
            done, _ = await asyncio.wait(
                {pending, left}, timeout=_KEEPALIVE_SECONDS, return_when=asyncio.FIRST_COMPLETED)
            if left in done:
                left.result()
                return
            if pending in done:
                event = pending.result()
                # Always waiting for the next event, so cancelling it stops the command.
                pending = asyncio.ensure_future(anext(events))
                yield _event_line(event)
            else:
                # A quiet command must not look like a dead connection.
                yield b"\n"
    except StopAsyncIteration:
        return
    except (MachineOfflineError, WorkspaceError) as exc:
        yield _event_line({"type": "error", "detail": exc.detail})
    finally:
        pending.cancel()
        left.cancel()
        await asyncio.wait({pending, left})
        await events.aclose()


@router.post("/{machine_id}/exec/stream")
async def stream_command(machine_id: str, body: StreamCommandRequest, request: Request):
    provider = _get_provider(machine_id)
    events = provider.stream_command(body.project, body.command)
    try:
        # A bad project or an empty command is refused before anything streams.
        first = await anext(events)
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)

    async def lines() -> AsyncIterator[bytes]:
        yield _event_line(first)
        async for line in _command_events(events, request):
            yield line

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={
        "Cache-Control": "no-cache, no-store", "X-Accel-Buffering": "no",
    })


@router.get("/{machine_id}/git-diff")
async def get_git_diff(
    machine_id: str,
    project: str = Query(...),
):
    provider = _get_provider(machine_id)
    try:
        return await provider.get_git_diff(project)
    except (MachineOfflineError, WorkspaceError) as exc:
        return _handle_error(exc)
