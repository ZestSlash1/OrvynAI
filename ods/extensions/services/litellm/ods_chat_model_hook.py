"""Sends chats to Muse Glimmer while it runs on Colab, and to the usual model otherwise.

ODS asks for a model as ``ods/current`` or ``default``. Studio owns the Colab
machine, so it is asked before each such request whether Glimmer answers chats
now. A reply that already started stays with its model, and a request that names
a model is never changed. See extensions/services/upscayl/README.md.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import httpx
from litellm.integrations.custom_logger import CustomLogger

log = logging.getLogger("ods-chat-model")

CHAT_ALIASES = frozenset({"ods/current", "default"})
GLIMMER_MODEL = "muse-glimmer-1.5-30b-uncensored"


class ChatModelHook(CustomLogger):
    def __init__(self, studio_url: str) -> None:
        super().__init__()
        self._studio_url = studio_url.rstrip("/")

    async def async_pre_call_hook(self, user_api_key_dict: Any, cache: Any, data: dict, call_type: str) -> dict:
        if data.get("model") in CHAT_ALIASES and await self._glimmer_answers():
            data["model"] = GLIMMER_MODEL
        return data

    async def _glimmer_answers(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=2) as client:
                reply = await client.get(f"{self._studio_url}/glimmer/answering")
                reply.raise_for_status()
        except httpx.HTTPError as exc:
            # Glimmer can only be reached through Studio, so without it the usual model answers.
            log.warning("Studio did not say which model answers chats (%s); using the usual one", type(exc).__name__)
            return False
        return reply.json()["answering"] is True


chat_model_hook = ChatModelHook(os.environ.get("ORVYN_STUDIO_URL", ""))
