"""The only way out of a project task's sandbox.

A task runs on a private network where nothing else answers. Here it can ask the
model for completions, without ever seeing a key, and open HTTPS connections to
public addresses, for example to install packages. It cannot reach this server's
own services, the home network or the cloud's internal addresses.
"""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import os
import socket
import time

from aiohttp import ClientError, ClientSession, ClientTimeout, web

MODEL_PORT = 4000
PROXY_PORT = 3128
MAX_BODY = 32 * 1024 * 1024
HEAD_SECONDS = 15
CONNECT_SECONDS = 20
# OpenCode tries a failed request again. After this many in a row it gets an answer that ends the task: a server that
# goes down over a request would otherwise be started and brought down again and again.
MOST_FAILURES = 4
FORGET_FAILURES_SECONDS = 300
GIVE_UP = 424  # OpenCode tries again after a 5xx or 429, and not after this
FAILED = "The model's server is not working right now (error {}). Try again later, or go on with another model."

log = logging.getLogger("project-task-gateway")
MODEL_URL = web.AppKey("model_url", str)
KEY = web.AppKey("key", str)
MODELS = web.AppKey("models", frozenset)
FAILURES = web.AppKey("failures", dict)


class Refused(Exception):
    """A connection that the sandbox may not make."""


def failed(app: web.Application, model: str, status: int) -> web.Response:
    """Say that the model's server failed, and for good when it keeps failing."""
    count, last = app[FAILURES].get(model, (0, 0.0))
    now = time.monotonic()
    count = count + 1 if now - last < FORGET_FAILURES_SECONDS else 1
    app[FAILURES][model] = (count, now)
    message = {"type": "model_unavailable", "message": FAILED.format(status)}
    return web.json_response({"error": message}, status=GIVE_UP if count >= MOST_FAILURES else status)


async def complete(request: web.Request) -> web.StreamResponse:
    """Pass a completion request to the model gateway, and its answer back as it arrives."""
    body = await request.read()
    try:
        model = json.loads(body)["model"]
    except (ValueError, KeyError, TypeError):
        raise web.HTTPBadRequest(text="A completion request needs a model.") from None
    if model not in request.app[MODELS]:
        raise web.HTTPForbidden(text="A project task may not use this model.")
    # Reading a long prompt can take minutes before the first word arrives.
    async with ClientSession(timeout=ClientTimeout(total=None, sock_connect=10)) as client:
        try:
            answer = await client.post(
                request.app[MODEL_URL] + "/v1/chat/completions", data=body,
                headers={
                    "Authorization": f"Bearer {request.app[KEY]}", "Content-Type": "application/json",
                    "x-litellm-num-retries": "0",  # otherwise LiteLLM quietly asks three times
                },
            )
        except ClientError:
            return failed(request.app, model, 502)
        async with answer:
            if answer.status >= 500 or answer.status == 429:
                log.warning("the model's server failed with %d: %s", answer.status, (await answer.text())[:500])
                return failed(request.app, model, answer.status)
            request.app[FAILURES].pop(model, None)
            response = web.StreamResponse(
                status=answer.status, headers={"Content-Type": answer.headers.get("Content-Type", "application/json")},
            )
            await response.prepare(request)
            async for piece in answer.content.iter_any():
                await response.write(piece)
            await response.write_eof()
            return response


async def health(_request: web.Request) -> web.Response:
    return web.json_response({"status": "ok"})


def model_app(model_url: str, key: str, models: frozenset[str]) -> web.Application:
    app = web.Application(client_max_size=MAX_BODY)
    app[MODEL_URL], app[KEY], app[MODELS], app[FAILURES] = model_url.rstrip("/"), key, models, {}
    app.router.add_post("/v1/chat/completions", complete)
    app.router.add_get("/health", health)
    return app


async def public_address(host: str) -> str:
    """An address of this host that is on the public internet."""
    try:
        found = await asyncio.get_running_loop().getaddrinfo(host, 443, family=socket.AF_INET, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise Refused(f"{host} was not found") from None
    addresses = {info[4][0] for info in found}
    # One private answer among public ones is how a name is pointed at a hidden service.
    if not all(ipaddress.ip_address(address).is_global for address in addresses):
        raise Refused(f"{host} is not on the public internet")
    return addresses.pop()


async def requested_host(reader: asyncio.StreamReader) -> str:
    """The host a client asks to be connected to."""
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), HEAD_SECONDS)
        method, target, _version = head.split(b"\r\n", 1)[0].decode("ascii").split(" ")
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, TimeoutError, ValueError):
        raise Refused("that was not a proxy request") from None
    host, _, port = target.rpartition(":")
    if method != "CONNECT" or port != "443" or not host:
        raise Refused("only HTTPS connections are allowed")
    return host


async def forward(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    while piece := await reader.read(65536):
        writer.write(piece)
        await writer.drain()


async def proxy(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """Connect a task to one public HTTPS server. What passes through stays encrypted."""
    try:
        try:
            host = await requested_host(reader)
            # Connect to the address that was checked, not to the name again.
            far_reader, far_writer = await asyncio.wait_for(asyncio.open_connection(await public_address(host), 443), CONNECT_SECONDS)
        except (Refused, OSError, TimeoutError) as exc:
            log.info("refused: %s", exc)
            writer.write(f"HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nOrvyn's sandbox: {exc}.\n".encode())
            await writer.drain()
            return
        log.info("connected: %s", host)
        writer.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
        both = [asyncio.create_task(forward(reader, far_writer)), asyncio.create_task(forward(far_reader, writer))]
        try:
            await asyncio.wait(both, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in both:
                task.cancel()
            await asyncio.wait(both)
            far_writer.close()
    except ConnectionError:
        pass  # the task went away; there is nobody left to tell
    finally:
        writer.close()


async def main() -> None:
    models = frozenset(name.strip() for name in os.environ["PROJECT_TASK_MODELS"].split(",") if name.strip())
    # handler_cancellation: a stopped task must also stop the model that writes for it.
    runner = web.AppRunner(model_app(os.environ["MODEL_URL"], os.environ["LITELLM_KEY"], models), handler_cancellation=True)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", MODEL_PORT).start()
    server = await asyncio.start_server(proxy, "0.0.0.0", PROXY_PORT)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(main())
