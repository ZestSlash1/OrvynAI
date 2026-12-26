"""The life of a project task, with stand-ins for Docker, OpenCode and the models."""

from __future__ import annotations

import http.server
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))

from project_tasks import models, routes, sandbox, service, setup  # noqa: E402
from project_tasks.projects import ProjectError, Root  # noqa: E402

# Stands in for `docker run ... opencode run`. It gets the copy's folder and does what the prompt says.
FAKE_OPENCODE = r"""
import json, pathlib, sys, time
work, session, prompt = pathlib.Path(sys.argv[1]), sys.argv[2], sys.stdin.read()
say = lambda **event: print(json.dumps({"sessionID": session or "ses_1", **event}), flush=True)
tool = lambda name, asked, **state: say(type="tool_use", part={"tool": name, "state": {"status": "completed", "input": asked, "time": {"start": 1000, "end": 2500}, **state}})
print("a line that is not an event")
if "wait" in prompt:
    say(type="step_start", part={}); time.sleep(30)
if "cut off once" in prompt.split("only that one: ")[-1].split("\n")[0] and not (work.parent / "was-cut").exists():
    (work.parent / "was-cut").touch(); (work / "half.txt").write_text("half")
    say(type="error", error={"name": "APIError", "data": {"message": "no answer"}}); sys.exit(1)
if "break" in prompt:
    say(type="error", error={"name": "APIError", "data": {"message": "the model gave up"}}); sys.exit(1)
if "empty" in prompt:
    say(type="step_start", part={}); say(type="step_finish", part={"reason": "stop"}); sys.exit(0)
if "only think" in prompt:
    say(type="reasoning", part={"text": "Hm.", "time": {"start": 1000, "end": 4000}}); sys.exit(0)
if "crash" in prompt:
    print("out of disk"); sys.exit(3)
if "Make a plan" in prompt or "want" in prompt:
    tool("read", {"filePath": "/work/app.js"})
    say(type="text", part={"text": (work / "PLAN").read_text() if (work / "PLAN").exists() else ""}); sys.exit(0)
if "one step of a plan" in prompt:
    title = prompt.split("only that one: ")[1].split("\n")[0]
    (work / "steps.txt").open("a").write(title + ("!" if "interrupted" in prompt else "") + "\n")
    if "snap here" in title: (work / "broken").touch()
    say(type="text", part={"text": f"{title} is there"}); sys.exit(0)
if "does not pass" in prompt:
    if "fixable" in prompt: (work / "broken").unlink()
    say(type="text", part={"text": "Repaired it"}); sys.exit(0)
if "last one to look" in prompt:
    say(type="text", part={"text": "All of it is there"}); sys.exit(0)
if "change" in prompt:
    (work / "app.js").write_text(prompt)
    if "badly" in prompt: (work / "broken").touch()
    tool("edit", {"filePath": "/work/app.js"})
    tool("bash", {"command": "npm test"}, output="1 failing", metadata={"exit": 1})
say(type="text", part={"text": f"Done: {prompt}"})
"""


class FakeModels:
    def __init__(self):
        self.asked, self.problem, self.hold = [], "", threading.Event()
        self.hold.set()

    def make_ready(self, model, note, stopped):
        self.asked.append(model)
        note("Starting Google Colab")
        while not self.hold.wait(0.01) and not stopped.is_set():
            pass
        if self.problem:
            raise ProjectError(self.problem)
        if self.no_colab and model == "glimmer":
            raise models.ColabGone(self.no_colab)

    no_colab = ""

    def keep_awake(self, model):
        self.asked.append(f"keep {model}")

    def explain_failure(self, model, error):
        return error

    home = None
    gone = ""

    def why_gone(self, model):
        return self.gone if model == "glimmer" else ""


class Rig:
    def __init__(self, tmp_path, monkeypatch):
        self.data, self.project, self.models = tmp_path / "data", tmp_path / "home" / "site", FakeModels()
        self.project.mkdir(parents=True)
        (self.project / "package.json").write_text("{}\n")
        (self.project / "app.js").write_text("old\n")
        (self.project / ".env").write_text("SECRET=1\n")
        fake = tmp_path / "opencode.py"
        fake.write_text(FAKE_OPENCODE)
        self.running, self.removed = [], []
        self.leftover = []

        self.read_only, self.checked = [], []

        def command(task_id, folder, model, session, limits, read_only=False):
            self.read_only.append(read_only)
            return [sys.executable, str(fake), str(folder / "work"), session]

        def check(task_id, folder, limits, text):
            assert sandbox.settings_folder(folder / "home").is_dir()  # or Docker makes it, as root
            self.checked.append(text)
            return ["sh", "-c", f"cd '{folder / 'work'}' && exec {text}"]

        def remove(task_id):
            self.removed.append(task_id)
            turn = self.tasks._running
            if turn and turn._run and turn._run.process:
                turn._run.process.kill()

        monkeypatch.setattr(sandbox, "container_command", command)
        monkeypatch.setattr(sandbox, "check_command", check)
        monkeypatch.setattr(sandbox, "remove_container", remove)
        monkeypatch.setattr(sandbox, "leftover_tasks", lambda: self.leftover)
        self.tasks = self.open()

    def open(self, **options):
        tasks = service.ProjectTasks(self.data, [Root("server", self.project.parent)], self.models, **options)
        self.tasks = tasks
        tasks.start()
        return tasks

    def create(self, prompt="change it", plan_first=False):
        return self.tasks.create("server/site", prompt, "glimmer", "Muse Glimmer", plan_first)["id"]

    def checks(self, *commands):
        self.tasks.describe_project("server/site", "", "\n".join(commands))

    def until(self, task_id, *states):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            task = self.tasks.detail(task_id)["task"]
            if task["state"] in states:
                return task
            time.sleep(0.01)
        raise AssertionError(f"still {task['state']}: {task['note']} {task['error']}")


