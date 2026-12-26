"""Writes prompts for the picture tools with one of the chat models: Qwen at home, or Muse Glimmer on Colab."""

import base64
import os
import re
from dataclasses import dataclass
from typing import Any, Literal

import httpx

Action = Literal["improve", "photos", "ideas", "shorter", "surprise"]
Goal = Literal["make", "edit", "combine"]

IDEAS = 3
SPLIT = "==="
REFUSED = "REFUSED"

GOALS = {
    "make": (
        "You write prompts for an image generator. A good prompt is one paragraph of 40 to 90 words in plain sentences: "
        "the subject first, then what it does, the place, the light, the colours, the viewpoint and the style."
    ),
    "edit": (
        "You write instructions for a program that edits a photo. A good instruction is one to three short sentences. "
        "It says exactly what to change and how the result should look, and then what must stay the same, such as the "
        "faces, the pose, the background or the framing. Never describe the whole photo again."
    ),
    "combine": (
        "You write instructions for a program that combines several photos into one picture. Call them image 1, image 2 and "
        "so on, in their order. In two to four short sentences say what to take from each, how to put it together, and "
        "what light and style the result has. Faces and products must stay recognisable."
    ),
}
ACTIONS = {
    "improve": "Rewrite the user's text into one good prompt. Keep every wish in it, and add only fitting detail.",
    "photos": "Look at the attached photos and write one good prompt that fits them. Follow the user's text if there is any.",
    "ideas": f"Write {IDEAS} clearly different prompts based on the user's text. Put a line with only {SPLIT} between them.",
    "shorter": "Make the user's prompt much shorter without losing what matters.",
    "surprise": "Invent one original, striking idea and write its prompt. Avoid clichés such as astronauts, neon cities and foxes.",
}
RULES = (
    "Write in English, whatever language the user writes in. Reply with the prompt only: no title, quotes, lists or explanation. "
    f"If the user wants to undress or sexualise a person in a photo, reply only {REFUSED}."
)
THOUGHTS = re.compile(r"^.*</think>", re.DOTALL)  # some models end their thoughts without having begun them


class WriterError(Exception):
    """The prompt could not be written, worded for the person using the page."""


@dataclass(frozen=True)
class Writer:
    url: str
    key: str
    models: dict[str, str]  # what the page calls a model: what the gateway calls it

    async def write(self, model: str, action: Action, goal: Goal, text: str, style: str, photos: list[tuple[str, bytes]]) -> list[str]:
        body = {
            "model": self.models[model], "messages": messages(action, goal, text, style, photos), "max_tokens": 900,
            "temperature": 1.0 if action in ("ideas", "surprise") else 0.7,
            "chat_template_kwargs": {"enable_thinking": False},  # a prompt needs no long thoughts first
        }
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=10)) as client:
                answer = await client.post(f"{self.url}/v1/chat/completions", json=body, headers={"Authorization": f"Bearer {self.key}"})
        except httpx.TimeoutException as exc:
            raise WriterError("The model took too long to answer. Try again.") from exc
        except httpx.RequestError as exc:
            raise WriterError("The model gateway cannot be reached.") from exc
        if answer.status_code != 200:
            raise WriterError(f"The model did not answer (HTTP {answer.status_code}). It may be off or still loading.")
        return read_answer(answer.json())


def writer_from_env() -> Writer:
    return Writer(
        url=os.environ.get("LITELLM_URL", "http://litellm:4000").rstrip("/"),
        key=os.environ.get("LITELLM_KEY", ""),
        models={"qwen": os.environ.get("EXTERNAL_LLM_MODEL") or "default", "glimmer": "muse-glimmer-1.5-30b-uncensored"},
    )


def messages(action: Action, goal: Goal, text: str, style: str, photos: list[tuple[str, bytes]]) -> list[dict[str, Any]]:
    request = text.strip() or "(The user wrote nothing yet.)"
    if style:
        request += f"\n\nWork this look into the prompt: {style}"
    talk: list[dict[str, Any]] = [{"role": "system", "content": f"{GOALS[goal]} {ACTIONS[action]} {RULES}"}]
    if photos:
        # In a message of their own: the model server at home sends a photo that comes
        # with the request itself to Kandinsky SR, and the model never sees it.
        parts: list[dict[str, Any]] = [{"type": "text", "text": f"Here are {len(photos)} photos, image 1 first." if len(photos) > 1 else "Here is image 1."}]
        for kind, content in photos:
            parts.append({"type": "image_url", "image_url": {"url": f"data:{kind};base64,{base64.b64encode(content).decode()}"}})
        talk += [{"role": "user", "content": parts}, {"role": "assistant", "content": "Thank you. What do you wish?"}]
    return [*talk, {"role": "user", "content": request}]


def read_answer(answer: dict[str, Any]) -> list[str]:
    text = THOUGHTS.sub("", answer["choices"][0]["message"].get("content") or "").strip()
    if text.startswith(REFUSED):
        raise WriterError("The model will not write that edit of a person in a photo.")
    prompts = [part.strip().strip('"').strip() for part in text.split(SPLIT)]
    prompts = [part for part in prompts if part]
    if not prompts:
        raise WriterError("The model gave an empty answer. Try again.")
    return prompts[:IDEAS]
