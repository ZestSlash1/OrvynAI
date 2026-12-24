"""Does the work of one turn: asks the model, runs the project's checks, and sends back what broke.

  ask    do or answer one thing, in the conversation so far
  plan   read the project and write a plan, without changing anything
  build  carry out the plan, each step in a new conversation, and look at the whole at the end
"""

from __future__ import annotations

import threading
import time
from dataclasses import replace
from pathlib import Path
from typing import Any, Callable

from . import plans, sandbox
from .checks import PACKAGES, Result, changes_packages, how_to_check, merge
from .projects import Copy, ProjectError
from .task import Task, saved_results, saved_steps

MAX_REPAIRS = 2


class ModelFailed(ProjectError):
    """The model did not finish its answer."""


class Turn:
    def __init__(
        self, task: Task, folder: Path, limits: sandbox.Limits, about: dict[str, str], stopped: threading.Event,
        update: Callable[..., None], report: Callable[[dict[str, Any]], None], resumed: bool = False,
    ) -> None:
        self._resumed = resumed  # another model began this turn and could not finish it
        self._task, self._folder, self._limits, self._about, self._stopped = task, folder, limits, about, stopped
        self._update, self._report = update, report
        self._copy = Copy(folder)
        self._given_up = threading.Event()
        self._run: sandbox.Run | None = None

    def stop(self) -> None:
        """End whatever runs in the sandbox now."""
        self._given_up.set()
        if self._run:
            self._run.stop()

    def prepare(self) -> None:
        """Install the packages, and see once for each task which checks pass before anything is changed."""
        if not self._task.prepared:
            self._run_checks(before_work=True)
            self._update(prepared=True)
            return
        packages = next((result for result in self._task.results if result.name == PACKAGES), None)
        if packages and packages.before == "passed" and not self._packages_are_there():  # freed when the task was added
            self._stop_if_asked()
            self._run_in_sandbox(packages.command)

    def work(self) -> str:
        """Do the turn. Returns the state it leaves the task in, or "" when that depends on what changed."""
        return {"plan": self._plan, "build": self._build}.get(self._task.turn, self._ask)()

    # The three kinds of turns

    def _ask(self) -> str:
        before = self._copy.snapshot()
        summary = self._ask_model(self._handed_over(self._task.asked[-1]), self._task.session).summary
        if self._resumed or self._copy.snapshot() != before:
            summary = "\n\n".join(filter(None, [summary, self._check_and_repair()[1]]))
        self._update(summary=summary)
        return ""

    def _plan(self) -> str:
        task = self._task
        prompt = plans.change_plan_prompt(task.asked[-1]) if task.plan else plans.plan_prompt(task.goal)
        plan = plans.read_plan(self._ask_model(self._handed_over(prompt), task.session, read_only=True).summary)
        if not plan:
            raise ModelFailed("The model did not write a plan. Try again, or choose another model.")
        self._update(plan=plan, planSteps=saved_steps(plans.read_steps(plan)))
        return "planned"

    def _handed_over(self, prompt: str) -> str:
        """The request, for a model that takes over in the middle of a conversation. A plan's steps say so themselves."""
        return plans.take_over_prompt(prompt) if self._resumed and self._task.session else prompt

    def _build(self) -> str:
        steps = self._task.steps
        for index, step in enumerate(steps):
            if step.state != "done":
                steps[index] = self._do_step(steps, index)
                self._update(planSteps=saved_steps(steps))
        if len(steps) > 1:
            self._review()
        return ""

    def _do_step(self, steps: list[plans.Step], index: int) -> plans.Step:
        step, number = steps[index], index + 1
        prompt = plans.step_prompt(self._task.goal, self._task.plan, steps, index)
        started = step._replace(state="working")
        self._update(planSteps=saved_steps([*steps[:index], started, *steps[index + 1:]]))
        self._report({"kind": "part", "text": step.title, "number": number, "count": len(steps)})
        summary = self._ask_model(prompt, note=f"Step {number} of {len(steps)}: {step.title}").summary
        broken, _ = self._check_and_repair()
        if broken:
            names = " and ".join(result.name for result in broken)
            raise ProjectError(f"Step {number} is written, but this still fails after {MAX_REPAIRS} repairs: {names}. Say what to do, or continue the plan.")
        self._update(summary=summary)
        return step._replace(state="done", summary=summary[:plans.SHOWN_SUMMARY])

    def _review(self) -> None:
        """Look at the whole with fresh eyes: whoever wrote something reads over its gaps."""
        self._report({"kind": "part", "text": "A last look at everything", "number": 0, "count": 0})
        summary = self._ask_model(plans.review_prompt(self._task.goal), note="A last look at everything").summary
        self._check_and_repair()
        self._update(summary=summary or self._task.summary)

    # The model

    def _ask_model(self, prompt: str, session: str = "", read_only: bool = False, note: str = "") -> sandbox.Outcome:
        self._stop_if_asked()
        task = self._task
        about = plans.about_project(self._about["notes"], task.results)
        sandbox.prepare_home(self._folder / "home", task.model, task.modelName, about, read_only)
        command = sandbox.container_command(task.id, self._folder, task.model, session, self._limits, read_only)
        self._run = sandbox.Run(command, task.id, self._limits, self._report)
        self._update(note=note)
        self._stop_if_asked()  # it may have been stopped just before there was a run to stop
        outcome = self._run.follow(prompt)
        self._run = None
        self._update(session=outcome.session or session)
        if outcome.error:
            self._update(summary=outcome.summary)
            raise ModelFailed(outcome.error)
        return outcome

    def _stop_if_asked(self) -> None:
        if self._stopped.is_set() or self._given_up.is_set():
            raise ProjectError("Stopped.")

    # The checks

    def _check_and_repair(self) -> tuple[list[Result], str]:
        """Run the checks, and let the model repair what it broke. Returns what is still broken, and what was repaired."""
        repaired = ""
        for attempt in range(MAX_REPAIRS + 1):
            broken = [result for result in self._run_checks() if result.is_broken]
            if not broken or attempt == MAX_REPAIRS:
                break
            repaired = self._ask_model(plans.repair_prompt(broken), self._task.session, note="Repairing what the checks found").summary
        return broken, repaired

    def _run_checks(self, before_work: bool = False) -> list[Result]:
        # Looked up each time, because a task can add the project's first tests.
        checks = how_to_check(self._copy.work, self._about["checks"]).in_order()
        results = merge(self._task.results, checks)
        files = self._copy.snapshot()
        try:
            for result in results:
                if result.name == PACKAGES and not before_work and self._has_packages(result):
                    result.now = "passed"
                    continue
                self._run_check(result, before_work)
                if result.name == PACKAGES and result.now == "failed":
                    if before_work:  # nothing here can pass yet, so what fails later is not the task's fault
                        results = [replace(other, before="failed") for other in results]
                    break  # without packages the others would only fail for the same reason
        finally:
            self._copy.restore(files)
        self._update(checks=saved_results(results))
        return results

    def _has_packages(self, packages: Result) -> bool:
        return self._packages_are_there() and packages.before == "passed" and not changes_packages(change.path for change in self._copy.changes())

    def _packages_are_there(self) -> bool:
        return any((self._copy.work / name).is_dir() for name in ("node_modules", ".venv"))

    def _run_in_sandbox(self, command: str) -> tuple[bool, str]:
        # Docker would make a missing folder itself, and then it belongs to root.
        sandbox.settings_folder(self._folder / "home").mkdir(parents=True, exist_ok=True)
        line = sandbox.check_command(self._task.id, self._folder, self._limits, command)
        return sandbox.run_command(line, self._task.id, self._limits.check_minutes, self._given_up)

    def _run_check(self, result: Result, before_work: bool) -> None:
        self._stop_if_asked()
        if not before_work:  # until then the note is about the model, which takes longer
            self._update(note=f"Checking: {result.name}")
        started = time.monotonic()
        passed, output = self._run_in_sandbox(result.command)
        self._stop_if_asked()
        result.output = "" if passed else output  # what went well needs no explanation
        result.now = "passed" if passed else "failed"
        if before_work:
            result.before = result.now
        self._report({
            "kind": "check", "name": result.name, "target": result.command, "ok": passed, "early": before_work,
            "broke": result.is_broken, "seconds": round(time.monotonic() - started, 1), "output": result.output,
        })
