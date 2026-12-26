"""Keeps track of project tasks, and works on them one at a time.

Each task has a folder:

  task.json      what was asked, which model does it, and how far it is
  steps.jsonl    what the model said and did, one line for each step
  work/          the copy it works on, and base.git/, what that looked like first
  home/          OpenCode's settings and the conversation
  changes.patch  what was added to the project, so that it can be undone

What happens during a turn is in turns.py.
"""

from __future__ import annotations

import json
import logging
import queue
import re
import secrets
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from pathlib import Path
from typing import Any, Callable, Iterable

from . import plans, sandbox
from .models import ColabGone, Models
from .notes import ProjectNotes
from .projects import Copy, ProjectError, Root, add_to_project, create_project, find_project, list_projects, remove_from_project
from .task import ACTIVE, Task, saved_steps
from .turns import ModelFailed, Turn

logger = logging.getLogger("ods-project-tasks")

TASK_ID = re.compile(r"[0-9]{8}-[0-9a-f]{8}")
MAX_PROMPT = 40_000
KEPT_ADDED = 10
KEEP_AWAKE_SECONDS = 60


class ProjectTasks:
    def __init__(
        self, folder: Path, roots: Iterable[Root], models: Models, prepare: Callable[[Callable[[str], None]], None] = lambda note: None,
        limits: sandbox.Limits = sandbox.Limits(),
    ) -> None:
        self._folder, self._roots, self._models, self._prepare, self._limits = folder, list(roots), models, prepare, limits
        self._lock = threading.RLock()
        self._queue: queue.Queue[str] = queue.Queue()
        self._stopped: dict[str, threading.Event] = {}
        self._running: Turn | None = None
        self._folder.mkdir(parents=True, exist_ok=True)
        self._notes = ProjectNotes(self._folder / "projects.json")
        self._tasks = {task.id: task for task in self._saved()}

    def start(self) -> None:
        """Clean up after an earlier run of this program, then wait for work."""
        for task_id in sandbox.leftover_tasks():
            sandbox.remove_container(task_id)
        for task in self._tasks.values():
            if task.state in ACTIVE:
                self._set(task, state="stopped", note="", error="Interrupted, because Orvyn restarted. Ask it to go on.")
        threading.Thread(target=self._work, name="project-tasks", daemon=True).start()

    # What the owner sees

    def projects(self) -> list[dict[str, Any]]:
        return [{**project, **self._notes.of(project["id"])} for project in list_projects(self._roots)]

    def overview(self) -> list[dict[str, Any]]:
        with self._lock:
            return [asdict(task) for task in sorted(self._tasks.values(), key=lambda task: task.createdAt, reverse=True)]

    def detail(self, task_id: str, after: int = 0) -> dict[str, Any]:
        task = self._find(task_id)
        steps = self._path(task, "steps.jsonl")
        lines = steps.read_text().splitlines() if steps.exists() else []
        return {"task": asdict(task), "steps": [json.loads(line) for line in lines[after:]], "next": len(lines)}

    def changes(self, task_id: str) -> list[dict[str, Any]]:
        task = self._find(task_id)
        # While a turn runs, its own git commands use the copy. Two at once would get in each other's way.
        return [] if task.state in ACTIVE else self._changed(task)

    def file(self, task_id: str, path: str) -> dict[str, Any]:
        """One file of the copy, to read it."""
        return Copy(self._task_folder(self._find(task_id))).read(path)

    def _changed(self, task: Task) -> list[dict[str, Any]]:
        if not self._path(task, "work").is_dir():
            return []
        with self._lock:
            return [change._asdict() for change in Copy(self._task_folder(task)).changes()]

    # What the owner can do

    def create_project(self, name: str, address: str) -> dict[str, Any]:
        project_id = create_project(self._roots[0], name.strip(), address.strip())
        return next(project for project in self.projects() if project["id"] == project_id)

    def describe_project(self, project_id: str, notes: str, checks: str) -> dict[str, str]:
        """Keep what every task in this project should know, and how the project is checked."""
        find_project(self._roots, project_id)
        with self._lock:
            return self._notes.write(project_id, notes, checks)

    def create(self, project_id: str, prompt: str, model: str, model_name: str, plan_first: bool = False) -> dict[str, Any]:
        project = find_project(self._roots, project_id)
        task_id = f"{time.strftime('%Y%m%d')}-{secrets.token_hex(4)}"
        task = Task(task_id, project_id, project.name, model, model_name, [_checked(prompt)])
        if plan_first:
            task.turn, task.goal = "plan", task.asked[0]
        self._task_folder(task).mkdir()
        with self._lock:
            self._tasks[task.id] = task
        return self._enqueue(task, prompt)

    def ask(self, task_id: str, prompt: str, model: str, model_name: str) -> dict[str, Any]:
        """Go on with a task: change something, answer, or try again. While there is only a plan, this changes the plan."""
        task = self._find_idle(task_id)
        task.asked.append(_checked(prompt))
        if task.turn == "plan" and not task.plan:  # the first try failed, so this belongs to what the plan is for
            task.goal = f"{task.goal}\n\n{task.asked[-1]}"
        task.turn = "plan" if task.turn == "plan" else "ask"
        task.model, task.modelName = model, model_name
        return self._enqueue(task, prompt)

    def build(self, task_id: str, plan: str, model: str, model_name: str) -> dict[str, Any]:
        """Carry out the plan, as the owner left it. Steps that are done stay done."""
        task = self._find_idle(task_id)
        if not task.plan:
            raise ProjectError("This task has no plan yet.")
        done = {step.title: step for step in task.steps if step.state != "waiting"}
        task.plan = _checked(plan)
        task.planSteps = saved_steps(done.get(step.title, step) for step in plans.read_steps(task.plan))
        task.turn, task.model, task.modelName = "build", model, model_name
        return self._enqueue(task, "Carry out the plan.")

    def stop(self, task_id: str) -> dict[str, Any]:
        task = self._find(task_id)
        with self._lock:
            if task.state in ACTIVE:
                self._stopped[task.id].set()
                if self._running and task.state != "queued":
                    self._running.stop()
                elif task.state == "queued":
                    self._set(task, state="stopped", error="Stopped.")
        return asdict(task)

    def add(self, task_id: str) -> dict[str, Any]:
        """Make the task's changes in the project itself."""
        task = self._find(task_id)
        with self._lock:
            if task.state in ACTIVE or task.state == "added" or not self._path(task, "work").is_dir():
                raise ProjectError("There is nothing to add from this task now.")
            patch = Copy(self._task_folder(task)).patch()
            if not patch:
                raise ProjectError("This task changed nothing.")
            # Saved first, so that whatever is added can always be undone.
            self._path(task, "changes.patch").write_bytes(patch)
            add_to_project(find_project(self._roots, task.project), patch)
            self._set(task, state="added", error="")
            Copy(self._task_folder(task)).drop_packages()
            self._forget_old()
        return asdict(task)

    def undo(self, task_id: str) -> dict[str, Any]:
        """Take the task's changes out of the project again. The task can then be changed or added again."""
        task = self._find(task_id)
        with self._lock:
            if task.state != "added":
                raise ProjectError("This task was not added.")
            remove_from_project(find_project(self._roots, task.project), self._path(task, "changes.patch").read_bytes())
            self._set(task, state="review")
        return asdict(task)

    def discard(self, task_id: str) -> None:
        """Delete the task and its copy. The project is not touched."""
        task = self._find(task_id)
        if task.state in ACTIVE:
            raise ProjectError("Stop this task before you discard it.")
        with self._lock:
            shutil.rmtree(self._task_folder(task))
            del self._tasks[task.id]

    # The work itself

    def _enqueue(self, task: Task, prompt: str) -> dict[str, Any]:
        self._stopped[task.id] = threading.Event()
        self._add_step(task, {"kind": "ask", "text": prompt.strip(), "model": task.modelName})
        waiting = any(other.state in ACTIVE and other is not task for other in self._tasks.values())
        self._set(task, state="queued", error="", summary="", note="Waiting for another task to finish" if waiting else "")
        self._queue.put(task.id)
        return asdict(task)

    def _work(self) -> None:
        while True:
            task = self._tasks.get(self._queue.get())
            if task and task.state == "queued":
                try:
                    self._turn(task)
                except ProjectError as exc:
                    self._end(task, "stopped" if self._stopped[task.id].is_set() else "failed", str(exc))
                except Exception as exc:
                    # One broken task must not keep the next ones waiting for ever.
                    logger.exception("project task %s failed", task.id)
                    self._end(task, "failed", f"Orvyn made a mistake while working on this: {exc!r}")

    def _turn(self, task: Task) -> None:
        folder, stopped = self._task_folder(task), self._stopped[task.id]
        self._set(task, state="preparing", note="Making a copy of the project")
        if not (folder / "work").is_dir():
            self._copy(task)
        self._prepare(lambda text: self._set(task, note=text))
        try:
            self._try_turn(task, stopped)
        except (ColabGone, ModelFailed) as exc:
            if stopped.is_set():
                raise
            gone = str(exc) if isinstance(exc, ColabGone) else self._models.why_gone(task.model)
            if not gone or not self._models.home:
                raise ProjectError(gone or self._models.explain_failure(task.model, str(exc))) from exc
            self._go_on_at_home(task, stopped, gone)

    def _try_turn(self, task: Task, stopped: threading.Event, resumed: bool = False) -> None:
        turn = Turn(
            task, self._task_folder(task), self._limits, self._notes.of(task.project), stopped,
            update=lambda **values: self._set(task, **values), report=lambda step: self._add_step(task, step), resumed=resumed,
        )
        self._running, done = turn, threading.Event()
        try:
            self._make_ready(task, turn, stopped)
            threading.Thread(target=self._keep_awake, args=(task.model, done), daemon=True).start()
            self._end(task, turn.work(), "")
        finally:
            done.set()
            self._running = None

    def _go_on_at_home(self, task: Task, stopped: threading.Event, why: str) -> None:
        """Let the model at home finish the turn that Colab could not. What is done so far stays."""
        model, name = self._models.home
        self._add_step(task, {"kind": "switch", "text": f"{why} {name} on your home machine goes on from here."})
        self._set(task, model=model, modelName=name)
        try:
            self._try_turn(task, stopped, resumed=True)
        except ModelFailed as exc:
            raise ProjectError(str(exc) if stopped.is_set() else self._models.explain_failure(model, str(exc))) from exc

    def _make_ready(self, task: Task, turn: Turn, stopped: threading.Event) -> None:
        """Get the model running. Its machine can take minutes, in which the project's packages and checks are done."""
        self._set(task, state="waiting", note="Getting the model ready")
        with ThreadPoolExecutor(1) as beside:
            prepared = beside.submit(turn.prepare)
            try:
                self._models.make_ready(task.model, lambda text: self._set(task, note=text), stopped)
            except BaseException:
                turn.stop()  # otherwise this waits for packages that nobody needs now
                raise
            if stopped.is_set():
                raise ProjectError("Stopped.")
            self._set(task, state="working", note="" if prepared.done() else "Installing packages and running the project's checks")
            prepared.result()

    def _copy(self, task: Task) -> None:
        folder = self._task_folder(task)
        try:
            left_out = Copy(folder).create(find_project(self._roots, task.project))
        except BaseException:
            for name in ("work", "base.git"):  # half a copy must never pass for a whole one
                shutil.rmtree(folder / name, ignore_errors=True)
            raise
        self._set(task, leftOut=left_out)

    def _end(self, task: Task, state: str, error: str) -> None:
        try:
            changed = self._changed(task)
        except ProjectError as exc:
            changed, state, error = [], state or "failed", error or str(exc)
        self._set(
            task, state=state or ("review" if changed else "answered"), note="", error=error, files=len(changed),
            additions=sum(change["additions"] for change in changed), deletions=sum(change["deletions"] for change in changed),
        )

    def _keep_awake(self, model: str, done: threading.Event) -> None:
        while not done.wait(KEEP_AWAKE_SECONDS):
            self._models.keep_awake(model)

    # Keeping it on disk

    def _saved(self) -> list[Task]:
        found = []
        for path in self._folder.glob("*/task.json"):
            found.append(Task(**json.loads(path.read_text())))
        return found

    def _set(self, task: Task, **values: Any) -> None:
        with self._lock:
            for name, value in values.items():
                setattr(task, name, value)
            task.updatedAt = time.time()
            path = self._path(task, "task.json")
            fresh = path.with_suffix(".new")
            fresh.write_text(json.dumps(asdict(task), indent=1))
            fresh.replace(path)

    def _add_step(self, task: Task, step: dict[str, Any]) -> None:
        with self._lock, self._path(task, "steps.jsonl").open("a") as file:
            file.write(json.dumps({"at": round(time.time(), 1), **step}) + "\n")

    def _forget_old(self) -> None:
        """Free the disk. Only the newest added tasks can still be undone."""
        added = sorted((task for task in self._tasks.values() if task.state == "added"), key=lambda task: task.updatedAt, reverse=True)
        for task in added[KEPT_ADDED:]:
            shutil.rmtree(self._task_folder(task))
            del self._tasks[task.id]

    def _find(self, task_id: str) -> Task:
        task = self._tasks.get(task_id) if TASK_ID.fullmatch(task_id) else None
        if task is None:
            raise LookupError("This task does not exist any more.")
        return task

    def _find_idle(self, task_id: str) -> Task:
        task = self._find(task_id)
        if task.state in ACTIVE or task.state == "added":
            raise ProjectError("This task is still being worked on." if task.state in ACTIVE else "This task was already added. Start a new one.")
        return task

    def _task_folder(self, task: Task) -> Path:
        return self._folder / task.id

    def _path(self, task: Task, name: str) -> Path:
        return self._task_folder(task) / name


def _checked(prompt: str) -> str:
    text = prompt.strip()
    if not text:
        raise ProjectError("Say what should be done.")
    if len(text) > MAX_PROMPT:
        raise ProjectError(f"This is too long. The most is {MAX_PROMPT:,} characters.")
    return text