@pytest.fixture
def rig(tmp_path, monkeypatch):
    return Rig(tmp_path, monkeypatch)


def test_a_task_is_done_on_a_copy_and_added_when_the_owner_says_so(rig):
    task_id = rig.create("change it")
    task = rig.until(task_id, "review")
    assert (task["files"], task["additions"], task["deletions"], task["error"]) == (1, 1, 1, "")
    assert (task["summary"], task["session"], task["leftOut"]) == ("Done: change it", "ses_1", [".env"])
    assert (rig.project / "app.js").read_text() == "old\n"
    detail = rig.tasks.detail(task_id)
    assert [step["kind"] for step in detail["steps"]] == ["ask", "tool", "tool", "say"]
    assert detail["steps"][1] | {"at": 0} == {"at": 0, "kind": "tool", "tool": "edit", "target": "app.js", "ok": True, "seconds": 1.5}
    assert (detail["steps"][2]["ok"], detail["steps"][2]["output"]) == (False, "1 failing")
    assert rig.tasks.detail(task_id, detail["next"])["steps"] == []
    assert [change["path"] for change in rig.tasks.changes(task_id)] == ["app.js"]

    assert rig.tasks.add(task_id)["state"] == "added"
    assert (rig.project / "app.js").read_text() == "change it"
    assert rig.tasks.undo(task_id)["state"] == "review"
    assert (rig.project / "app.js").read_text() == "old\n"
    rig.tasks.discard(task_id)
    assert rig.tasks.overview() == [] and list(rig.data.iterdir()) == []


def test_a_question_that_changes_nothing_is_just_answered(rig):
    task_id = rig.create("explain it")
    assert rig.until(task_id, "answered")["files"] == 0
    with pytest.raises(ProjectError, match="changed nothing"):
        rig.tasks.add(task_id)


def test_the_owner_can_ask_for_more_in_the_same_conversation(rig):
    task_id = rig.create("change it")
    rig.until(task_id, "review")
    rig.tasks.ask(task_id, "change it again", "qwen", "Qwen")
    task = rig.until(task_id, "review")
    assert task["asked"] == ["change it", "change it again"] and task["modelName"] == "Qwen"
    assert (rig.data / task_id / "work" / "app.js").read_text() == "change it again"
    assert rig.models.asked == ["glimmer", "qwen"]


@pytest.mark.parametrize(
    ("prompt", "error"),
    [("break it", "the model gave up"), ("crash", "The sandbox stopped (code 3): out of disk"),
     ("empty", "The model sent back an empty answer. Its server may be overloaded. Try again, or choose another model."),
     ("only think", "The model sent back an empty answer. Its server may be overloaded. Try again, or choose another model.")],
)
def test_failures_are_explained_and_the_next_task_still_runs(rig, prompt, error):
    assert rig.until(rig.create(prompt), "failed")["error"] == error
    rig.until(rig.create("change it"), "review")


def test_a_model_that_cannot_start_fails_the_task_and_it_can_be_tried_again(rig):
    rig.models.problem = "Google has no L4 free right now."
    task_id = rig.create("change it")
    assert rig.until(task_id, "failed")["error"] == "Google has no L4 free right now."
    rig.models.problem = ""
    rig.tasks.ask(task_id, "change it", "glimmer", "Muse Glimmer")
    rig.until(task_id, "review")


HOME = ("qwen", "Qwen4 35B")


def test_the_home_model_starts_when_colab_cannot(rig):
    rig.models.home, rig.models.no_colab = HOME, "Your Colab units are used up."
    task = rig.until(rig.create("change it"), "review")
    assert (task["model"], task["modelName"]) == HOME
    switch = next(step for step in rig.tasks.detail(task["id"])["steps"] if step["kind"] == "switch")
    assert switch["text"] == "Your Colab units are used up. Qwen4 35B on your home machine goes on from here."


