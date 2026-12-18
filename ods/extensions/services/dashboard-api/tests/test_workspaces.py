"""Unit tests for workspace providers and router."""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

import httpx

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


if __name__ == "__main__":
    unittest.main()
