"""Orvyn workbench: project tree, file read, and atomic file save endpoints."""

from __future__ import annotations

import os
import stat

import pytest

from routers import pixel


@pytest.fixture()
def workspace(tmp_path, monkeypatch):
    root = tmp_path / "uploads"
    project = root / "conduit-dashboard"
    (project / "src" / "components").mkdir(parents=True)
    (project / "src" / "index.tsx").write_text("export const a = 1\n", encoding="utf-8")
    (project / "src" / "components" / "App.tsx").write_text("const App = () => null\n", encoding="utf-8")
    (project / "README.md").write_text("# Conduit\n", encoding="utf-8")
    (project / "logo.png").write_bytes(b"\x89PNG\r\n\x1a\n\x00\x00binary")
    (project / "latin1.txt").write_bytes("caf\xe9".encode("latin-1"))
    for excluded in ("node_modules/pkg", ".git/objects", "__pycache__", ".next/cache"):
        (project / excluded).mkdir(parents=True)
        (project / excluded / "junk.js").write_text("x", encoding="utf-8")
    (root / "other").mkdir()
    (root / "other" / "secret.txt").write_text("other project", encoding="utf-8")
    monkeypatch.setattr(pixel, "_WORKSPACE_UPLOADS_ROOT", root)
    return project


def _names(nodes):
    return [node["name"] for node in nodes]


def test_tree_lists_nested_files_and_skips_dependency_folders(test_client, workspace):
    response = test_client.get("/api/pixel/workspace/tree", params={"project": "conduit-dashboard"},
                               headers=test_client.auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["project"] == "conduit-dashboard"
    assert body["truncated"] is False
    # Folders first, then files, case-insensitively sorted.
    assert _names(body["children"]) == ["src", "latin1.txt", "logo.png", "README.md"]
    src = body["children"][0]
    assert src["type"] == "dir"
    assert _names(src["children"]) == ["components", "index.tsx"]
    index = src["children"][1]
    assert index["path"] == "src/index.tsx"
    assert index["ext"] == "tsx"
    assert index["size"] == len("export const a = 1\n")
    assert isinstance(index["version"], str)


def test_tree_requires_auth(test_client, workspace):
    response = test_client.get("/api/pixel/workspace/tree", params={"project": "conduit-dashboard"})
    assert response.status_code in (401, 403)


@pytest.mark.parametrize("project", ["..", "../etc", "a/b", "missing", " "])
def test_tree_rejects_unknown_or_unsafe_projects(test_client, workspace, project):
    response = test_client.get("/api/pixel/workspace/tree", params={"project": project},
                               headers=test_client.auth_headers)
    assert response.status_code in (400, 404)


def test_tree_does_not_follow_symlinks(test_client, workspace):
    (workspace / "escape").symlink_to(workspace.parent / "other")
    response = test_client.get("/api/pixel/workspace/tree", params={"project": "conduit-dashboard"},
                               headers=test_client.auth_headers)
    assert "escape" not in _names(response.json()["children"])


def test_read_text_file(test_client, workspace):
    response = test_client.get("/api/pixel/workspace/file",
                               params={"project": "conduit-dashboard", "path": "src/components/App.tsx"},
                               headers=test_client.auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["binary"] is False
    assert body["content"] == "const App = () => null\n"
    assert body["path"] == "src/components/App.tsx"


@pytest.mark.parametrize("name", ["logo.png", "latin1.txt"])
def test_read_flags_binary_and_non_utf8_files(test_client, workspace, name):
    response = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": name},
                               headers=test_client.auth_headers)
    assert response.status_code == 200
    assert response.json()["binary"] is True
    assert response.json()["content"] is None


def test_read_refuses_files_over_five_megabytes(test_client, workspace):
    (workspace / "big.log").write_bytes(b"a" * (5 * 1024 * 1024 + 1))
    response = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": "big.log"},
                               headers=test_client.auth_headers)
    assert response.status_code == 413


@pytest.mark.parametrize("path", ["../other/secret.txt", "/etc/passwd", "src/../../other/secret.txt", ""])
def test_read_refuses_traversal(test_client, workspace, path):
    response = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": path},
                               headers=test_client.auth_headers)
    assert response.status_code == 400