def test_the_home_model_takes_over_an_answer_that_colab_did_not_finish(rig):
    rig.models.home, rig.models.gone = HOME, "Your Colab units are used up."
    rig.checks("true")
    task = rig.until(rig.create("cut off once, then explain"), "review")
    assert task["modelName"] == "Qwen4 35B" and (rig.data / task["id"] / "work" / "half.txt").exists()
    assert "you take over" in task["summary"] and "cut off once" in task["summary"]
    assert rig.checked.count("true") == 2  # also what the first model had changed is checked


def test_the_home_model_goes_on_with_the_step_that_colab_did_not_finish(rig):
    rig.models.home, rig.models.gone = HOME, "Google took the Colab machine away."
    (rig.project / "PLAN").write_text("- [ ] First\n- [ ] Second is cut off once\n- [ ] Third\n")
    task_id = rig.create("build it", plan_first=True)
    rig.tasks.build(task_id, rig.until(task_id, "planned")["plan"], "glimmer", "Muse Glimmer")
    task = rig.until(task_id, "review")
    assert task["modelName"] == "Qwen4 35B" and all(step["state"] == "done" for step in task["planSteps"])
    assert (rig.data / task_id / "work" / "steps.txt").read_text() == "First\nSecond is cut off once!\nThird\n"


def test_no_other_model_takes_over_when_the_owner_stops_or_colab_still_works(rig):
    rig.models.home = HOME
    task = rig.until(rig.create("break"), "failed")
    assert (task["error"], task["modelName"]) == ("the model gave up", "Muse Glimmer")
    rig.models.gone = "Your Colab units are used up."
    task_id = rig.create("wait here")
    rig.until(task_id, "working")
    rig.tasks.stop(task_id)
    assert rig.until(task_id, "stopped")["modelName"] == "Muse Glimmer"


def test_without_a_home_model_the_reason_is_told(rig):
    rig.models.gone = "Your Colab units are used up."
    assert rig.until(rig.create("break"), "failed")["error"] == "Your Colab units are used up."


def test_a_home_model_that_fails_too_ends_the_task(rig):
    rig.models.home, rig.models.gone = HOME, "Your Colab units are used up."
    task = rig.until(rig.create("break"), "failed")
    assert (task["error"], task["modelName"]) == ("the model gave up", "Qwen4 35B")


def test_tasks_wait_for_each_other(rig):
    rig.models.hold.clear()
    first = rig.create("change it")
    rig.until(first, "waiting")
    second = rig.create("explain it")
    assert "another task" in rig.tasks.detail(second)["task"]["note"]
    rig.models.hold.set()
    rig.until(second, "answered")
    assert rig.tasks.detail(first)["task"]["state"] == "review"


@pytest.mark.parametrize("when", ["queued", "waiting", "working"])
def test_stop(rig, when):
    if when != "working":
        rig.models.hold.clear()
    blocker = rig.create("wait") if when == "queued" else None
    task_id = rig.create("wait here")
    rig.until(task_id, when)
    with pytest.raises(ProjectError, match="Stop this task"):
        rig.tasks.discard(task_id)
    rig.tasks.stop(task_id)
    assert rig.until(task_id, "stopped")["error"] == "Stopped."
    if blocker:
        rig.tasks.stop(blocker)
        rig.until(blocker, "stopped")
    rig.models.hold.set()
    rig.until(rig.create("change it"), "review")


@pytest.mark.parametrize(
    ("limits", "message"),
    [(sandbox.Limits(minutes=0.01), "the most a task may take"), (sandbox.Limits(silent_minutes=0.01), "did not answer")],
)
def test_a_task_cannot_go_on_for_ever(rig, limits, message):
    rig.open(limits=limits)
    assert message in rig.until(rig.create("wait"), "failed")["error"]


def test_a_restart_ends_what_was_running_and_keeps_the_rest(rig):
    done = rig.create("change it")
    rig.until(done, "review")
    saved = rig.data / done / "task.json"
    saved.write_text(json.dumps(json.loads(saved.read_text()) | {"state": "working"}))
    rig.leftover = [done]
    rig.open()
    task = rig.tasks.detail(done)["task"]
    assert task["state"] == "stopped" and "restarted" in task["error"]
    assert rig.removed == [done]
    rig.tasks.ask(done, "change it more", "glimmer", "Muse Glimmer")
    rig.until(done, "review")


def test_adding_reports_a_conflict_and_keeps_the_task(rig):
    task_id = rig.create("change it")
    rig.until(task_id, "review")
    (rig.project / "app.js").write_text("mine\n")
    with pytest.raises(ProjectError, match="nothing was added: app.js"):
        rig.tasks.add(task_id)
    assert rig.tasks.detail(task_id)["task"]["state"] == "review"
    assert (rig.project / "app.js").read_text() == "mine\n"


def test_a_failed_copy_is_not_used_later(rig, monkeypatch):
    monkeypatch.setattr("project_tasks.projects.MAX_FILES", 0)
    task_id = rig.create("change it")
    assert "too large" in rig.until(task_id, "failed")["error"]
    monkeypatch.undo()


