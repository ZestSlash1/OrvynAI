"""Finds projects, copies one for a task, and moves a task's changes back.

The copy lives in a folder that a model can write to, so nothing in it is ever
trusted: git runs here with the settings of a separate repository that the model
cannot reach, and never with those of a repository inside the copy.
"""

from __future__ import annotations

import fnmatch
import os
import re
import shutil
import stat
import subprocess
from pathlib import Path
from typing import Any, Iterable, NamedTuple

# A folder with one of these is a project, also without git.
PROJECT_FILES = (
    "package.json", "pyproject.toml", "requirements.txt", "setup.py", "Cargo.toml", "go.mod", "composer.json",
    "Gemfile", "pom.xml", "build.gradle", "build.gradle.kts", "Makefile", "CMakeLists.txt", "index.html",
)
# Installed packages and caches, which a task makes for itself. And .opencode:
# OpenCode would install packages into it, and hang (see sandbox.py).
REBUILT_FOLDERS = frozenset({
    ".git", ".opencode", "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache",
    ".next", ".turbo", ".parcel-cache", ".gradle", ".terraform",
})
SECRET_FILES = (
    ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.kdbx", "*.keystore", "id_rsa*", "id_dsa*", "id_ecdsa*",
    "id_ed25519*", ".netrc", ".npmrc", ".pypirc", "credentials.json", "service-account*.json",
)
SECRET_FOLDERS = frozenset({".ssh", ".aws", ".gnupg", ".kube"})
EXAMPLE_ENDINGS = (".example", ".sample", ".template", ".dist")

MAX_FILES = 20_000
MAX_BYTES = 500 * 1024 * 1024
MAX_SHOWN_PATCH = 200_000
MAX_SHOWN_FILE = 300_000
GIT_SECONDS = 120
CLONE_SECONDS = 150  # the dashboard waits for three minutes
PROJECT_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._ -]{0,79}")


class ProjectError(Exception):
    """Why something could not be done with a project, worded for its owner."""


class Root(NamedTuple):
    key: str
    folder: Path


class Change(NamedTuple):
    path: str
    status: str
    additions: int
    deletions: int
    patch: str


def list_projects(roots: Iterable[Root]) -> list[dict[str, Any]]:
    found = []
    for root in roots:
        if not root.folder.is_dir():
            continue
        for folder in sorted(root.folder.iterdir(), key=lambda path: path.name.lower()):
            if is_project(folder):
                found.append({
                    "id": f"{root.key}/{folder.name}", "name": folder.name, "place": root.key,
                    "isGit": (folder / ".git").exists(),
                })
    return found


def is_project(folder: Path) -> bool:
    if folder.name.startswith(".") or folder.is_symlink() or not folder.is_dir():
        return False
    return (folder / ".git").exists() or any((folder / name).is_file() for name in PROJECT_FILES)


def find_project(roots: Iterable[Root], project_id: str) -> Path:
    key, _, name = project_id.partition("/")
    for root in roots:
        folder = root.folder / name
        if root.key == key and name and "/" not in name and is_project(folder):
            return folder
    raise ProjectError("This project is not on this server any more.")


def create_project(root: Root, name: str, address: str = "") -> str:
    """Make a new project, empty or as a copy of a git repository. Returns its id."""
    if not PROJECT_NAME.fullmatch(name) or name.endswith((".", " ")):
        raise ProjectError("Use letters, numbers, spaces, dots and dashes for the name, and begin with a letter or number.")
    folder = root.folder / name
    if os.path.lexists(folder):
        raise ProjectError(f"There is already something called {name} in {root.folder}.")
    if address:
        _clone(address, folder)
    else:
        folder.mkdir()
        _git(["init", "--quiet", "--initial-branch=main", str(folder)], root.folder)
    return f"{root.key}/{name}"


def _clone(address: str, folder: Path) -> None:
    if not address.startswith("https://"):
        raise ProjectError("The address must begin with https://, for example https://github.com/name/project.")
    # With the owner's own git settings, so that their private repositories work too. Only https: other kinds of
    # addresses can run programs.
    command = ["git", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "clone", "--quiet", "--", address, str(folder)]
    try:
        done = subprocess.run(
            command, cwd=folder.parent, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"}, capture_output=True, timeout=CLONE_SECONDS,
        )
    except subprocess.TimeoutExpired as exc:
        shutil.rmtree(folder, ignore_errors=True)  # git had made this folder just now
        raise ProjectError("Getting this repository took too long.") from exc
    if done.returncode:
        problem = done.stderr.decode(errors="replace").strip()
        if any(words in problem for words in ("could not read Username", "Authentication failed", "not found")):
            raise ProjectError("There is no such repository, or it is private and this server is not signed in to it.")
        raise ProjectError(f"git could not get this repository: {problem[-300:]}")


