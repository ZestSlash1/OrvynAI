"""Finds out how a project is checked: its own tests, linter and build.

Orvyn runs these itself, before and after a model works on a copy, so that
"it works" is something that was seen and not something that a model said.
Nothing here runs anything; see `sandbox.run_command`.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, NamedTuple

MAX_CHECKS = 8
PACKAGES = "Packages"  # the first check: without its packages, nothing of a project runs

# The scripts of a package.json that check something, in the order that finds problems soonest.
NODE_SCRIPTS = (
    ("Types", ("typecheck", "type-check", "check-types", "tsc")),
    ("Linter", ("lint",)),
    ("Tests", ("test",)),
    ("Build", ("build",)),
)
NO_TESTS = "no test specified"  # what `npm init` writes when there are none
# A project says with one of these files how its packages are installed.
NODE_INSTALLS = (
    ("pnpm-lock.yaml", "pnpm", "pnpm install --frozen-lockfile"),
    ("yarn.lock", "yarn", "yarn install --frozen-lockfile"),
    ("package-lock.json", "npm", "npm ci --no-audit --no-fund"),
    ("npm-shrinkwrap.json", "npm", "npm ci --no-audit --no-fund"),
)
PYTHON_FILES = ("pyproject.toml", "requirements.txt", "setup.py")
PYTEST_FILES = ("pytest.ini", "conftest.py", "tests", "test")


class Check(NamedTuple):
    name: str
    command: str


class HowToCheck(NamedTuple):
    install: str  # gets the project's packages, or "" when it has none
    checks: list[Check]

    def in_order(self) -> list[Check]:
        return [*([Check(PACKAGES, self.install)] if self.install else []), *self.checks]


@dataclass
class Result:
    """One check, as it went before the task and as it goes now."""

    name: str
    command: str
    before: str = ""  # passed, failed, or "" when it was not run
    now: str = ""
    output: str = ""  # of the last time

    @property
    def is_broken(self) -> bool:
        """Whether the task broke this. What failed before is not the task's fault."""
        return self.now == "failed" and self.before != "failed"


def how_to_check(folder: Path, own_commands: str = "") -> HowToCheck:
    """How this project is checked. The owner's own commands go before what is found in the project."""
    parts = [found for found in (_node(folder), _python(folder)) if found]
    install = " && ".join(part.install for part in parts if part.install)
    checks = own_checks(own_commands) or [check for part in parts for check in part.checks]
    if not checks and _makefile_has_tests(folder):
        checks = [Check("Tests", "make test")]
    return HowToCheck(install, checks[:MAX_CHECKS])


def own_checks(commands: str) -> list[Check]:
    """The owner's commands, one on each line."""
    lines = [line.strip() for line in commands.splitlines()]
    return [Check(line[:60], line) for line in lines if line and not line.startswith("#")]


def changes_packages(paths: Iterable[str]) -> bool:
    """Whether changing these files changes which packages a project needs."""
    lists = {*PYTHON_FILES, "uv.lock", "package.json", *(lockfile for lockfile, _, _ in NODE_INSTALLS)}
    return any(path.rpartition("/")[2] in lists for path in paths)


def merge(earlier: Iterable[Result], checks: Iterable[Check]) -> list[Result]:
    """The checks to run now, with how each one went before the task."""
    before = {result.command: result.before for result in earlier}
    return [Result(check.name, check.command, before.get(check.command, "")) for check in checks]


def _node(folder: Path) -> HowToCheck | None:
    package = _read_package(folder / "package.json")
    if package is None:
        return None
    scripts = package.get("scripts") if isinstance(package.get("scripts"), dict) else {}
    manager, install = "npm", "npm install --no-package-lock --no-audit --no-fund"
    for lockfile, name, command in NODE_INSTALLS:
        if (folder / lockfile).is_file():
            manager, install = name, command
            break
    has_packages = any(package.get(kind) for kind in ("dependencies", "devDependencies", "workspaces"))
    checks = []
    for name, candidates in NODE_SCRIPTS:
        script = next((candidate for candidate in candidates if _is_check(scripts.get(candidate))), None)
        if script:
            checks.append(Check(name, f"{manager} run {script}"))
    return HowToCheck(install if has_packages else "", checks)


def _read_package(path: Path) -> dict[str, Any] | None:
    # The copy belongs to a model, so its files may be anything, also broken.
    try:
        found = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return found if isinstance(found, dict) else None


def _is_check(script: Any) -> bool:
    return isinstance(script, str) and bool(script.strip()) and NO_TESTS not in script


def _python(folder: Path) -> HowToCheck | None:
    if not any((folder / name).is_file() for name in PYTHON_FILES):
        return None
    has_tests = any((folder / name).exists() for name in PYTEST_FILES) or any(folder.glob("test_*.py"))
    if (folder / "uv.lock").is_file():
        return HowToCheck("uv sync", [Check("Tests", "uv run --with pytest pytest -q")] if has_tests else [])
    wanted = ["-r requirements.txt"] if (folder / "requirements.txt").is_file() else []
    if (folder / "setup.py").is_file() or _is_package(folder / "pyproject.toml"):
        wanted.append("-e .")
    install = f"uv venv --quiet --allow-existing .venv && uv pip install --quiet {' '.join([*wanted, 'pytest'])}"
    return HowToCheck(install, [Check("Tests", ".venv/bin/python -m pytest -q")] if has_tests else [])


def _is_package(pyproject: Path) -> bool:
    """Whether a pyproject.toml describes something to install, and not only settings for tools."""
    try:
        return re.search(r"^\[(project|build-system)\]", pyproject.read_text(encoding="utf-8"), re.MULTILINE) is not None
    except (OSError, ValueError):
        return False


def _makefile_has_tests(folder: Path) -> bool:
    try:
        return re.search(r"^test\s*:", (folder / "Makefile").read_text(encoding="utf-8"), re.MULTILINE) is not None
    except (OSError, ValueError):
        return False
