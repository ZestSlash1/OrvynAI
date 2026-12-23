"""Connects project tasks to this ODS install: its settings, folders and sandbox image."""

from __future__ import annotations

import hashlib
import platform
import subprocess
from pathlib import Path
from typing import Callable, Mapping

from . import sandbox
from .models import Models
from .projects import ProjectError, Root
from .service import ProjectTasks

BUILD_SECONDS = 1200
OPENCODE_RELEASES = "https://github.com/anomalyco/opencode/releases/download"


def create(install_dir: Path, data_dir: Path, settings: Mapping[str, str], home: Path) -> ProjectTasks:
    """The project tasks of this install. Raises ProjectError when they are not set up."""
    extension = install_dir / "extensions" / "services" / "project-tasks"
    if not (extension / "compose.yaml").is_file():
        raise ProjectError("Project tasks are not switched on. See extensions/services/project-tasks/README.md.")
    studio = f"http://127.0.0.1:{settings.get('UPSCAYL_PORT') or 3055}"
    models = Models(settings.get("EXTERNAL_LLM_MODEL", ""), settings.get("EXTERNAL_LLM_URL", ""), studio)
    limits = sandbox.Limits(
        memory=settings.get("PROJECT_TASK_MEMORY") or "4g", cpus=settings.get("PROJECT_TASK_CPUS") or "2",
        minutes=float(settings.get("PROJECT_TASK_MINUTES") or 60),
    )
    releases = install_dir / "installers" / "lib" / "opencode-release.tsv"
    return ProjectTasks(
        data_dir / "project-tasks", project_roots(settings, home), models,
        prepare=lambda note: build_image(extension / "runner", releases, note), limits=limits,
    )


def project_roots(settings: Mapping[str, str], home: Path) -> list[Root]:
    """The folders whose sub-folders are the owner's projects."""
    folder = Path(settings.get("PROJECT_TASK_FOLDER") or home)
    return [Root("server", folder), Root("uploads", home / ".openclaw" / "workspace-pixel" / "uploads")]


def opencode_release(releases: Path, machine: str) -> tuple[str, str]:
    """The address and SHA-256 of the reviewed OpenCode release for this kind of computer."""
    machine = {"arm64": "aarch64", "AMD64": "x86_64"}.get(machine, machine)
    for line in releases.read_text().splitlines()[1:]:
        version, system, arch, asset, digest = line.split("\t")
        if (system, arch) == ("Linux", machine):
            return f"{OPENCODE_RELEASES}/v{version}/{asset}", digest
    raise ProjectError(f"There is no reviewed OpenCode release for this kind of computer ({machine}).")


def build_image(folder: Path, releases: Path, note: Callable[[str], None]) -> None:
    """Build the sandbox image when it does not exist yet, or its recipe changed."""
    url, digest = opencode_release(releases, platform.machine())
    files = b"".join(path.read_bytes() for path in sorted(folder.iterdir()))
    recipe = hashlib.sha256(files + digest.encode()).hexdigest()
    found = subprocess.run(
        ["docker", "image", "inspect", "--format", '{{ index .Config.Labels "ods.recipe" }}', sandbox.IMAGE],
        capture_output=True, text=True, timeout=60,
    )
    if found.stdout.strip() == recipe:
        return
    note("Building the sandbox. This happens once and takes a few minutes")
    built = subprocess.run(
        ["docker", "build", "--quiet", "--tag", sandbox.IMAGE, "--label", f"ods.recipe={recipe}",
         "--build-arg", f"OPENCODE_URL={url}", "--build-arg", f"OPENCODE_SHA256={digest}", str(folder)],
        capture_output=True, text=True, timeout=BUILD_SECONDS,
    )
    if built.returncode:
        raise ProjectError(f"The sandbox could not be built: {built.stderr.strip()[-400:]}")
