"""Unit tests for workspace providers and router."""

from __future__ import annotations

import os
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


if __name__ == "__main__":
    unittest.main()
