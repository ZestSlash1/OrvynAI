"""Let a model do a task on a copy of a project, look at its changes, and add them."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi import Path as PathParam
from pydantic import BaseModel, Field

from security import verify_api_key
from services import chat_models, project_tasks

router = APIRouter(prefix="/api/project-tasks", tags=["project-tasks"], dependencies=[Depends(verify_api_key)])

TaskId = Annotated[str, PathParam(pattern=r"^[0-9]{8}-[0-9a-f]{8}$")]


class Ask(BaseModel):
    prompt: str = Field(min_length=1, max_length=40_000)
    model: str = Field(min_length=1, max_length=256)


class NewTask(Ask):
    project: str = Field(min_length=1, max_length=300)
    planFirst: bool = False


class Build(BaseModel):
    plan: str = Field(min_length=1, max_length=40_000)
    model: str = Field(min_length=1, max_length=256)


class NewProject(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    address: str = Field(default="", max_length=500)


class ProjectNotes(BaseModel):
    project: str = Field(min_length=1, max_length=300)
    notes: str = Field(max_length=8000)
    checks: str = Field(max_length=2000)


async def _host(method: str, path: str = "", payload: dict[str, Any] | None = None, params: dict[str, Any] | None = None, seconds: float = 60) -> dict[str, Any]:
    try:
        return await project_tasks.ask(method, path, payload, params, seconds)
    except project_tasks.ProjectTaskError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


async def _named(body: Ask | Build) -> dict[str, Any]:
    """The request, with the model's name as people know it. Only models that Orvyn has are accepted."""
    for model in (await chat_models.overview())["models"]:
        if model["id"] == body.model:
            return {**body.model_dump(), "modelName": model["name"]}
    raise HTTPException(status_code=404, detail="Orvyn does not have this model right now.")


@router.get("")
async def list_tasks() -> dict[str, Any]:
    return await _host("GET")


@router.get("/projects")
async def list_projects() -> dict[str, Any]:
    return await _host("GET", "/projects")


@router.post("/projects/new", status_code=201)
async def create_project(body: NewProject) -> dict[str, Any]:
    return await _host("POST", "/projects/new", payload=body.model_dump(), seconds=170)  # a large repository takes a while


@router.post("/projects")
async def describe_project(body: ProjectNotes) -> dict[str, Any]:
    return await _host("POST", "/projects", payload=body.model_dump())


@router.post("", status_code=202)
async def create_task(body: NewTask) -> dict[str, Any]:
    return await _host("POST", payload=await _named(body))


@router.get("/{task_id}")
async def get_task(task_id: TaskId, after: Annotated[int, Query(ge=0)] = 0) -> dict[str, Any]:
    return await _host("GET", f"/{task_id}", params={"after": after})


@router.get("/{task_id}/changes")
async def get_changes(task_id: TaskId) -> dict[str, Any]:
    return await _host("GET", f"/{task_id}/changes")


@router.get("/{task_id}/file")
async def get_file(task_id: TaskId, path: Annotated[str, Query(min_length=1, max_length=1000)]) -> dict[str, Any]:
    return await _host("GET", f"/{task_id}/file", params={"path": path})


@router.post("/{task_id}/ask", status_code=202)
async def ask_for_more(task_id: TaskId, body: Ask) -> dict[str, Any]:
    return await _host("POST", f"/{task_id}/ask", payload=await _named(body))


@router.post("/{task_id}/build", status_code=202)
async def build_plan(task_id: TaskId, body: Build) -> dict[str, Any]:
    return await _host("POST", f"/{task_id}/build", payload=await _named(body))


@router.post("/{task_id}/{action}")
async def act_on_task(task_id: TaskId, action: Literal["stop", "add", "undo", "discard"]) -> dict[str, Any]:
    return await _host("POST", f"/{task_id}/{action}", payload={})
