"""Unit tests for workspace providers and router."""

from __future__ import annotations

import asyncio
import json
import os
import signal
import subprocess
import tempfile
import time
import unittest
from collections.abc import MutableMapping
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx

from services import workspace_providers
from services.workspace_providers import (
    LocalFsProvider,
    MachineOfflineError,
    RemoteBridgeProvider,
    WorkspaceError,
    _health_cache,
    list_machines_status,
)


class TestLocalFsProvider(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = self._tmp.name
        # Create sample project and ignored/sensitive dirs
        os.makedirs(os.path.join(self.root, "alpha", "src"))
        os.makedirs(os.path.join(self.root, "alpha", "node_modules", "pkg"))
        os.makedirs(os.path.join(self.root, ".ssh"))
        os.makedirs(os.path.join(self.root, ".aws"))
        os.makedirs(os.path.join(self.root, "node_modules"))
        with open(os.path.join(self.root, "alpha", "README.md"), "w", encoding="utf-8") as f:
            f.write("# Alpha\nhello workspace\n")
        with open(os.path.join(self.root, "alpha", "src", "app.py"), "w", encoding="utf-8") as f:
            f.write("def greet():\n    return 'hello'\n")
        with open(os.path.join(self.root, "alpha", "node_modules", "pkg", "index.js"), "w", encoding="utf-8") as f:
            f.write("hello ignored\n")

        self.provider = LocalFsProvider("zebi-sg-01", "zebi-sg-01", [self.root])

    def tearDown(self) -> None:
        self._tmp.cleanup()

    async def test_list_projects_skips_sensitive_and_ignored(self) -> None:
        projects = await self.provider.list_projects()
        names = [p["name"] for p in projects]
        self.assertEqual(names, ["alpha"])

    async def test_list_projects_leaves_out_settings_and_caches(self) -> None:
        for name in (".github", ".ruff_cache"):
            os.mkdir(os.path.join(self.root, name))
        self.assertEqual([p["name"] for p in await self.provider.list_projects()], ["alpha"])

    async def test_create_project_and_conflict(self) -> None:
        created = await self.provider.create_project("beta")
        self.assertEqual(created["name"], "beta")
        self.assertTrue(os.path.isdir(os.path.join(self.root, "beta")))

        with self.assertRaises(WorkspaceError) as ctx:
            await self.provider.create_project("beta")
        self.assertEqual(ctx.exception.status_code, 409)

        readonly = LocalFsProvider("ro", "ro", [self.root], allow_create=False)
        with self.assertRaises(WorkspaceError) as ctx_ro:
            await readonly.create_project("gamma")
        self.assertEqual(ctx_ro.exception.status_code, 403)

    async def test_get_tree_respects_depth_and_skips(self) -> None:
        tree = await self.provider.get_tree("alpha", max_depth=3)
        paths = [e["path"] for e in tree["entries"]]
        self.assertIn("README.md", paths)
        self.assertIn("src/app.py", paths)
        self.assertFalse(any("node_modules" in p for p in paths))

    async def test_read_write_and_409_conflict(self) -> None:
        read_res = await self.provider.read_file("alpha", "README.md")
        self.assertIn("hello workspace", read_res["content"])
        v1 = read_res["version"]

        write_res = await self.provider.write_file("alpha", "README.md", "# Updated\n", base_version=v1)
        self.assertNotEqual(write_res["version"], v1)

        with self.assertRaises(WorkspaceError) as ctx:
            await self.provider.write_file("alpha", "README.md", "# Stale\n", base_version=v1)
        self.assertEqual(ctx.exception.status_code, 409)

    async def test_traversal_returns_403(self) -> None:
        for bad_path in ("../etc/passwd", "/etc/passwd", "../../secret"):
            with self.assertRaises(WorkspaceError) as ctx_r:
                await self.provider.read_file("alpha", bad_path)
            self.assertEqual(ctx_r.exception.status_code, 403)

            with self.assertRaises(WorkspaceError) as ctx_w:
                await self.provider.write_file("alpha", bad_path, "x")
            self.assertEqual(ctx_w.exception.status_code, 403)

        with self.assertRaises(WorkspaceError) as ctx_proj:
            await self.provider.get_tree("../outside")
        self.assertEqual(ctx_proj.exception.status_code, 403)

    async def test_search(self) -> None:
        res = await self.provider.search("alpha", "hello")
        paths = [m["path"] for m in res["matches"]]
        self.assertIn("README.md", paths)
        self.assertIn("src/app.py", paths)
        self.assertFalse(any("node_modules" in p for p in paths))

    async def _stream(self, command: str) -> list[dict]:
        return [event async for event in self.provider.stream_command("alpha", command)]

    async def test_stream_command_reports_output_and_exit_code(self) -> None:
        events = await self._stream("printf 'h\\303\\251llo'; echo oops >&2; exit 3")
        self.assertEqual(events[0], {"type": "start", "stoppable": True})
        self.assertEqual(events[-1], {"type": "exit", "exit_code": 3})
        text = {name: "".join(e["text"] for e in events if e.get("stream") == name) for name in ("stdout", "stderr")}
        self.assertEqual(text, {"stdout": "h\u00e9llo", "stderr": "oops\n"})

    async def test_stream_command_delivers_output_before_the_command_ends(self) -> None:
        events = self.provider.stream_command("alpha", "echo first; sleep 30")
        await anext(events)
        self.assertEqual((await asyncio.wait_for(anext(events), 5))["text"], "first\n")
        await events.aclose()

    async def test_closing_the_stream_stops_the_command_and_its_children(self) -> None:
        # The child ignores the polite request, so this also covers the forced stop.
        events = self.provider.stream_command("alpha", "(trap '' TERM; echo $BASHPID$(sh -c 'echo $PPID'); while :; do sleep 0.1; done) & wait")
        await anext(events)
        await asyncio.wait_for(anext(events), 5)
        with patch("services.workspace_providers._STOP_GRACE_SECONDS", 0.3), \
                patch("services.workspace_providers._signal_group", wraps=workspace_providers._signal_group) as signals:
            await asyncio.wait_for(events.aclose(), 5)
        proc = signals.call_args.args[0]
        self.assertIsNotNone(proc.returncode)
        for _ in range(40):
            if not workspace_providers._signal_group(proc, 0):
                return
            await asyncio.sleep(0.05)
        self.fail("the command's children are still running")

    async def test_a_background_program_outlives_its_command(self) -> None:
        events = await self._stream("sleep 30 >/dev/null 2>&1 & echo $!")
        pid = int(next(e["text"] for e in events if e["type"] == "output"))
        os.kill(pid, 0)
        os.kill(pid, signal.SIGKILL)

    async def test_stream_command_refuses_an_empty_command(self) -> None:
        with self.assertRaises(WorkspaceError):
            await self._stream("  ")

    async def test_exec_command(self) -> None:
        res = await self.provider.exec_command("alpha", "pwd && ls README.md")
        self.assertEqual(res["exit_code"], 0)
        self.assertIn("README.md", res["stdout"])

    async def test_get_git_diff_structured_non_git_and_uploads(self) -> None:
        non_git = await self.provider.get_git_diff("alpha")
        self.assertEqual(non_git, {"is_git": False, "files": []})

        repo = os.path.join(self.root, "repo-proj")
        os.makedirs(repo)
        subprocess.run(["git", "init"], cwd=repo, check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "a@b.c"], cwd=repo, check=True, capture_output=True)
        subprocess.run(["git", "config", "user.name", "Test"], cwd=repo, check=True, capture_output=True)
        app_py = os.path.join(repo, "app.py")
        with open(app_py, "w", encoding="utf-8") as f:
            f.write("print('one')\n")
        subprocess.run(["git", "add", "app.py"], cwd=repo, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "init"], cwd=repo, check=True, capture_output=True)
        with open(app_py, "w", encoding="utf-8") as f:
            f.write("print('two')\n")
        with open(os.path.join(repo, "notes.txt"), "w", encoding="utf-8") as f:
            f.write("added line\n")

        diff_res = await self.provider.get_git_diff("repo-proj")
        self.assertTrue(diff_res["is_git"])
        by_path = {f["path"]: f for f in diff_res["files"]}
        self.assertIn("app.py", by_path)
        self.assertEqual(by_path["app.py"]["status"], "M")
        self.assertEqual(by_path["app.py"]["additions"], 1)
        self.assertEqual(by_path["app.py"]["deletions"], 1)
        self.assertIn("+print('two')", by_path["app.py"]["patch"])
        self.assertIn("notes.txt", by_path)
        self.assertEqual(by_path["notes.txt"]["status"], "U")
        self.assertEqual(by_path["notes.txt"]["additions"], 1)

        uploads = LocalFsProvider("uploads", "Orvyn Uploads", [self.root])
        self.assertEqual(await uploads.get_git_diff("repo-proj"), {"is_git": False, "files": []})