def test_a_copy_that_cannot_be_read_fails_the_task_but_not_the_next_one(rig, monkeypatch):
    def broken(self):
        raise ProjectError("git could not do this: damaged")

    with monkeypatch.context() as patch:
        patch.setattr("project_tasks.projects.Copy.changes", broken)
        assert "damaged" in rig.until(rig.create("change it"), "failed")["error"]
    rig.until(rig.create("change it"), "review")


def test_only_the_newest_added_tasks_are_kept(rig, monkeypatch):
    monkeypatch.setattr(service, "KEPT_ADDED", 1)
    ids = []
    for number in range(2):
        ids.append(rig.create(f"change {number}"))
        rig.until(ids[-1], "review")
        rig.tasks.add(ids[-1])
    assert [task["id"] for task in rig.tasks.overview()] == ids[1:]


def test_routes(rig):
    def ask(method, path, body=None, /, **query):
        return routes.answer(rig.tasks, method, f"/v1/project-tasks{path}", query, body or {})

    assert ask("GET", "/projects")[1]["projects"][0]["id"] == "server/site"
    notes = {"project": "server/site", "notes": "Prices are in cents.", "checks": ""}
    assert ask("POST", "/projects", notes)[1]["project"] == {"notes": "Prices are in cents.", "checks": ""}
    assert ask("GET", "/projects")[1]["projects"][0]["notes"] == "Prices are in cents."
    assert ask("POST", "/projects", notes | {"project": "server/nope"})[0] == 409
    assert ask("POST", "/projects", {"project": "server/site"})[0] == 400
    made = ask("POST", "/projects/new", {"name": "fresh", "address": ""})[1]["project"]
    assert (made["id"], made["notes"]) == ("server/fresh", "")
    assert ask("POST", "/projects/new", {"name": "../x", "address": ""})[0] == 409
    new = {"project": "server/site", "prompt": "change it", "model": "glimmer", "modelName": "Muse Glimmer"}
    for missing in new:
        assert ask("POST", "", {key: value for key, value in new.items() if key != missing})[0] == 400
    assert ask("POST", "", new | {"project": "server/../etc"})[0] == 409
    assert ask("POST", "", new | {"prompt": "x" * 50_000})[0] == 409
    status, made = ask("POST", "", new)
    task_id = made["task"]["id"]
    assert status == 200
    rig.until(task_id, "review")
    assert len(ask("GET", f"/{task_id}", after="2")[1]["steps"]) == 2
    assert ask("GET", f"/{task_id}", after="x")[0] == 400
    assert ask("GET", f"/{task_id}/changes")[1]["files"][0]["path"] == "app.js"
    assert ask("GET", f"/{task_id}/file", path="app.js")[1] == {"path": "app.js", "text": "change it", "cut": False}
    assert ask("GET", f"/{task_id}/file")[0] == 400
    assert ask("GET", f"/{task_id}/file", path="../task.json")[0] == ask("GET", "/nope/file", path="app.js")[0] == 404
    assert ask("POST", f"/{task_id}/add")[1]["task"]["state"] == "added"
    assert ask("POST", f"/{task_id}/ask", {"prompt": "x", "model": "m", "modelName": "M"})[0] == 409
    assert ask("POST", f"/{task_id}/undo")[1]["task"]["state"] == "review"
    assert ask("POST", f"/{task_id}/build", {"plan": "x", "model": "m", "modelName": "M"})[0] == 409
    assert ask("POST", f"/{task_id}/discard") == (200, {"task": None})
    for path in (f"/{task_id}", "/../../etc/passwd", "/nope/changes", f"/{task_id}/changes/x"):
        assert ask("GET", path)[0] == 404
    for path in ("/nope/add", f"/{task_id}/explode", "/a/b/c"):
        assert ask("POST", path)[0] == 404


# Plans, checks and repairs.

PLAN = "**Goal.** It works.\n\n**Steps**\n- [ ] Add the page\n  In app.js.\n- [ ] Link to it\n"


def test_a_plan_is_made_changed_and_carried_out_step_by_step(rig):
    (rig.project / "PLAN").write_text(PLAN)
    task_id = rig.create("Add a page", plan_first=True)
    task = rig.until(task_id, "planned")
    assert (task["plan"], task["files"], rig.read_only) == (PLAN.strip(), 0, [True])
    assert [(step["title"], step["state"]) for step in task["planSteps"]] == [("Add the page", "waiting"), ("Link to it", "waiting")]
    rig.tasks.ask(task_id, "I want it smaller", "glimmer", "Muse Glimmer")
    assert rig.until(task_id, "planned")["goal"] == "Add a page"

    rig.tasks.build(task_id, PLAN.replace("Link to it", "Link to it twice"), "glimmer", "Muse Glimmer")
    task = rig.until(task_id, "review")
    assert (rig.data / task_id / "work" / "steps.txt").read_text() == "Add the page\nLink to it twice\n"
    assert [(step["state"], step["summary"]) for step in task["planSteps"]] == [("done", "Add the page is there"), ("done", "Link to it twice is there")]
    assert task["summary"] == "All of it is there" and rig.read_only == [True, True, False, False, False]
    parts = [step["text"] for step in rig.tasks.detail(task_id)["steps"] if step["kind"] == "part"]
    assert parts == ["Add the page", "Link to it twice", "A last look at everything"]


