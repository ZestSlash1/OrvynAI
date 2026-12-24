"""Workspace providers for local filesystems and remote bridge machines."""

from __future__ import annotations

import asyncio
import codecs
import hashlib
import os
import signal
import time
from collections.abc import AsyncGenerator
from typing import Any, Sequence

import httpx

SKIP_DIRS = frozenset({
    ".git",
    "node_modules",
    ".venv",
    "__pycache__",
    ".next",
    "dist",
    "build",
})

SENSITIVE_TOP_LEVEL_DOTDIRS = frozenset({
    ".ssh",
    ".aws",
    ".gnupg",
    ".kube",
    ".cache",
    ".local",
    ".config",
})

_MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024
_MAX_GIT_DIFF_BYTES = 128 * 1024
_HEALTH_CACHE_TTL_SEC = 15.0
_health_cache: dict[str, tuple[float, dict[str, Any]]] = {}


class MachineOfflineError(Exception):
    """Raised when a remote machine bridge is unreachable or returns 502/504."""

    def __init__(self, machine_id: str, detail: str = "Machine is offline") -> None:
        self.machine_id = machine_id
        self.detail = detail
        super().__init__(detail)


class WorkspaceError(Exception):
    """Domain error with an HTTP status code and detail message."""

    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()




def _unquote_git_path(raw: str) -> str:
    text = raw.strip()
    if len(text) >= 2 and text.startswith('"') and text.endswith('"'):
        text = text[1:-1]
        text = (
            text.replace('\\\\', '\\')
            .replace('\\"', '"')
            .replace('\\t', '\t')
            .replace('\\n', '\n')
        )
    return text.replace("\\", "/")


def _parse_porcelain_status(output: str) -> list[tuple[str, str]]:
    entries: list[tuple[str, str]] = []
    for line in output.splitlines():
        if len(line) < 4:
            continue
        xy = line[:2]
        raw_path = line[3:]
        if " -> " in raw_path:
            raw_path = raw_path.split(" -> ", 1)[1]
        path = _unquote_git_path(raw_path)
        if not path:
            continue
        if xy == "??":
            status = "U"
        elif "D" in xy:
            status = "D"
        elif "A" in xy:
            status = "A"
        else:
            status = "M"
        entries.append((path, status))
    return entries


def _parse_unified_diff(diff_text: str) -> dict[str, tuple[int, int, str]]:
    parsed: dict[str, tuple[int, int, str]] = {}
    if not diff_text:
        return parsed

    sections: list[list[str]] = []
    current: list[str] = []
    for line in diff_text.splitlines(keepends=True):
        if line.startswith("diff --git "):
            if current:
                sections.append(current)
            current = [line]
        elif current:
            current.append(line)
    if current:
        sections.append(current)

    for sec in sections:
        header = sec[0].rstrip("\r\n")
        plus_path = ""
        minus_path = ""
        additions = 0
        deletions = 0
        in_hunk = False

        for line in sec[1:]:
            stripped = line.rstrip("\r\n")
            if stripped.startswith("@@ "):
                in_hunk = True
                continue
            if not in_hunk:
                if stripped.startswith("+++ "):
                    cand = stripped[4:].strip()
                    if cand != "/dev/null":
                        plus_path = _unquote_git_path(cand[2:] if cand.startswith("b/") else cand)
                elif stripped.startswith("--- "):
                    cand = stripped[4:].strip()
                    if cand != "/dev/null":
                        minus_path = _unquote_git_path(cand[2:] if cand.startswith("a/") else cand)
            else:
                if line.startswith("+") and not line.startswith("+++"):
                    additions += 1
                elif line.startswith("-") and not line.startswith("---"):
                    deletions += 1

        rel_path = plus_path or minus_path
        if not rel_path and " b/" in header:
            rel_path = _unquote_git_path(header.split(" b/", 1)[1])
        if rel_path:
            parsed[rel_path] = (additions, deletions, "".join(sec))

    return parsed


def _cap_git_patches(files: list[dict[str, Any]], max_bytes: int = _MAX_GIT_DIFF_BYTES) -> list[dict[str, Any]]:
    remaining = max_bytes
    for item in files:
        patch = item.get("patch") or ""
        encoded = patch.encode("utf-8")
        if len(encoded) <= remaining:
            remaining -= len(encoded)
        elif remaining > 0:
            truncated = encoded[:remaining].decode("utf-8", errors="ignore")
            last_nl = truncated.rfind("\n")
            if last_nl > 0:
                truncated = truncated[: last_nl + 1]
            item["patch"] = truncated
            remaining = 0
        else:
            item["patch"] = ""
    return files


