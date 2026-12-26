"""Runs the Muse Glimmer chat model on a Colab machine.

Starting takes a few minutes: Google hands over a machine, which then downloads
llama.cpp and the model. The model listens on that machine only. An SSH
connection through Google's `colab` tool brings its port here, so it never has a
public address.
"""

import asyncio
import contextlib
import json
import shlex
import time
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from fastapi.responses import JSONResponse, Response
from starlette.types import Message, Receive, Scope, Send

from app.colab import ANY, ANY_NOTE, USED_UP, ColabError, ConnectionLost, GpuSeeker, last_line
from app.glimmer_worker import MARK, PORT

WORKER = Path(__file__).with_name("glimmer_worker.py")

MODEL = "muse-glimmer-1.5-30b-uncensored"  # what the model gateway calls it
NAME = "Muse Glimmer 1.5 30B"
CONTEXT = 131072
WARM_UP_SECONDS = 240

REPO = "AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF"
REVISION = "e7a89419e5ef0e888720dd2eca9c7e76fdbfb9a2"
FULL = "Muse-Glimmer-1.5-30B-Uncensored-IQ4_XS.gguf"
SMALL = "Muse-Glimmer-1.5-30B-Uncensored-IQ3_S.gguf"
VISION = "mmproj-Muse-Glimmer-1.5-30B-Uncensored-BF16.gguf"
BYTES = {FULL: 15_219_000_000, SMALL: 12_520_000_000, VISION: 3_850_000_000}


@dataclass(frozen=True)
class Gpu:
    files: tuple[str, ...]  # the model, and what it needs to see images if that fits too
    note: str = ""  # what is different from the usual choice, for the person choosing


GPUS = {
    "L4": Gpu((FULL, VISION)),
    "A100": Gpu((FULL, VISION), "Faster, and uses more units an hour"),
    "G4": Gpu((FULL, VISION), "Faster, and uses more units an hour"),
    "T4": Gpu((SMALL,), "Nearly always free and uses fewer units, but slower, less exact and without images"),
}

def server_options(gpu: str) -> list[str]:
    weights, *vision = GPUS[gpu].files
    return [
        "--model", weights, *(option for file in vision for option in ("--mmproj", file, "--image-max-tokens", "4096")),
        "--alias", MODEL,
        "--jinja",  # the model's own chat format, which its tool calls need
        "--ctx-size", str(CONTEXT), "--parallel", "2", "--kv-unified",  # a chat and a project task share it
        "--n-gpu-layers", "99", "--flash-attn", "on",
        "--temp", "1.0", "--top-p", "0.95", "--top-k", "64",  # Meta's advice for this model
        "--no-webui",
    ]  # fmt: skip


SSH_OPTIONS = (
    "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
    # Every machine is new, so there is no key to compare with. Google's own
    # encrypted connection, which this one runs inside, proves whose machine it is.
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
)  # fmt: skip


