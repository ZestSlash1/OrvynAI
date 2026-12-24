"""What Orvyn knows about one project task. Saved as task.json, and shown on the Projects page."""

from __future__ import annotations

import time
from dataclasses import asdict, dataclass, field
from typing import Any, Iterable

from .checks import Result
from .plans import Step

ACTIVE = frozenset({"queued", "preparing", "waiting", "working"})


@dataclass
class Task:
    id: str
    project: str
    projectName: str
    model: str
    modelName: str
    asked: list[str]
    state: str = "queued"  # then preparing, waiting, working; then planned, review, answered, failed or stopped; then added
    turn: str = "ask"  # what is done now, or was done last: ask, plan, or build (which carries out the plan)
    note: str = ""  # what it is waiting for, or doing
    error: str = ""
    summary: str = ""
    session: str = ""
    goal: str = ""  # what a plan is for
    plan: str = ""
    planSteps: list[dict[str, str]] = field(default_factory=list)
    checks: list[dict[str, str]] = field(default_factory=list)
    prepared: bool = False  # its packages are installed, and it is known which checks passed before
    leftOut: list[str] = field(default_factory=list)
    files: int = 0
    additions: int = 0
    deletions: int = 0
    createdAt: float = field(default_factory=time.time)
    updatedAt: float = field(default_factory=time.time)

    @property
    def steps(self) -> list[Step]:
        return [Step(**step) for step in self.planSteps]

    @property
    def results(self) -> list[Result]:
        return [Result(**check) for check in self.checks]


def saved_steps(steps: Iterable[Step]) -> list[dict[str, Any]]:
    return [step._asdict() for step in steps]


def saved_results(results: Iterable[Result]) -> list[dict[str, Any]]:
    return [asdict(result) for result in results]
