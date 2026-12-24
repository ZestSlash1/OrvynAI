"""Gets the model that a task needs running before the task starts.

One model runs on the owner's own machine. The other runs on Google Colab, where
Studio starts it (extensions/services/upscayl).
"""

from __future__ import annotations

import http.client
import json
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable

from .projects import ProjectError

POLL_SECONDS = 3
HOME_LOAD_SECONDS = 320
# Google can be out of the usual GPU for hours, and nearly always has this one. A slow task beats one that never starts.
SPARE_GPU = "T4"
SPARE_GPU_AFTER_SECONDS = 120
HOME_WENT_DOWN = (
    "The model server on your home machine went down while it worked on this, and does not answer now. It may be too small for "
    "requests of this size. Go on with another model, or look at the server's log at home before you try again."
)


class Models:
    def __init__(self, home_model: str, home_url: str, studio_url: str) -> None:
        self._home_model, self._home_url, self._studio_url = home_model, home_url.rstrip("/"), studio_url.rstrip("/")

    def make_ready(self, model: str, note: Callable[[str], None], stopped: threading.Event) -> None:
        """Return once the model answers, or when the task is stopped."""
        if model == self._home_model:
            self._make_home_ready(note)
        else:
            self._make_colab_ready(model, note, stopped)

    def keep_awake(self, model: str) -> None:
        """Tell Colab that a task still needs its model, also while it only runs tests."""
        if model != self._home_model:
            try:
                self._ask("POST", f"{self._studio_url}/glimmer/keep")
            except (OSError, http.client.HTTPException, ValueError):
                pass  # the task notices by itself if the model is really gone

    def explain_failure(self, model: str, error: str) -> str:
        """Why a model failed. A server at home that went down is worth saying: trying again would do it again."""
        return HOME_WENT_DOWN if model == self._home_model and not self._home_answers() else error

    def _make_home_ready(self, note: Callable[[str], None]) -> None:
        if self._home_answers():
            return
        note("Loading the model on your home machine")
        try:
            self._ask("POST", f"{self._studio_url}/home-model/load", seconds=HOME_LOAD_SECONDS)
        except (OSError, http.client.HTTPException, ValueError):
            pass  # what counts is whether it answers now
        if not self._home_answers():
            raise ProjectError("The model on your home machine is not answering. Turn that machine on, or choose another model.")

    def _home_answers(self) -> bool:
        try:
            listed = self._ask("GET", f"{self._home_url}/v1/models")
        except (OSError, http.client.HTTPException, ValueError):
            return False
        for entry in listed.get("data") or []:
            if entry.get("id") == self._home_model:
                state = entry.get("status")
                return not isinstance(state, dict) or state.get("value") == "loaded"
        return False

    def _make_colab_ready(self, model: str, note: Callable[[str], None], stopped: threading.Event) -> None:
        asked, waiting_since = False, None
        while not stopped.is_set():
            status = self._colab_status()
            if status["model"] != model:
                raise ProjectError("Orvyn does not have this model.")
            if status["phase"] == "ready":
                return
            if status["phase"] == "off":
                if asked:
                    raise ProjectError(status["error"] or status["notice"] or "The model on Colab did not start.")
                self._start_colab()
                asked = True
            waiting_since = (waiting_since or time.monotonic()) if status.get("waiting_for_gpu") else None
            if waiting_since and status["gpu"] != SPARE_GPU and time.monotonic() - waiting_since >= SPARE_GPU_AFTER_SECONDS:
                self._ask_for_spare_gpu()
            note(_progress(status))
            stopped.wait(POLL_SECONDS)

    def _ask_for_spare_gpu(self) -> None:
        try:
            self._start_colab(SPARE_GPU)
        except ProjectError:
            pass  # the usual one came just now, which the next look at the status shows

    def _colab_status(self) -> dict[str, Any]:
        try:
            return self._ask("GET", f"{self._studio_url}/glimmer/status")
        except (OSError, http.client.HTTPException, ValueError) as exc:
            raise ProjectError("Studio, which runs Google Colab for Orvyn, is not answering.") from exc

    def _start_colab(self, gpu: str = "") -> None:
        try:
            self._ask("POST", f"{self._studio_url}/glimmer/start", {"gpu": gpu} if gpu else {})
        except urllib.error.HTTPError as exc:
            raise ProjectError(_detail(exc)) from exc

    @staticmethod
    def _ask(method: str, url: str, body: dict[str, Any] | None = None, seconds: float = 15) -> dict[str, Any]:
        data = None if method == "GET" else json.dumps(body or {}).encode()
        request = urllib.request.Request(url, data, {"Content-Type": "application/json", "User-Agent": "orvyn"}, method=method)
        with urllib.request.urlopen(request, timeout=seconds) as response:
            return json.load(response)


def _progress(status: dict[str, Any]) -> str:
    if status["phase"] == "stopping":
        return "Waiting for the last Colab machine to stop"
    step = status["step"] or "Starting Google Colab"
    return step if status["percent"] is None else f"{step}, {status['percent']}%"


def _detail(error: urllib.error.HTTPError) -> str:
    try:
        return str(json.load(error)["detail"])
    except (ValueError, KeyError, TypeError):
        return f"Studio could not start Google Colab (HTTP {error.code})."
