"""The owner's notes about each project: what every task there should know, and how its work is checked."""

from __future__ import annotations

import json
from pathlib import Path

from .projects import ProjectError

MAX_NOTES = 8000  # they are part of every request, and a model at home reads slowly
MAX_CHECKS_TEXT = 2000


class ProjectNotes:
    def __init__(self, path: Path) -> None:
        self._path = path
        self._all: dict[str, dict[str, str]] = json.loads(path.read_text()) if path.exists() else {}

    def of(self, project_id: str) -> dict[str, str]:
        return {"notes": "", "checks": "", **self._all.get(project_id, {})}

    def write(self, project_id: str, notes: str, checks: str) -> dict[str, str]:
        if len(notes) > MAX_NOTES or len(checks) > MAX_CHECKS_TEXT:
            raise ProjectError(f"This is too long. Notes can have {MAX_NOTES:,} characters, and checks {MAX_CHECKS_TEXT:,}.")
        self._all[project_id] = {"notes": notes.strip(), "checks": checks.strip()}
        fresh = self._path.with_suffix(".new")
        fresh.write_text(json.dumps(self._all, indent=1))
        fresh.replace(self._path)
        return self.of(project_id)