def is_secret(path: str) -> bool:
    *folders, name = path.split("/")
    if SECRET_FOLDERS.intersection(folders):
        return True
    return not name.endswith(EXAMPLE_ENDINGS) and any(fnmatch.fnmatch(name, pattern) for pattern in SECRET_FILES)


def _run_git(arguments: list[str], folder: Path, **options: Any) -> subprocess.CompletedProcess[bytes]:
    """Run git without anybody's personal settings, hooks or helper programs."""
    environment = {
        "PATH": os.environ.get("PATH", os.defpath), "HOME": os.devnull, "LC_ALL": "C.UTF-8", "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CEILING_DIRECTORIES": str(folder.parent),  # never a repository further up
    }
    safe = ["core.hooksPath=/dev/null", "core.fsmonitor=false", "core.quotePath=false", f"safe.directory={folder}"]
    command = ["git", *(part for setting in safe for part in ("-c", setting)), *arguments]
    return subprocess.run(command, cwd=folder, env=environment, capture_output=True, timeout=GIT_SECONDS, **options)


def _git(arguments: list[str], folder: Path, **options: Any) -> bytes:
    done = _run_git(arguments, folder, **options)
    if done.returncode:
        raise ProjectError(f"git could not do this: {done.stderr.decode(errors='replace').strip()[-400:]}")
    return done.stdout


class Copy:
    """A task's copy of a project, and what the project looked like when it was made."""

    def __init__(self, folder: Path) -> None:
        self.work = folder / "work"
        self._base = folder / "base.git"

    def _own_git(self, *arguments: str, tree: Path | None = None, **options: Any) -> bytes:
        tree = tree or self.work
        return _git([f"--git-dir={self._base}", f"--work-tree={tree}", *arguments], tree, **options)

    def create(self, project: Path) -> list[str]:
        """Copy the project as it is now. Returns the secret files that were left out."""
        self.work.mkdir(parents=True)
        _git(["init", "--quiet", "--bare", "--initial-branch=start", str(self._base)], self._base.parent)
        (self._base / "info").mkdir(exist_ok=True)
        (self._base / "info" / "exclude").write_text("".join(f"{name}/\n" for name in sorted(REBUILT_FOLDERS)))
        listed = self._listed_files(project)
        wanted = [path for path in listed if not is_secret(path)]
        self._check_size(project, wanted)
        for path in wanted:
            target = self.work / path
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(project / path, target, follow_symlinks=False)
        self._own_git("add", "--all", "--force", ".")
        self._own_git(
            "-c", "user.name=Orvyn", "-c", "user.email=orvyn@localhost", "-c", "commit.gpgSign=false",
            "commit", "--quiet", "--allow-empty", "--no-verify", "--message=Start",
        )
        return sorted(set(listed) - set(wanted))

    def _listed_files(self, project: Path) -> list[str]:
        """The files that belong to the project: everything git does not ignore."""
        options = ["ls-files", "-z", "--others", "--exclude-standard"]
        if (project / ".git").exists():
            output = _git([*options, "--cached"], project)
        else:
            output = self._own_git(*options, tree=project)
        paths = {raw.decode("utf-8", "surrogateescape") for raw in output.split(b"\0") if raw}
        return sorted(
            path for path in paths
            if not REBUILT_FOLDERS.intersection(path.split("/")) and os.path.lexists(project / path)
            and ((project / path).is_symlink() or (project / path).is_file())
        )

    @staticmethod
    def _check_size(project: Path, paths: list[str]) -> None:
        total = sum((project / path).lstat().st_size for path in paths)
        if len(paths) > MAX_FILES or total > MAX_BYTES:
            raise ProjectError(
                f"This project is too large to copy: {len(paths):,} files, {total / 1e6:,.0f} MB. "
                "List its data and build folders in a .gitignore file, and they are left out."
            )

    def _stage(self) -> None:
        # Start from a clean index each time: a repository that the model made
        # inside the copy is then only ever listed, and its settings are not read.
        self._own_git("read-tree", "start")
        self._own_git("add", "--all", ".")

    def _diff(self, *options: str) -> bytes:
        return self._own_git(
            "diff", "--cached", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all",
            *options, "start",
        )

    def changes(self) -> list[Change]:
        self._stage()
        fields = self._diff("--name-status", "-z").decode("utf-8", "replace").split("\0")
        statuses = list(zip(fields[1::2], fields[0::2]))
        patches = re.split(r"^(?=diff --git )", self._diff().decode("utf-8", "replace"), flags=re.MULTILINE)[1:]
        return [_change(path, status, patch) for (path, status), patch in zip(statuses, patches)]

    def read(self, path: str) -> dict[str, Any]:
        """One text file as it is now, also while a model works on it.

        No link is followed on the way: a model could point one at any file of this server.
        """
        try:
            data = _read_inside(self.work, path, MAX_SHOWN_FILE + 1)
        except OSError as exc:
            raise LookupError("This file is not in the copy now.") from exc
        if b"\0" in data:
            raise ProjectError("This file is not text, so it cannot be shown here.")
        return {"path": path, "text": data[:MAX_SHOWN_FILE].decode("utf-8", "replace"), "cut": len(data) > MAX_SHOWN_FILE}

    def snapshot(self) -> str:
        """Remember how the files are now, for `restore`."""
        self._stage()
        return self._own_git("write-tree").decode().strip()

    def restore(self, snapshot: str) -> None:
        """Put the files back as they were. What git ignores stays, such as installed packages.

        A project's checks may write reports or a build. Those are not part of a task's work.
        """
        self._stage()
        for path in self._paths_since(snapshot, "A"):
            (self.work / os.fsdecode(path)).unlink()
        changed = self._paths_since(snapshot, "MDT")
        if changed:
            self._own_git("read-tree", snapshot)
            self._own_git("checkout-index", "--force", "-z", "--stdin", input=b"\0".join(changed) + b"\0")

    def _paths_since(self, snapshot: str, kinds: str) -> list[bytes]:
        listed = self._own_git("diff", "--cached", "--no-renames", "--name-only", "-z", "--ignore-submodules=all", f"--diff-filter={kinds}", snapshot)
        return [path for path in listed.split(b"\0") if path]

    def drop_packages(self) -> None:
        """Free the disk. The packages are installed again when the task goes on."""
        for name in REBUILT_FOLDERS - {".git"}:
            if (self.work / name).is_dir() and not (self.work / name).is_symlink():
                shutil.rmtree(self.work / name)

    def patch(self) -> bytes:
        """Every change, in the form that `add_to_project` takes."""
        self._stage()
        return self._diff("--binary", "--full-index")