def test_read_refuses_symlink_escape(test_client, workspace):
    (workspace / "link.txt").symlink_to(workspace.parent / "other" / "secret.txt")
    response = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": "link.txt"},
                               headers=test_client.auth_headers)
    assert response.status_code == 400


def test_read_missing_file_is_404(test_client, workspace):
    response = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": "nope.ts"},
                               headers=test_client.auth_headers)
    assert response.status_code == 404


def test_write_saves_atomically_with_shared_mode(test_client, workspace):
    response = test_client.post("/api/pixel/workspace/file", headers=test_client.auth_headers,
                                json={"project": "conduit-dashboard", "path": "src/index.tsx",
                                      "content": "export const a = 2\n"})
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    target = workspace / "src" / "index.tsx"
    assert target.read_text(encoding="utf-8") == "export const a = 2\n"
    assert stat.S_IMODE(os.stat(target).st_mode) == 0o664
    assert not [p for p in target.parent.iterdir() if p.name.endswith(".tmp")]
    assert body["version"] == pixel._file_version(target.stat())


def test_write_creates_new_nested_file(test_client, workspace):
    response = test_client.post("/api/pixel/workspace/file", headers=test_client.auth_headers,
                                json={"project": "conduit-dashboard", "path": "src/lib/new.ts", "content": "ok"})
    assert response.status_code == 200
    assert (workspace / "src" / "lib" / "new.ts").read_text(encoding="utf-8") == "ok"


def test_write_detects_conflicting_disk_change(test_client, workspace):
    read = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": "README.md"},
                           headers=test_client.auth_headers).json()
    (workspace / "README.md").write_text("# Changed by Orvyn, longer\n", encoding="utf-8")
    response = test_client.post("/api/pixel/workspace/file", headers=test_client.auth_headers,
                                json={"project": "conduit-dashboard", "path": "README.md", "content": "mine",
                                      "base_version": read["version"]})
    assert response.status_code == 409
    assert (workspace / "README.md").read_text(encoding="utf-8") == "# Changed by Orvyn, longer\n"


def test_write_with_matching_version_succeeds(test_client, workspace):
    read = test_client.get("/api/pixel/workspace/file", params={"project": "conduit-dashboard", "path": "README.md"},
                           headers=test_client.auth_headers).json()
    response = test_client.post("/api/pixel/workspace/file", headers=test_client.auth_headers,
                                json={"project": "conduit-dashboard", "path": "README.md", "content": "mine",
                                      "base_version": read["version"]})
    assert response.status_code == 200


@pytest.mark.parametrize("path", ["../other/secret.txt", "src/../../escape.txt", "/tmp/x"])
def test_write_refuses_traversal(test_client, workspace, path):
    response = test_client.post("/api/pixel/workspace/file", headers=test_client.auth_headers,
                                json={"project": "conduit-dashboard", "path": path, "content": "x"})
    assert response.status_code == 400
    assert (workspace.parent / "other" / "secret.txt").read_text(encoding="utf-8") == "other project"


def test_write_refuses_folder_target(test_client, workspace):
    response = test_client.post("/api/pixel/workspace/file", headers=test_client.auth_headers,
                                json={"project": "conduit-dashboard", "path": "src", "content": "x"})
    assert response.status_code == 400


def test_write_requires_auth(test_client, workspace):
    response = test_client.post("/api/pixel/workspace/file",
                                json={"project": "conduit-dashboard", "path": "README.md", "content": "x"})
    assert response.status_code in (401, 403)
    assert (workspace / "README.md").read_text(encoding="utf-8") == "# Conduit\n"


def test_search_finds_lines_and_skips_dependency_folders(test_client, workspace):
    response = test_client.get("/api/pixel/workspace/search", params={"project": "conduit-dashboard", "q": "CONST"},
                               headers=test_client.auth_headers)
    assert response.status_code == 200
    body = response.json()
    paths = sorted(match["path"] for match in body["matches"])
    assert paths == ["src/components/App.tsx", "src/index.tsx"]
    app = next(match for match in body["matches"] if match["path"] == "src/components/App.tsx")
    assert app["line"] == 1
    assert app["column"] == 1
    assert body["truncated"] is False


def test_search_rejects_short_queries(test_client, workspace):
    response = test_client.get("/api/pixel/workspace/search", params={"project": "conduit-dashboard", "q": "x"},
                               headers=test_client.auth_headers)
    assert response.status_code == 400