def test_a_model_without_a_plan_is_a_failure_and_the_wish_is_not_lost(rig):
    task_id = rig.create("Add a page", plan_first=True)
    assert "did not write a plan" in rig.until(task_id, "failed")["error"]
    with pytest.raises(ProjectError, match="no plan yet"):
        rig.tasks.build(task_id, PLAN, "glimmer", "Muse Glimmer")
    rig.tasks.ask(task_id, "In blue", "glimmer", "Muse Glimmer")
    assert rig.until(task_id, "failed")["goal"] == "Add a page\n\nIn blue"


def test_a_step_that_stays_broken_stops_the_plan_which_can_go_on_later(rig):
    rig.checks("test ! -e broken")
    plan = "- [ ] Add the page\n- [ ] snap here\n- [ ] Link to it"
    (rig.project / "PLAN").write_text(plan)
    task_id = rig.create("Add a page", plan_first=True)
    rig.until(task_id, "planned")
    rig.tasks.build(task_id, plan, "glimmer", "Muse Glimmer")
    task = rig.until(task_id, "failed")
    assert task["error"].startswith("Step 2 is written, but this still fails after 2 repairs: test ! -e broken")
    assert [step["state"] for step in task["planSteps"]] == ["done", "working", "waiting"]
    (rig.data / task_id / "work" / "broken").unlink()
    rig.tasks.build(task_id, plan, "glimmer", "Muse Glimmer")
    rig.until(task_id, "failed")
    assert (rig.data / task_id / "work" / "steps.txt").read_text() == "Add the page\nsnap here\nsnap here!\n"


def test_what_a_model_broke_is_sent_back_until_it_passes(rig):
    rig.checks("sh -c 'test ! -e broken || { echo fixable; exit 1; }'")
    task = rig.until(rig.create("change it badly"), "review")
    assert [(check["before"], check["now"]) for check in task["checks"]] == [("passed", "passed")]
    assert task["summary"] == "Done: change it badly\n\nRepaired it"
    shown = [(step["early"], step["ok"], step["broke"]) for step in rig.tasks.detail(task["id"])["steps"] if step["kind"] == "check"]
    assert shown == [(True, True, False), (False, False, True), (False, True, False)]


def test_what_failed_before_is_not_the_models_fault(rig):
    rig.checks("false")
    task = rig.until(rig.create("change it"), "review")
    assert (task["checks"][0]["before"], task["checks"][0]["now"], task["summary"]) == ("failed", "failed", "Done: change it")
    assert rig.checked == ["false", "false"]


def test_a_question_does_not_run_the_checks_again(rig):
    rig.checks("true")
    rig.until(rig.create("explain it"), "answered")
    assert rig.checked == ["true"]


def test_checks_leave_nothing_behind(rig):
    rig.checks("sh -c 'echo report > report.txt; echo formatted >> app.js; rm package.json; mkdir -p node_modules; touch node_modules/kept'")
    task_id = rig.create("change it")
    task = rig.until(task_id, "review")
    work = rig.data / task_id / "work"
    assert task["files"] == 1 and (work / "app.js").read_text() == "change it"
    assert (work / "package.json").exists() and not (work / "report.txt").exists() and (work / "node_modules/kept").exists()


def test_packages_are_installed_first_and_again_only_when_they_change(rig, monkeypatch):
    monkeypatch.setattr("project_tasks.checks.NODE_INSTALLS", (("package-lock.json", "npm", "mkdir -p node_modules"),))
    (rig.project / "package-lock.json").write_text("{}")
    (rig.project / "package.json").write_text(json.dumps({"dependencies": {"x": "1"}}))
    rig.checks("test -d node_modules")
    task_id = rig.create("change it")
    task = rig.until(task_id, "review")
    assert rig.checked == ["mkdir -p node_modules", "test -d node_modules", "test -d node_modules"]
    assert sandbox.settings_folder(rig.data / task_id / "home").stat().st_uid == os.getuid()
    assert [(check["name"], check["now"]) for check in task["checks"]] == [("Packages", "passed"), ("test -d node_modules", "passed")]
    rig.tasks.add(task_id)
    assert not (rig.data / task_id / "work" / "node_modules").exists()
    rig.tasks.undo(task_id)
    rig.checked.clear()
    rig.tasks.ask(task_id, "change it more", "glimmer", "Muse Glimmer")
    rig.until(task_id, "review")
    assert rig.checked == ["mkdir -p node_modules", "test -d node_modules"]