@dataclass
class Glimmer(GpuSeeker):
    session = "orvyn-glimmer"
    worker = WORKER
    mark = MARK
    task_variable = "GLIMMER_TASK"
    port: int = 18081  # where the model can be reached here
    ssh: tuple[str, ...] = ("ssh",)
    reconnect_seconds: float = 2
    # Chats use Glimmer from the moment it is ready until it stops. A project
    # task can also use it by name while chats stay with the model at home.
    answers_chats: bool = field(default=False, init=False)
    _requests: int = field(default=0, init=False)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    @property
    def answering(self) -> bool:
        return self.answers_chats and self.takes_requests

    @property
    def takes_requests(self) -> bool:
        """With the units used up, the answer that is being written is finished and no other is begun."""
        return self.phase == "ready" and not self.balance.is_used_up

    def missing(self) -> list[str]:
        return [] if self.config.credentials.is_file() else ["signin"]

    def status(self) -> dict[str, Any]:
        return super().status() | {
            "model": MODEL, "name": NAME, "context": CONTEXT,
            "gpus": [{"id": ANY, "note": ANY_NOTE}, *({"id": name, "note": gpu.note} for name, gpu in GPUS.items())],
            "answers_chats": self.answers_chats,
        }

    @contextlib.contextmanager
    def in_use(self) -> Iterator[None]:
        """Keep the machine from counting as idle while a request runs."""
        self._requests += 1
        try:
            yield
        finally:
            self._requests -= 1
            self.touch()

    async def _serve(self) -> str:
        files = GPUS[self.config.gpu].files
        await self._remote({
            "action": "setup", "repo": REPO, "revision": REVISION, "files": files, "bytes": sum(BYTES[file] for file in files),
        }, silence=600)
        options = server_options(self.config.gpu)
        serving = asyncio.create_task(self._remote({"action": "serve", "options": options}, silence=300))
        link = asyncio.create_task(self._keep_link())
        try:
            return await self._watch(serving, link)
        finally:
            serving.cancel()
            link.cancel()
            await asyncio.wait([serving, link])

    async def _watch(self, serving: asyncio.Task[dict[str, Any]], link: asyncio.Task[None]) -> str:
        """Follow the model until its machine should stop. Returns why."""
        last_healthy = time.monotonic()
        async with httpx.AsyncClient(base_url=self.url, timeout=10) as client:
            while True:
                if link.done():
                    link.result()  # it only ends by failing, so this raises
                # The model keeps running when only the connection that started it is lost.
                if serving.done() and not isinstance(serving.exception(), ConnectionLost):
                    serving.result()
                healthy = await is_healthy(client)
                now = time.monotonic()
                if healthy:
                    last_healthy = now
                    if self.phase == "starting":
                        await self._warm_up(client)
                        self.phase = "ready"
                        self._show("")
                        self.touch()
                elif self.phase == "ready" and now - last_healthy >= self.config.lost_seconds:
                    raise ColabError("Contact with the Colab machine was lost, so it was stopped.")
                elif self.phase == "starting" and now - self._started >= self.config.start_seconds:
                    raise ColabError(f"{NAME} did not start in time, so Colab was stopped.")
                self.balance.latest()
                if self.balance.is_used_up and not self._requests:
                    return f"{USED_UP}, so {NAME} was stopped."
                if self.phase == "ready":
                    self._learn_rate()
                if self.phase == "ready" and not self._requests and now - self._last_used >= self.config.idle_seconds:
                    return f"{NAME} stopped because it was idle."
                await asyncio.sleep(self.config.poll_seconds)

    async def _warm_up(self, client: httpx.AsyncClient) -> None:
        """Ask something once, because an older GPU compiles code during its first answer. That can take minutes."""
        self._show("Warming up")
        question = {"messages": [{"role": "user", "content": "word " * 600}], "max_tokens": 8}
        try:
            await client.post("/v1/chat/completions", json=question, timeout=WARM_UP_SECONDS)
        except httpx.HTTPError:
            pass  # only the first real answer is slower then; `_watch` notices a model that is really gone

    async def _keep_link(self) -> None:
        """Bring the model's port here, and connect again whenever that drops."""
        key = self.config.home / ".ssh" / "id_ed25519"
        if not key.is_file():
            await self._make_key(key)
        proxy = shlex.join([*self.config.command, "ssh", "--proxy-mode", "-s", self.session, "-i", str(key)])
        while True:
            process = await asyncio.create_subprocess_exec(
                *self.ssh, "-N", "-L", f"127.0.0.1:{self.port}:127.0.0.1:{PORT}", "-i", str(key),
                "-o", f"ProxyCommand={proxy}", *SSH_OPTIONS, "root@colab-runtime",
                stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL,
            )
            try:
                await process.wait()
            finally:
                if process.returncode is None:
                    process.terminate()
                    await process.wait()
            await asyncio.sleep(self.reconnect_seconds)
            # Asking for a machine that is gone would make the tool rent a new one.
            code, text = await self._cli("status", "-s", self.session, timeout=60)
            if code and "not found" in text:
                raise ColabError("Google took the Colab machine away.")

    async def _make_key(self, key: Path) -> None:
        key.parent.mkdir(mode=0o700, exist_ok=True)
        process = await asyncio.create_subprocess_exec(
            "ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(key),
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await process.communicate()
        if process.returncode:
            raise ColabError(f"Could not make a key for the Colab machine: {last_line(output.decode(errors='replace'))}")

    async def _cleanup(self) -> None:
        self.answers_chats = False
        self.balance.forget()
        self._show("")


async def is_healthy(client: httpx.AsyncClient) -> bool:
    try:
        return (await client.get("/health")).status_code == 200
    except httpx.HTTPError:
        return False


class ModelAnswer(Response):
    """Passes one request to Glimmer and its answer back, piece by piece.

    The model stops writing when the caller leaves, so Stop in a chat really stops it.
    """

    def __init__(self, machine: Glimmer, method: str, path: str, body: bytes) -> None:
        self.machine, self.method, self.path, self.content = machine, method, path, body
        self.background = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        with self.machine.in_use():
            answering = asyncio.create_task(self._answer(scope, receive, send))
            leaving = asyncio.create_task(caller_left(receive))
            try:
                await asyncio.wait([answering, leaving], return_when=asyncio.FIRST_COMPLETED)
                if answering.done():
                    answering.result()
            finally:
                answering.cancel()
                leaving.cancel()
                await asyncio.wait([answering, leaving])

    async def _answer(self, scope: Scope, receive: Receive, send: Send) -> None:
        # Reading a long prompt can take minutes, and nothing arrives meanwhile.
        timeout = httpx.Timeout(None, connect=10)
        async with httpx.AsyncClient(base_url=self.machine.url, timeout=timeout) as client:
            request = client.build_request(
                self.method, self.path, content=self.content, headers={"Content-Type": "application/json"},
            )
            try:
                answer = await client.send(request, stream=True)
            except httpx.TransportError:
                refusal = {"error": {"message": f"{NAME} cannot be reached on Colab right now.", "type": "model_unreachable"}}
                await JSONResponse(refusal, 502)(scope, receive, send)
                return
            content_type = answer.headers.get("content-type", "application/json").encode()
            start: Message = {"type": "http.response.start", "status": answer.status_code, "headers": [(b"content-type", content_type)]}
            await send(start)
            async for piece in answer.aiter_raw():
                await send({"type": "http.response.body", "body": piece, "more_body": True})
            await send({"type": "http.response.body", "body": b""})


async def caller_left(receive: Receive) -> None:
    while (await receive())["type"] != "http.disconnect":
        pass
