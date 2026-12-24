"""The sandbox gateway: what a project task can reach, and what it cannot."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("aiohttp")
from aiohttp import ClientSession, web  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "gateway"))
import gateway  # noqa: E402


async def started(app, **options):
    runner = web.AppRunner(app, **options)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    return runner, f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"


async def with_model(check):
    """Run a check against the gateway with a stand-in model gateway behind it."""
    seen = {"left": asyncio.Event()}

    async def answer(request):
        seen["key"], seen["body"] = request.headers["Authorization"], await request.json()
        seen["retries"] = request.headers.get("x-litellm-num-retries")
        if seen["body"].get("fail"):
            return web.json_response({"error": {"message": "litellm: too long"}}, status=seen["body"]["fail"])
        response = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
        await response.prepare(request)
        try:
            for number in range(200 if seen["body"].get("long") else 2):
                await response.write(f"data: {number}\n\n".encode())
                await asyncio.sleep(0.02)
        except (ConnectionError, asyncio.CancelledError):
            seen["left"].set()
            raise
        return response

    app = web.Application()
    app.router.add_post("/v1/chat/completions", answer)
    behind, behind_url = await started(app, handler_cancellation=True)
    front, url = await started(gateway.model_app(behind_url, "secret", frozenset({"glimmer"})), handler_cancellation=True)
    try:
        async with ClientSession() as client:
            await check(client, url, seen)
    finally:
        await front.cleanup()
        await behind.cleanup()


def test_completions_pass_through_with_the_key_added():
    async def check(client, url, seen):
        async with client.post(f"{url}/v1/chat/completions", json={"model": "glimmer"}) as reply:
            assert (reply.status, await reply.text()) == (200, "data: 0\n\ndata: 1\n\n")
            assert reply.headers["Content-Type"] == "text/event-stream"
        assert seen["key"] == "Bearer secret" and seen["body"] == {"model": "glimmer"}
        assert seen["retries"] == "0"  # LiteLLM would otherwise send each failing request three times

    asyncio.run(with_model(check))


@pytest.mark.parametrize("status", [530, 502, 429])
def test_a_failing_model_server_is_explained_in_plain_words(status):
    async def check(client, url, _seen):
        async with client.post(f"{url}/v1/chat/completions", json={"model": "glimmer", "fail": status}) as reply:
            assert reply.status == status  # so that OpenCode tries it again
            message = (await reply.json())["error"]["message"]
            assert f"not working right now (error {status})" in message and "litellm" not in message

    asyncio.run(with_model(check))


def test_a_server_that_keeps_failing_is_left_alone():
    async def check(client, url, _seen):
        async def ask(**body):
            async with client.post(f"{url}/v1/chat/completions", json={"model": "glimmer", **body}) as reply:
                return reply.status

        # OpenCode tries again after the first three, and ends the task at the fourth.
        assert [await ask(fail=520) for _ in range(4)] == [520, 520, 520, 424]
        assert await ask() == 200
        assert await ask(fail=520) == 520

    asyncio.run(with_model(check))


def test_a_model_gateway_that_is_away_is_explained_too():
    async def check():
        front, url = await started(gateway.model_app("http://127.0.0.1:9", "secret", frozenset({"glimmer"})))
        async with ClientSession() as client, client.post(f"{url}/v1/chat/completions", json={"model": "glimmer"}) as reply:
            assert reply.status == 502 and "not working right now" in (await reply.json())["error"]["message"]
        await front.cleanup()

    asyncio.run(check())


def test_an_error_about_the_request_itself_is_passed_on_as_it_is():
    async def check(client, url, _seen):
        async with client.post(f"{url}/v1/chat/completions", json={"model": "glimmer", "fail": 400}) as reply:
            # OpenCode shortens a conversation that is too long, and knows that from the model's own words.
            assert (reply.status, await reply.json()) == (400, {"error": {"message": "litellm: too long"}})

    asyncio.run(with_model(check))


@pytest.mark.parametrize(("body", "status"), [({"model": "paid-model"}, 403), ({}, 400), ([], 400), ("text", 400)])
def test_other_models_and_bad_requests_are_refused(body, status):
    async def check(client, url, seen):
        async with client.post(f"{url}/v1/chat/completions", data=json.dumps(body)) as reply:
            assert reply.status == status
        assert "key" not in seen

    asyncio.run(with_model(check))


@pytest.mark.parametrize("path", ["/v1/models", "/key/generate", "/v1/embeddings"])
def test_nothing_else_of_the_model_gateway_is_reachable(path):
    async def check(client, url, seen):
        async with client.post(f"{url}{path}", json={"model": "glimmer"}) as reply:
            assert reply.status in (404, 405)

    asyncio.run(with_model(check))


def test_the_model_stops_when_the_task_does():
    async def check(client, url, seen):
        reply = await client.post(f"{url}/v1/chat/completions", json={"model": "glimmer", "long": True})
        await reply.content.read(5)
        reply.close()
        await asyncio.wait_for(seen["left"].wait(), 5)

    asyncio.run(with_model(check))


async def ask_proxy(request: bytes) -> bytes:
    server = await asyncio.start_server(gateway.proxy, "127.0.0.1", 0)
    async with server:
        reader, writer = await asyncio.open_connection(*server.sockets[0].getsockname())
        writer.write(request)
        await writer.drain()
        answer = await asyncio.wait_for(reader.read(300), 10)
        writer.close()
        return answer


@pytest.mark.parametrize(
    "target",
    [
        "127.0.0.1:443", "localhost:443", "10.0.0.5:443", "172.18.0.1:443", "192.168.1.1:443",
        "100.64.0.1:443",  # the range that private networks such as Tailscale use
        "169.254.169.254:443",  # the cloud's internal address, which hands out credentials
        "0.0.0.0:443", "2130706433:443", "[::1]:443", "example.com:22", "example.com:80", ":443", "x" * 300 + ":443",
    ],
)
def test_private_and_other_connections_are_refused(target):
    answer = asyncio.run(ask_proxy(f"CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n".encode()))
    assert answer.startswith(b"HTTP/1.1 403")


@pytest.mark.parametrize("request_bytes", [b"GET http://example.com/ HTTP/1.1\r\n\r\n", b"nonsense\r\n\r\n", b"\xff\xfe\r\n\r\n"])
def test_only_connect_requests_are_understood(request_bytes):
    assert asyncio.run(ask_proxy(request_bytes)).startswith(b"HTTP/1.1 403")


def test_a_name_with_any_private_address_is_refused(monkeypatch):
    async def scenario(addresses):
        async def getaddrinfo(*_args, **_kwargs):
            return [(2, 1, 6, "", (address, 443)) for address in addresses]

        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await gateway.public_address("tricky.example")

    assert asyncio.run(scenario(["93.184.216.34"])) == "93.184.216.34"
    with pytest.raises(gateway.Refused):
        asyncio.run(scenario(["93.184.216.34", "10.0.0.5"]))


def test_a_public_server_is_connected_in_both_directions(monkeypatch):
    async def scenario():
        async def echo(reader, writer):
            writer.write(b"echo:" + await reader.read(100))
            await writer.drain()
            writer.close()

        far = await asyncio.start_server(echo, "127.0.0.1", 0)
        port, connect = far.sockets[0].getsockname()[1], asyncio.open_connection

        async def address(host):
            assert host == "registry.example"
            return "203.0.113.7"

        async def open_connection(host, asked_port, **options):
            assert (host, asked_port) == ("203.0.113.7", 443)
            return await connect("127.0.0.1", port)

        monkeypatch.setattr(gateway, "public_address", address)
        near = await asyncio.start_server(gateway.proxy, "127.0.0.1", 0)
        reader, writer = await connect(*near.sockets[0].getsockname())
        monkeypatch.setattr(gateway.asyncio, "open_connection", open_connection)
        writer.write(b"CONNECT registry.example:443 HTTP/1.1\r\n\r\n")
        assert (await reader.readuntil(b"\r\n\r\n")).startswith(b"HTTP/1.1 200")
        writer.write(b"hello")
        assert await asyncio.wait_for(reader.read(100), 5) == b"echo:hello"
        writer.close()
        near.close()
        far.close()

    asyncio.run(scenario())