def _read_inside(folder: Path, path: str, most: int) -> bytes:
    opened = _open_inside(folder, path)
    try:
        if not stat.S_ISREG(os.fstat(opened).st_mode):
            raise FileNotFoundError(path)
        with open(opened, "rb", closefd=False) as file:
            return file.read(most)
    finally:
        os.close(opened)


def _open_inside(folder: Path, path: str) -> int:
    """Open a file below a folder, one step at a time, refusing links and anything that leads out."""
    *folders, name = path.split("/")
    if any(part in ("", ".", "..") for part in (*folders, name)):
        raise FileNotFoundError(path)
    here = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in folders:
            inner = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=here)
            os.close(here)
            here = inner
        return os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=here)  # a pipe would wait for ever
    finally:
        os.close(here)


def _change(path: str, status: str, patch: str) -> Change:
    lines = patch.split("\n")
    first = next((index for index, line in enumerate(lines) if line.startswith("@@")), len(lines))
    body = lines[first:]
    return Change(
        path, status[:1],
        additions=sum(line.startswith("+") for line in body), deletions=sum(line.startswith("-") for line in body),
        patch=patch if len(patch) <= MAX_SHOWN_PATCH else "",
    )


def add_to_project(project: Path, patch: bytes) -> None:
    """Make a task's changes in the project itself: all of them, or none."""
    _apply(project, patch, [], "Your project changed in the same places since this task began, so nothing was added")


def remove_from_project(project: Path, patch: bytes) -> None:
    """Undo `add_to_project`: all of it, or nothing."""
    _apply(project, patch, ["--reverse"], "These files changed after the task was added, so nothing was undone")


def _apply(project: Path, patch: bytes, options: list[str], refusal: str) -> None:
    command = ["apply", "--binary", "--whitespace=nowarn", *options]
    check = _run_git([*command, "--check", "-"], project, input=patch)
    if check.returncode:
        files = _refused_files(check.stderr.decode("utf-8", "replace"))
        raise ProjectError(f"{refusal}: {', '.join(files)}.")
    _git([*command, "-"], project, input=patch)


def _refused_files(errors: str) -> list[str]:
    found = re.findall(r"^error: (?:patch failed: )?(.+?)(?::\d+$|: )", errors, flags=re.MULTILINE)
    return list(dict.fromkeys(found))[:8] or [errors.strip()[-200:]]