class TestRemoteBridgeProvider(unittest.IsolatedAsyncioTestCase):
    async def test_request_error_raises_offline(self) -> None:
        provider = RemoteBridgeProvider("homelab-2", "HOMELAB 2", "https://example.invalid/bridge", "tok")
        mock_client = MagicMock()
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client.request = AsyncMock(side_effect=httpx.ConnectError("connection refused"))

        with patch("services.workspace_providers.httpx.AsyncClient", return_value=mock_client):
            with self.assertRaises(MachineOfflineError) as ctx:
                await provider.list_projects()
            self.assertEqual(ctx.exception.machine_id, "homelab-2")

    async def test_502_and_504_raise_offline(self) -> None:
        provider = RemoteBridgeProvider("homelab-2", "HOMELAB 2", "https://example.invalid/bridge", "tok")
        for code in (502, 504):
            resp = MagicMock()
            resp.status_code = code
            resp.text = "Bad Gateway"
            mock_client = MagicMock()
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=False)
            mock_client.request = AsyncMock(return_value=resp)

            with patch("services.workspace_providers.httpx.AsyncClient", return_value=mock_client):
                with self.assertRaises(MachineOfflineError):
                    await provider.health()

    async def test_list_machines_status_caches_offline(self) -> None:
        _health_cache.clear()
        mock_client = MagicMock()
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client.request = AsyncMock(side_effect=httpx.ConnectError("offline"))

        with patch("services.workspace_providers.httpx.AsyncClient", return_value=mock_client):
            first = await list_machines_status()
            second = await list_machines_status()

        by_id = {m["machine_id"]: m for m in first}
        self.assertFalse(by_id["homelab-2"]["online"])
        self.assertTrue(by_id["zebi-sg-01"]["online"])
        self.assertTrue(by_id["uploads"]["online"])
        self.assertEqual(len(second), 3)
        # Health ping for homelab-2 should be cached (called once across two calls)
        self.assertEqual(mock_client.request.call_count, 1)

    async def test_get_git_diff_proxies_bridge(self) -> None:
        provider = RemoteBridgeProvider("homelab-2", "HOMELAB 2", "https://example.invalid/bridge", "tok")
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "is_git": True,
            "files": [{"path": "app.py", "status": "M", "additions": 1, "deletions": 1, "patch": "@@ -1 +1 @@\n-a\n+b\n"}],
        }
        mock_client = MagicMock()
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client.request = AsyncMock(return_value=resp)

        with patch("services.workspace_providers.httpx.AsyncClient", return_value=mock_client):
            result = await provider.get_git_diff("demo")

        self.assertTrue(result["is_git"])
        self.assertEqual(result["files"][0]["path"], "app.py")
        mock_client.request.assert_awaited_once()
        call_args = mock_client.request.call_args
        self.assertEqual(call_args.args[0], "GET")
        self.assertTrue(call_args.args[1].endswith("/git-diff"))
        self.assertEqual(call_args.kwargs["params"], {"project": "demo"})