def test_when_packages_cannot_be_installed_the_other_checks_are_not_run(rig, monkeypatch):
    monkeypatch.setattr("project_tasks.checks.NODE_INSTALLS", (("package.json", "npm", "false"),))
    (rig.project / "package.json").write_text(json.dumps({"dependencies": {"x": "1"}}))
    rig.checks("true")
    task = rig.until(rig.create("change it"), "review")
    assert [(check["before"], check["now"]) for check in task["checks"]] == [("failed", "failed"), ("failed", "")]


def test_a_model_that_cannot_start_does_not_wait_for_the_checks(rig, monkeypatch):
    monkeypatch.setattr(sandbox, "remove_container", lambda task_id: subprocess.run(["pkill", "-f", "sleep 42.6"], check=False))
    rig.checks("sleep 42.6")
    rig.models.problem = "Google has no L4 free right now."
    assert rig.until(rig.create("change it"), "failed")["error"] == "Google has no L4 free right now."


def test_a_home_server_that_went_down_is_named(rig):
    rig.models.explain_failure = lambda model, error: f"{model} went down"
    assert rig.until(rig.create("break it"), "failed")["error"] == "glimmer went down"


# What the sandbox is allowed.


def test_the_sandbox_has_no_way_out_but_the_gateway(tmp_path):
    command = sandbox.container_command("20261223-0123abcd", tmp_path, "glimmer", "ses_1", sandbox.Limits())
    text = " ".join(command)
    assert "--network ods-project-tasks" in text and "--cap-drop ALL" in text and "--read-only" in text
    assert "--security-opt no-new-privileges" in text and "--privileged" not in text and "docker.sock" not in text
    volumes = [command[index + 1] for index, part in enumerate(command) if part == "--volume"]
    assert volumes == [
        f"{tmp_path}/work:/work", f"{tmp_path}/home:/home/task", f"{tmp_path}/home/.config/opencode:/home/task/.config/opencode:ro"]
    assert "--thinking" in command and command[-2:] == ["--session", "ses_1"]
    assert "--session" not in sandbox.container_command("20261223-0123abcd", tmp_path, "glimmer", "", sandbox.Limits())


def test_a_model_that_only_plans_cannot_change_the_copy(tmp_path):
    command = sandbox.container_command("20261223-0123abcd", tmp_path, "glimmer", "", sandbox.Limits(), read_only=True)
    assert f"{tmp_path}/work:/work:ro" in command
    sandbox.prepare_home(tmp_path, "glimmer", "Muse Glimmer", read_only=True)
    assert json.loads((tmp_path / ".config/opencode/opencode.json").read_text())["permission"]["edit"] == "deny"


def test_checks_run_in_the_same_sandbox(tmp_path):
    command = sandbox.check_command("20261223-0123abcd", tmp_path, sandbox.Limits(), "npm test")
    asked = sandbox.container_command("20261223-0123abcd", tmp_path, "glimmer", "", sandbox.Limits())
    start = asked.index("start-task") + 1
    assert command[:start] == asked[:start] and command[start:] == ["sh", "-c", "npm test"]


def test_a_command_reports_how_it_went_and_the_end_of_what_it_printed(monkeypatch):
    def run(text, minutes=1.0, stopped=None):
        return sandbox.run_command(["sh", "-c", text], "20261223-0123abcd", minutes, stopped or threading.Event())

    assert run("printf '\\033[31mred\\033[0m'; exit 1") == (False, "red")
    passed, output = run("head -c 3000000 /dev/zero | tr '\\0' x; echo the end")
    assert passed and output.endswith("the end") and len(output) == sandbox.KEPT_OUTPUT
    monkeypatch.setattr(sandbox, "remove_container", lambda task_id: subprocess.run(["pkill", "-f", "sleep 41.7"], check=False))
    passed, output = run("sleep 41.7", minutes=0.001)
    assert not passed and "the most a check may take" in output


def test_opencode_gets_the_model_and_no_key(tmp_path):
    sandbox.prepare_home(tmp_path, "glimmer", "Muse Glimmer")
    settings = json.loads((tmp_path / ".config/opencode/opencode.json").read_text())
    assert settings["provider"]["orvyn"]["options"] == {"baseURL": "http://gateway:4000/v1", "apiKey": "none", "timeout": False}
    assert list(settings["provider"]["orvyn"]["models"]) == ["glimmer"]
    assert settings["permission"]["doom_loop"] == settings["permission"]["question"] == "deny"
    assert "/work" in (tmp_path / ".config/opencode/AGENTS.md").read_text()


@pytest.mark.parametrize(
    ("tool", "asked", "target"),
    [("read", {"filePath": "/work/src/a.js"}, "src/a.js"), ("grep", {"pattern": "TODO", "path": "/work/src"}, "TODO"),
     ("todowrite", {"todos": [{"status": "completed"}, {"status": "pending"}]}, "1 of 2 done"), ("odd", {}, "")],
)
def test_steps_say_what_they_were_about(tool, asked, target):
    step = sandbox.read_step({"type": "tool_use", "part": {"tool": tool, "state": {"status": "completed", "input": asked}}})
    assert step["target"] == target and step["ok"]