_STOP_GRACE_SECONDS = 3.0


def _signal_group(proc: asyncio.subprocess.Process, sig: int) -> bool:
    """Signal a command's process group. False when nothing is left in it."""
    try:
        os.killpg(proc.pid, sig)
    except ProcessLookupError:
        return False
    return True


async def _stop_process_group(proc: asyncio.subprocess.Process) -> None:
    """End a command and its children: ask first, then insist."""
    if not _signal_group(proc, signal.SIGTERM):
        return
    deadline = asyncio.get_running_loop().time() + _STOP_GRACE_SECONDS
    while asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.05)
        if not _signal_group(proc, 0):
            return
    _signal_group(proc, signal.SIGKILL)
    await proc.wait()


class LocalFsProvider:
    """Workspace provider backed by one or more local filesystem root directories."""

    kind = "local"

    def __init__(
        self,
        machine_id: str,
        label: str,
        roots: str | Sequence[str],
        allow_create: bool = True,
    ) -> None:
        self.machine_id = machine_id
        self.label = label
        if isinstance(roots, str):
            raw_roots = [r.strip() for r in roots.split(",") if r.strip()]
        else:
            raw_roots = [str(r).strip() for r in roots if str(r).strip()]
        self.roots = [os.path.realpath(r) for r in raw_roots]
        self.allow_create = allow_create

    def _is_within(self, root: str, target: str) -> bool:
        try:
            return os.path.commonpath([root, target]) == root
        except ValueError:
            return False

    def _resolve_project(self, project: str) -> str:
        if not project or project in (".", ".."):
            raise WorkspaceError(403, "Invalid project name.")
        if os.path.isabs(project):
            real_proj = os.path.realpath(project)
            for root in self.roots:
                if self._is_within(root, real_proj) and real_proj != root:
                    rel = os.path.relpath(real_proj, root)
                    top = rel.split(os.sep)[0]
                    if top in SENSITIVE_TOP_LEVEL_DOTDIRS or top in SKIP_DIRS:
                        raise WorkspaceError(403, "Access to restricted directory denied.")
                    if os.path.isdir(real_proj):
                        return real_proj
            raise WorkspaceError(403, "Project path outside allowed roots.")

        if "/" in project or "\\" in project:
            for root in self.roots:
                candidate = os.path.realpath(os.path.join(root, project))
                if not self._is_within(root, candidate):
                    raise WorkspaceError(403, "Path traversal denied.")
            raise WorkspaceError(400, "Project must be a directory name.")

        if project in SENSITIVE_TOP_LEVEL_DOTDIRS or project in SKIP_DIRS:
            raise WorkspaceError(403, "Access to restricted directory denied.")

        for root in self.roots:
            candidate = os.path.realpath(os.path.join(root, project))
            if not self._is_within(root, candidate):
                raise WorkspaceError(403, "Path traversal denied.")
            if os.path.isdir(candidate):
                return candidate

        raise WorkspaceError(404, f"Project '{project}' not found.")

    def _resolve_path(self, project_dir: str, rel_path: str) -> str:
        if not rel_path:
            raise WorkspaceError(400, "File path is required.")
        if os.path.isabs(rel_path):
            real_target = os.path.realpath(rel_path)
        else:
            real_target = os.path.realpath(os.path.join(project_dir, rel_path))
        if not self._is_within(project_dir, real_target) or real_target == project_dir:
            raise WorkspaceError(403, "Path traversal denied.")
        return real_target

    async def health(self) -> dict[str, Any]:
        return {
            "machine_id": self.machine_id,
            "label": self.label,
            "kind": self.kind,
            "online": True,
        }

    async def list_projects(self) -> list[dict[str, Any]]:
        projects: list[dict[str, Any]] = []
        seen: set[str] = set()
        for root in self.roots:
            if not os.path.isdir(root):
                continue
            try:
                entries = sorted(os.scandir(root), key=lambda e: e.name.lower())
            except OSError:
                continue
            for entry in entries:
                # Hidden folders are settings and caches of tools, not projects.
                if entry.name in SKIP_DIRS or entry.name.startswith("."):
                    continue
                if not entry.is_dir(follow_symlinks=False):
                    continue
                real_path = os.path.realpath(entry.path)
                if not self._is_within(root, real_path) or real_path in seen:
                    continue
                seen.add(real_path)
                projects.append({
                    "name": entry.name,
                    "path": real_path,
                    "root": root,
                    "is_git": os.path.isdir(os.path.join(real_path, ".git")),
                })
        return projects

    async def create_project(self, name: str, git_url: str | None = None) -> dict[str, Any]:
        if not self.allow_create:
            raise WorkspaceError(403, "Project creation is disabled on this machine.")
        if not name or name in (".", "..") or "/" in name or "\\" in name:
            raise WorkspaceError(400, "Invalid project name.")
        if name in SKIP_DIRS or name in SENSITIVE_TOP_LEVEL_DOTDIRS:
            raise WorkspaceError(403, "Restricted project name.")
        if not self.roots:
            raise WorkspaceError(500, "No workspace roots configured.")

        root = self.roots[0]
        os.makedirs(root, exist_ok=True)
        target = os.path.realpath(os.path.join(root, name))
        if not self._is_within(root, target) or target == root:
            raise WorkspaceError(403, "Path traversal denied.")
        if os.path.exists(target):
            raise WorkspaceError(409, f"Project '{name}' already exists.")

        if git_url:
            proc = await asyncio.create_subprocess_exec(
                "git", "clone", "--", git_url, target,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            _, stderr = await proc.communicate()
            if proc.returncode != 0:
                msg = stderr.decode("utf-8", errors="replace").strip() or "git clone failed"
                raise WorkspaceError(400, msg)
        else:
            os.makedirs(target, exist_ok=False)

        return {
            "name": name,
            "path": target,
            "root": root,
            "is_git": os.path.isdir(os.path.join(target, ".git")),
        }

    async def get_tree(self, project: str, max_depth: int = 4) -> dict[str, Any]:
        project_dir = self._resolve_project(project)
        entries: list[dict[str, Any]] = []

        def _walk(current: str, depth: int) -> None:
            if depth > max_depth:
                return
            try:
                items = sorted(
                    os.scandir(current),
                    key=lambda e: (not e.is_dir(follow_symlinks=False), e.name.lower()),
                )
            except OSError:
                return
            for item in items:
                if item.name in SKIP_DIRS:
                    continue
                real_item = os.path.realpath(item.path)
                if not self._is_within(project_dir, real_item):
                    continue
                rel = os.path.relpath(real_item, project_dir).replace(os.sep, "/")
                is_dir = item.is_dir(follow_symlinks=False)
                entry: dict[str, Any] = {
                    "name": item.name,
                    "path": rel,
                    "type": "dir" if is_dir else "file",
                    "depth": depth,
                }
                if not is_dir:
                    try:
                        entry["size"] = item.stat(follow_symlinks=False).st_size
                    except OSError:
                        entry["size"] = 0
                entries.append(entry)
                if is_dir and depth < max_depth:
                    _walk(real_item, depth + 1)

        _walk(project_dir, 1)
        return {"project": project, "entries": entries}

    async def read_file(self, project: str, path: str) -> dict[str, Any]:
        project_dir = self._resolve_project(project)
        file_path = self._resolve_path(project_dir, path)
        if not os.path.isfile(file_path):
            raise WorkspaceError(404, f"File not found: {path}")
        with open(file_path, "rb") as f:
            raw = f.read()
        try:
            content = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise WorkspaceError(415, "Binary file cannot be read as UTF-8 text.") from exc
        return {
            "path": path,
            "content": content,
            "version": _sha256_hex(raw),
            "size": len(raw),
        }

    async def write_file(
        self,
        project: str,
        path: str,
        content: str,
        base_version: str | None = None,
    ) -> dict[str, Any]:
        project_dir = self._resolve_project(project)
        file_path = self._resolve_path(project_dir, path)

        if base_version is not None:
            if os.path.isfile(file_path):
                with open(file_path, "rb") as f:
                    current_version = _sha256_hex(f.read())
                if current_version != base_version:
                    raise WorkspaceError(409, "File modified since last read (version conflict).")
            elif base_version != "":
                raise WorkspaceError(409, "File does not exist (version conflict).")

        parent = os.path.dirname(file_path)
        os.makedirs(parent, exist_ok=True)
        if not self._is_within(project_dir, os.path.realpath(parent)):
            raise WorkspaceError(403, "Path traversal denied.")

        data = content.encode("utf-8")
        with open(file_path, "wb") as f:
            f.write(data)

        return {
            "path": path,
            "version": _sha256_hex(data),
            "size": len(data),
        }

    async def search(self, project: str, q: str, max_results: int = 50) -> dict[str, Any]:
        if not q:
            raise WorkspaceError(400, "Search query 'q' is required.")
        project_dir = self._resolve_project(project)
        q_lower = q.lower()
        matches: list[dict[str, Any]] = []
        truncated = False

        for dirpath, dirnames, filenames in os.walk(project_dir):
            dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
            for fname in sorted(filenames):
                full = os.path.realpath(os.path.join(dirpath, fname))
                if not self._is_within(project_dir, full):
                    continue
                try:
                    if os.path.getsize(full) > _MAX_SEARCH_FILE_BYTES:
                        continue
                    with open(full, "rb") as f:
                        raw = f.read()
                    if b"\x00" in raw[:1024]:
                        continue
                    text = raw.decode("utf-8", errors="replace")
                except OSError:
                    continue
                rel = os.path.relpath(full, project_dir).replace(os.sep, "/")
                for idx, line in enumerate(text.splitlines(), start=1):
                    if q_lower in line.lower():
                        matches.append({
                            "path": rel,
                            "line": idx,
                            "text": line[:300],
                        })
                        if len(matches) >= max_results:
                            truncated = True
                            return {
                                "project": project,
                                "query": q,
                                "matches": matches,
                                "truncated": truncated,
                            }

        return {
            "project": project,
            "query": q,
            "matches": matches,
            "truncated": truncated,
        }

    async def exec_command(
        self,
        project: str,
        command: str,
        timeout_sec: int = 60,
    ) -> dict[str, Any]:
        if not command or not command.strip():
            raise WorkspaceError(400, "Command is required.")
        project_dir = self._resolve_project(project)
        proc = await asyncio.create_subprocess_shell(
            command,
            cwd=project_dir,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
        except asyncio.TimeoutError as exc:
            proc.kill()
            await proc.wait()
            raise WorkspaceError(408, f"Command timed out after {timeout_sec}s.") from exc

        return {
            "exit_code": proc.returncode,
            "stdout": stdout.decode("utf-8", errors="replace"),
            "stderr": stderr.decode("utf-8", errors="replace"),
        }

    async def stream_command(self, project: str, command: str) -> AsyncGenerator[dict[str, Any], None]:
        """Run a command and yield its output as it appears, then its exit code.

        Closing this iterator early stops the command and everything it started.
        """
        if not command or not command.strip():
            raise WorkspaceError(400, "Command is required.")
        proc = await asyncio.create_subprocess_shell(
            command,
            cwd=self._resolve_project(project),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            # Its own process group, so Stop also reaches what it started.
            start_new_session=True,
        )
        # Bounded: a command that prints faster than the page reads has to wait.
        output: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(maxsize=64)

        async def pump(name: str, pipe: asyncio.StreamReader) -> None:
            decode = codecs.getincrementaldecoder("utf-8")(errors="replace").decode
            while chunk := await pipe.read(16384):
                if text := decode(chunk):
                    await output.put({"type": "output", "stream": name, "text": text})
            if text := decode(b"", True):
                await output.put({"type": "output", "stream": name, "text": text})

        async def finish() -> None:
            await asyncio.gather(pump("stdout", proc.stdout), pump("stderr", proc.stderr))
            await output.put(None)

        pumps = asyncio.create_task(finish())
        finished = False
        try:
            yield {"type": "start", "stoppable": True}
            while (event := await output.get()) is not None:
                yield event
            exit_code = await proc.wait()
            finished = True
            yield {"type": "exit", "exit_code": exit_code}
        finally:
            pumps.cancel()
            # A server the owner left running in the background outlives its command.
            if not finished:
                await _stop_process_group(proc)

    async def get_git_diff(self, project: str) -> dict[str, Any]:
        project_dir = self._resolve_project(project)
        if self.machine_id == "uploads" or not os.path.exists(os.path.join(project_dir, ".git")):
            return {"is_git": False, "files": []}

        async def _run_git(*args: str, timeout: float = 20.0) -> tuple[int, str, str]:
            proc = await asyncio.create_subprocess_exec(
                "git",
                *args,
                cwd=project_dir,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
            except asyncio.TimeoutError as exc:
                proc.kill()
                await proc.wait()
                raise WorkspaceError(408, f"git {args[0]} timed out") from exc
            return (
                proc.returncode,
                stdout.decode("utf-8", errors="replace"),
                stderr.decode("utf-8", errors="replace"),
            )

        rc, out, _ = await _run_git("rev-parse", "--is-inside-work-tree", timeout=10.0)
        if rc != 0 or out.strip().lower() != "true":
            return {"is_git": False, "files": []}

        status_rc, status_out, status_err = await _run_git("status", "--porcelain", "-uall")
        if status_rc != 0:
            raise WorkspaceError(500, f"git status failed: {status_err.strip()}")

        head_rc, _, _ = await _run_git("rev-parse", "--verify", "HEAD", timeout=10.0)
        if head_rc == 0:
            diff_rc, diff_out, _ = await _run_git("diff", "HEAD", "--unified=3", "--no-color", timeout=30.0)
            diff_text = diff_out if diff_rc == 0 else ""
        else:
            _, cached_out, _ = await _run_git("diff", "--cached", "--unified=3", "--no-color", timeout=30.0)
            _, work_out, _ = await _run_git("diff", "--unified=3", "--no-color", timeout=30.0)
            diff_text = (cached_out or "") + (work_out or "")

        diff_map = _parse_unified_diff(diff_text)
        status_entries = _parse_porcelain_status(status_out)

        files: list[dict[str, Any]] = []
        seen_paths: set[str] = set()
        for path, status in status_entries:
            if path in seen_paths:
                continue
            seen_paths.add(path)
            if status == "U":
                try:
                    target = self._resolve_path(project_dir, path)
                except WorkspaceError:
                    additions, deletions, patch = 0, 0, ""
                else:
                    if os.path.isfile(target):
                        with open(target, "rb") as f:
                            raw = f.read(_MAX_GIT_DIFF_BYTES)
                        if b"\x00" in raw[:1024]:
                            additions, deletions, patch = 0, 0, f"Binary file {path} added\n"
                        else:
                            lines = raw.decode("utf-8", errors="replace").splitlines()
                            additions = len(lines)
                            deletions = 0
                            body = "\n".join(f"+{ln}" for ln in lines)
                            header = f"--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{max(1, additions)} @@\n"
                            patch = header + (body + "\n" if body else "")
                    else:
                        additions, deletions, patch = 0, 0, ""
            else:
                additions, deletions, patch = diff_map.get(path, (0, 0, ""))
            files.append({
                "path": path,
                "status": status,
                "additions": additions,
                "deletions": deletions,
                "patch": patch,
            })

        for path, (additions, deletions, patch) in diff_map.items():
            if path not in seen_paths:
                seen_paths.add(path)
                files.append({
                    "path": path,
                    "status": "M",
                    "additions": additions,
                    "deletions": deletions,
                    "patch": patch,
                })

        _cap_git_patches(files, _MAX_GIT_DIFF_BYTES)
        return {"is_git": True, "files": files}


class RemoteBridgeProvider:
    """Workspace provider forwarding operations to a remote bridge HTTP service."""

    kind = "remote"

    def __init__(self, machine_id: str, label: str, base_url: str, token: str) -> None:
        self.machine_id = machine_id
        self.label = label
        self.base_url = base_url.rstrip("/")
        self.token = token

    def _headers(self) -> dict[str, str]:
        if self.token:
            return {"Authorization": f"Bearer {self.token}"}
        return {}

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        timeout: float = 15.0,
    ) -> Any:
        url = f"{self.base_url}{path}"
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.request(
                    method,
                    url,
                    params=params,
                    json=json_body,
                    headers=self._headers(),
                )
        except httpx.RequestError as exc:
            raise MachineOfflineError(self.machine_id, f"Bridge unreachable: {exc}") from exc

        if resp.status_code in (502, 504):
            raise MachineOfflineError(self.machine_id, f"Bridge returned {resp.status_code}")

        if resp.status_code >= 400:
            detail = resp.text
            try:
                payload = resp.json()
                if isinstance(payload, dict) and "detail" in payload:
                    detail = str(payload["detail"])
            except Exception:
                pass
            raise WorkspaceError(resp.status_code, detail)

        return resp.json()

    async def health(self) -> dict[str, Any]:
        data = await self._request("GET", "/health", timeout=15.0)
        return {
            "machine_id": self.machine_id,
            "label": self.label,
            "kind": self.kind,
            "online": True,
            **(data if isinstance(data, dict) else {}),
        }

    async def list_projects(self) -> list[dict[str, Any]]:
        data = await self._request("GET", "/projects")
        if isinstance(data, dict) and "projects" in data:
            return list(data["projects"])
        return list(data) if isinstance(data, list) else []

    async def create_project(self, name: str, git_url: str | None = None) -> dict[str, Any]:
        body: dict[str, Any] = {"name": name}
        if git_url is not None:
            body["git_url"] = git_url
        return await self._request("POST", "/projects", json_body=body)

    async def get_tree(self, project: str, max_depth: int = 4) -> dict[str, Any]:
        return await self._request("GET", "/tree", params={"project": project, "max_depth": max_depth})

    async def read_file(self, project: str, path: str) -> dict[str, Any]:
        return await self._request("GET", "/file", params={"project": project, "path": path})

    async def write_file(
        self,
        project: str,
        path: str,
        content: str,
        base_version: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"project": project, "path": path, "content": content}
        if base_version is not None:
            body["base_version"] = base_version
        return await self._request("PUT", "/file", json_body=body)

    async def search(self, project: str, q: str, max_results: int = 50) -> dict[str, Any]:
        return await self._request(
            "GET",
            "/search",
            params={"project": project, "q": q, "max_results": max_results},
        )

    async def exec_command(
        self,
        project: str,
        command: str,
        timeout_sec: int = 60,
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/exec",
            json_body={"project": project, "command": command, "timeout_sec": timeout_sec},
            timeout=125.0,
        )

    async def stream_command(self, project: str, command: str) -> AsyncGenerator[dict[str, Any], None]:
        """The bridge answers only when a command is done, so its output comes at once."""
        yield {"type": "start", "stoppable": False}
        result = await self.exec_command(project, command, timeout_sec=120)
        for name in ("stdout", "stderr"):
            if result.get(name):
                yield {"type": "output", "stream": name, "text": result[name]}
        yield {"type": "exit", "exit_code": result.get("exit_code", 0)}

    async def get_git_diff(self, project: str) -> dict[str, Any]:
        return await self._request("GET", "/git-diff", params={"project": project})


def get_providers() -> dict[str, LocalFsProvider | RemoteBridgeProvider]:
    """Build the configured workspace provider map."""
    homelab_url = os.environ.get("ORVYN_HOMELAB_BRIDGE_URL", "https://strata.mettel.in/bridge")
    homelab_token = os.environ.get("ORVYN_BRIDGE_TOKEN", "")
    vps_roots = os.environ.get("ORVYN_VPS_WORKSPACE_ROOTS", "/home/ubuntu")
    uploads_dir = os.environ.get("ODS_PIXEL_UPLOADS_DIR", "/workspace-pixel-uploads")

    return {
        "homelab-2": RemoteBridgeProvider("homelab-2", "HOMELAB 2", homelab_url, homelab_token),
        "zebi-sg-01": LocalFsProvider("zebi-sg-01", "zebi-sg-01", vps_roots),
        "uploads": LocalFsProvider("uploads", "Orvyn Uploads", uploads_dir),
    }


def get_provider(machine_id: str) -> LocalFsProvider | RemoteBridgeProvider | None:
    """Return the configured workspace provider for machine_id, or None if unknown."""
    return get_providers().get(machine_id)


async def list_machines_status() -> list[dict[str, Any]]:
    """Return status for all configured machines, using a 15s TTL cache for health pings."""
    providers = get_providers()
    now = time.monotonic()

    async def _check(provider: LocalFsProvider | RemoteBridgeProvider) -> dict[str, Any]:
        cached = _health_cache.get(provider.machine_id)
        if cached and (now - cached[0]) < _HEALTH_CACHE_TTL_SEC:
            return cached[1]
        try:
            status = await provider.health()
        except MachineOfflineError as exc:
            status = {
                "machine_id": provider.machine_id,
                "label": provider.label,
                "kind": provider.kind,
                "online": False,
                "error": exc.detail,
            }
        except WorkspaceError as exc:
            status = {
                "machine_id": provider.machine_id,
                "label": provider.label,
                "kind": provider.kind,
                "online": False,
                "error": exc.detail,
            }
        _health_cache[provider.machine_id] = (now, status)
        return status

    return await asyncio.gather(*(_check(p) for p in providers.values()))