class TestWorkspacesRouterGitDiff(unittest.TestCase):
    def test_git_diff_route_requires_auth_and_returns_provider_diff(self) -> None:
        os.environ.setdefault("DASHBOARD_API_KEY", "test-api-key")
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from routers.workspaces import router
        import security

        app = FastAPI()
        app.include_router(router)
        client = TestClient(app)

        unauth = client.get("/api/pixel/machines/zebi-sg-01/git-diff", params={"project": "alpha"})
        self.assertEqual(unauth.status_code, 401)

        fake_provider = MagicMock()
        fake_provider.get_git_diff = AsyncMock(return_value={"is_git": True, "files": []})
        with patch("routers.workspaces._get_provider", return_value=fake_provider):
            ok = client.get(
                "/api/pixel/machines/zebi-sg-01/git-diff",
                params={"project": "alpha"},
                headers={"Authorization": f"Bearer {security.DASHBOARD_API_KEY}"},
            )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json(), {"is_git": True, "files": []})


class TestWorkspacesRouterCommandStream(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        from routers import workspaces
        self.router = workspaces
        self._tmp = tempfile.TemporaryDirectory()
        os.makedirs(os.path.join(self._tmp.name, "alpha"))
        self.provider = LocalFsProvider("local", "local", [self._tmp.name])

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _post(self, provider, body: dict):
        os.environ.setdefault("DASHBOARD_API_KEY", "test-api-key")
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        import security

        app = FastAPI()
        app.include_router(self.router.router)
        with patch("routers.workspaces._get_provider", return_value=provider):
            client = TestClient(app)
            url = "/api/pixel/machines/local/exec/stream"
            self.assertEqual(client.post(url, json=body).status_code, 401)
            return client.post(url, json=body, headers={"Authorization": f"Bearer {security.DASHBOARD_API_KEY}"})

    @staticmethod
    def _events(response) -> list[dict]:
        return [json.loads(line) for line in response.text.splitlines() if line]

    def test_route_streams_one_event_per_line(self) -> None:
        response = self._post(self.provider, {"project": "alpha", "command": "echo hi"})
        self.assertEqual(self._events(response), [
            {"type": "start", "stoppable": True},
            {"type": "output", "stream": "stdout", "text": "hi\n"},
            {"type": "exit", "exit_code": 0},
        ])

    def test_route_refuses_before_streaming(self) -> None:
        self.assertEqual(self._post(self.provider, {"project": "alpha", "command": " "}).status_code, 400)

    def test_a_bridge_that_goes_away_is_reported_in_the_stream(self) -> None:
        remote = RemoteBridgeProvider("pc", "pc", "http://pc.invalid", "")
        with patch.object(remote, "exec_command", AsyncMock(side_effect=MachineOfflineError("pc", "gone"))):
            response = self._post(remote, {"project": "alpha", "command": "ls"})
        self.assertEqual(self._events(response), [
            {"type": "start", "stoppable": False}, {"type": "error", "detail": "gone"}])

    async def _leave_during(self, command: str) -> tuple[int, float]:
        """Runs a command through the whole app and closes the connection at its first output."""
        os.environ.setdefault("DASHBOARD_API_KEY", "test-api-key")
        import security
        from main import app

        left = asyncio.Event()
        body = [json.dumps({"project": "alpha", "command": command}).encode()]
        output: list[str] = []

        async def receive() -> dict[str, Any]:
            if body:
                return {"type": "http.request", "body": body.pop(), "more_body": False}
            await left.wait()
            return {"type": "http.disconnect"}

        async def send(message: MutableMapping[str, Any]) -> None:
            # Like uvicorn: what is sent after the page left is dropped without an error.
            for line in message.get("body", b"").splitlines():
                event = json.loads(line) if line else {}
                if event.get("type") == "output" and not left.is_set():
                    output.append(event["text"])
                    left.set()

        path = "/api/pixel/machines/local/exec/stream"
        scope = {
            "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"}, "http_version": "1.1",
            "method": "POST", "scheme": "http", "path": path, "raw_path": path.encode(), "root_path": "",
            "query_string": b"", "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 80),
            "headers": [(b"content-type", b"application/json"),
                        (b"authorization", f"Bearer {security.DASHBOARD_API_KEY}".encode())],
        }
        started = time.monotonic()
        with patch("routers.workspaces._get_provider", return_value=self.provider):
            await asyncio.wait_for(app(scope, receive, send), 10)
        return int(output[0].split()[0]), time.monotonic() - started

    async def test_leaving_the_page_stops_a_quiet_command(self) -> None:
        pid, seconds = await self._leave_during("echo $$; sleep 60")
        self.assertLess(seconds, 5)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    async def test_leaving_the_page_stops_a_command_that_keeps_printing(self) -> None:
        pid, seconds = await self._leave_during("echo $$; while :; do echo more; sleep 0.01; done")
        self.assertLess(seconds, 5)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)


if __name__ == "__main__":
    unittest.main()