def _tool(tool, asked, output="", **about):
    state = {"status": "completed", "input": asked, "output": output, "metadata": about}
    return sandbox.read_step({"type": "tool_use", "part": {"tool": tool, "state": state}})


def test_an_edit_is_kept_as_a_patch_with_its_counts():
    header = "Index: /work/a.js\n======\n--- /work/a.js\n+++ /work/a.js\n"
    step = _tool("edit", {"filePath": "/work/a.js"}, filediff={"patch": header + "@@ -1,2 +1,3 @@\n one\n-two\n+2\n+3\n"})
    assert (step["patch"], step["additions"], step["deletions"]) == ("@@ -1,2 +1,3 @@\n one\n-two\n+2\n+3", 2, 1)
    assert "patch" not in _tool("edit", {"filePath": "/work/a.js"})


def test_a_written_file_is_kept_and_counted_only_when_it_is_new():
    new = _tool("write", {"filePath": "/work/a.js", "content": "one\n\ntwo\n"}, exists=False)
    assert (new["patch"], new["additions"], new["deletions"], new["new"]) == ("@@ -0,0 +1,3 @@\n+one\n+\n+two", 3, 0, True)
    over = _tool("write", {"filePath": "/work/a.js", "content": "one\ntwo"}, exists=True)
    assert over["patch"] == "@@ -1,2 +1,2 @@\n one\n two" and not {"additions", "new"} & set(over)
    assert _tool("write", {"filePath": "/work/a.js", "content": ""}, exists=False)["additions"] == 0
    long = _tool("write", {"filePath": "/work/a.js", "content": "a line\n" * 9000}, exists=False)
    assert long["cut"] and len(long["patch"]) <= sandbox.KEPT_PATCH and long["patch"].endswith("+a line") and long["additions"] == 9000


def test_what_was_found_and_the_to_do_list_are_kept():
    assert _tool("grep", {"pattern": "x"}, "Found 1 matches\n/work/src/a.js:\n  Line 3: x")["output"] == "Found 1 matches\nsrc/a.js:\n  Line 3: x"
    todos = [{"content": "Write it", "status": "completed"}, {"content": "Test it", "status": "pending"}]
    assert _tool("todowrite", {"todos": todos})["items"] == [{"text": "Write it", "state": "completed"}, {"text": "Test it", "state": "pending"}]
    assert "output" not in _tool("read", {"filePath": "/work/a.js"}, "the whole file")


def test_thoughts_are_kept_apart_from_what_is_said():
    thought = {"type": "reasoning", "part": {"text": f" {'x' * 5000} ", "time": {"start": 1000, "end": 3500}}}
    assert sandbox.read_step(thought) == {"kind": "think", "text": "x" * sandbox.KEPT_THOUGHT, "seconds": 2.5}
    assert sandbox.read_step({"type": "reasoning", "part": {"text": "  "}}) is None


def test_a_failed_step_shows_its_error():
    step = sandbox.read_step({"type": "tool_use", "part": {"tool": "edit", "state": {"status": "error", "input": {}, "error": "not found"}}})
    assert (step["ok"], step["output"]) == (False, "not found")


# Getting the model ready.


@pytest.fixture
def servers():
    """Stand-ins for Studio and for the model server at home."""

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def answer(self):
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            server.asked.append(f"{self.command} {self.path}")
            status, body = server.replies[self.path].pop(0) if len(server.replies[self.path]) > 1 else server.replies[self.path][0]
            self.send_response(status)
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        do_GET = do_POST = answer

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.asked, server.url = [], f"http://127.0.0.1:{server.server_port}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


def colab(phase, **values):
    return 200, {"model": "glimmer", "phase": phase, "step": "", "percent": None, "error": "", "notice": "", **values}


def make_ready(servers, model, monkeypatch, stopped=None):
    monkeypatch.setattr(models, "POLL_SECONDS", 0.01)
    notes = []
    models.Models("qwen", servers.url, servers.url).make_ready(model, notes.append, stopped or threading.Event())
    return notes


def test_colab_is_started_only_when_it_is_off(servers, monkeypatch):
    servers.replies = {
        "/glimmer/status": [colab("off"), colab("starting", step="Downloading the model", percent=40), colab("ready")],
        "/glimmer/start": [colab("starting")],
    }
    assert "Downloading the model, 40%" in make_ready(servers, "glimmer", monkeypatch)
    assert servers.asked.count("POST /glimmer/start") == 1
    servers.asked.clear()
    make_ready(servers, "glimmer", monkeypatch)
    assert servers.asked == ["GET /glimmer/status"]


@pytest.mark.parametrize(
    ("replies", "message"),
    [
        ({"/glimmer/status": [colab("off"), colab("off", error="Google has no L4 free right now.")], "/glimmer/start": [colab("starting")]}, "no L4 free"),
        ({"/glimmer/status": [colab("off")], "/glimmer/start": [(409, {"detail": "Video is using Colab. Stop it first."})]}, "Video is using Colab"),
        ({"/glimmer/status": [colab("ready", model="other")]}, "does not have this model"),
        ({"/glimmer/status": [(500, {})]}, "Studio"),
    ],
)
def test_colab_problems_reach_the_owner(servers, monkeypatch, replies, message):
    servers.replies = replies
    with pytest.raises(ProjectError, match=message):
        make_ready(servers, "glimmer", monkeypatch)


