"""Choose which model answers chats, and see how far its start has come."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from security import verify_api_key
from services import chat_models

router = APIRouter(prefix="/api/chat-models", tags=["chat-models"], dependencies=[Depends(verify_api_key)])


class UseModel(BaseModel):
    model: str = Field(min_length=1, max_length=256)
    # Which Colab GPU to ask Google for. Left out, any that is free, or the one already asked for.
    gpu: Literal["any", "L4", "A100", "G4", "T4"] | None = None


@router.get("")
async def get_chat_models() -> dict[str, Any]:
    return await chat_models.overview()


@router.post("/use", status_code=202)
async def use_chat_model(body: UseModel) -> dict[str, Any]:
    if not chat_models.is_set_up():
        raise HTTPException(status_code=404, detail="Choosing a chat model is not set up here.")
    try:
        if body.model == chat_models.home_model():
            await chat_models.use_home()
        else:
            glimmer = await chat_models.glimmer_status()
            if glimmer and body.model != glimmer["model"]:
                raise HTTPException(status_code=404, detail="Orvyn does not have this model.")
            await chat_models.use_glimmer(body.gpu)
    except chat_models.ChatModelError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return await chat_models.overview()


@router.post("/colab/stop")
async def stop_colab_model() -> dict[str, Any]:
    try:
        await chat_models.stop_glimmer()
    except chat_models.ChatModelError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return await chat_models.overview()