def test_no_colab_at_all_is_told_apart_from_other_problems(servers, monkeypatch):
    servers.replies = {
        "/glimmer/status": [colab("off"), colab("off", error="Your Colab units are used up.")], "/glimmer/start": [colab("starting")],
    }
    with pytest.raises(models.ColabGone, match="used up"):
        make_ready(servers, "glimmer", monkeypatch)


@pytest.mark.parametrize(
    ("replies", "reason"),
    [
        ({"/glimmer/status": [colab("ready", out_of_units=True)]}, "units are used up"),
        ({"/glimmer/status": [colab("off", error="Google took the Colab machine away.")]}, "took the Colab machine away"),
        ({"/glimmer/status": [colab("ready")], "/glimmer/v1/models": [(502, {})]}, "does not answer any more"),
        ({"/glimmer/status": [(500, {})]}, "Studio"),
        ({"/glimmer/status": [colab("ready")], "/glimmer/v1/models": [(200, {})]}, None),
    ],
)
def test_why_colab_is_gone(servers, replies, reason):
    servers.replies = replies
    choice = models.Models("qwen4-35b-a3b-custom", servers.url, servers.url)
    why = choice.why_gone("glimmer")
    assert reason in why if reason else why == ""
    assert choice.why_gone("qwen4-35b-a3b-custom") == ""
    assert choice.home == ("qwen4-35b-a3b-custom", "Qwen4 35B")
    assert models.Models("", servers.url, servers.url).home is None


def test_a_home_server_that_is_gone_after_a_failure_is_explained(servers):
    choice = models.Models("qwen", servers.url, servers.url)
    servers.replies = {"/v1/models": [LOADED]}
    assert choice.explain_failure("qwen", "too long") == "too long"
    servers.replies = {"/v1/models": [(502, {})]}
    assert "went down" in choice.explain_failure("qwen", "error 520")
    assert choice.explain_failure("glimmer", "error 520") == "error 520"


def test_waiting_for_colab_ends_when_the_task_is_stopped(servers, monkeypatch):
    servers.replies = {"/glimmer/status": [colab("starting")]}
    stopped = threading.Event()
    threading.Timer(0.1, stopped.set).start()
    make_ready(servers, "glimmer", monkeypatch, stopped)


LOADED = (200, {"data": [{"id": "qwen", "status": {"value": "loaded"}}]})


def test_the_home_model_is_loaded_when_needed(servers, monkeypatch):
    servers.replies = {"/v1/models": [LOADED]}
    assert make_ready(servers, "qwen", monkeypatch) == []
    servers.replies = {"/v1/models": [(200, {"data": []}), LOADED], "/home-model/load": [(200, {"status": "started"})]}
    assert make_ready(servers, "qwen", monkeypatch) == ["Loading the model on your home machine"]
    servers.replies = {"/v1/models": [(200, {"data": [{"id": "qwen", "status": {"value": "unloaded"}}]})], "/home-model/load": [(502, {})]}
    with pytest.raises(ProjectError, match="home machine is not answering"):
        make_ready(servers, "qwen", monkeypatch)


# Setting it up.


def test_the_reviewed_opencode_release_is_used():
    releases = Path(__file__).resolve().parents[1] / "installers/lib/opencode-release.tsv"
    for machine in ("x86_64", "aarch64", "arm64"):
        url, digest = setup.opencode_release(releases, machine)
        assert url.startswith("https://github.com/anomalyco/opencode/releases/download/v") and len(digest) == 64
    with pytest.raises(ProjectError):
        setup.opencode_release(releases, "riscv64")


def test_the_sandbox_is_built_again_only_when_its_recipe_changes(tmp_path, monkeypatch):
    (tmp_path / "Dockerfile").write_text("FROM x\n")
    releases = Path(__file__).resolve().parents[1] / "installers/lib/opencode-release.tsv"
    built = {"label": "", "count": 0}

    def run(command, **_options):
        if command[1] == "build":
            built["label"] = command[command.index("--label") + 1].split("=")[1]
            built["count"] += 1
        return subprocess.CompletedProcess(command, 0, built["label"] + "\n", "")

    monkeypatch.setattr(setup.subprocess, "run", run)
    for _ in range(2):
        setup.build_image(tmp_path, releases, lambda note: None)
    assert built["count"] == 1
    (tmp_path / "Dockerfile").write_text("FROM y\n")
    setup.build_image(tmp_path, releases, lambda note: None)
    assert built["count"] == 2


def test_it_is_off_until_the_extension_is_on(tmp_path):
    with pytest.raises(ProjectError, match="not switched on"):
        setup.create(tmp_path, tmp_path, {}, tmp_path)
