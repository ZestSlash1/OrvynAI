"""The life of a project task, with stand-ins for Docker, OpenCode and the models."""

from __future__ import annotations

import http.server
import json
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
if "break" in prompt:
    say(type="error", error={"name": "APIError", "data": {"message": "the model gave up"}}); sys.exit(1)
if "empty" in prompt:
    say(type="step_start", part={}); say(type="step_finish", part={"reason": "stop"}); sys.exit(0)
if "crash" in prompt:
    print("out of disk"); sys.exit(3)
if "change" in prompt:
    (work / "app.js").write_text(prompt)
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

    def keep_awake(self, model):
        self.asked.append(f"keep {model}")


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

        def command(task_id, folder, model, session, limits):
            return [sys.executable, str(fake), str(folder / "work"), session]

        def remove(task_id):
            self.removed.append(task_id)
            if self.tasks._running and self.tasks._running.process:
                self.tasks._running.process.kill()

        monkeypatch.setattr(sandbox, "container_command", command)
        monkeypatch.setattr(sandbox, "remove_container", remove)
        monkeypatch.setattr(sandbox, "leftover_tasks", lambda: self.leftover)
        self.tasks = self.open()

    def open(self, **options):
        tasks = service.ProjectTasks(self.data, [Root("server", self.project.parent)], self.models, **options)
        self.tasks = tasks
        tasks.start()
        return tasks

    def create(self, prompt="change it"):
        return self.tasks.create("server/site", prompt, "glimmer", "Muse Glimmer")["id"]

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
     ("empty", "The model sent back an empty answer. Its server may be overloaded. Try again, or choose another model.")],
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
    def ask(method, path, body=None, **query):
        return routes.answer(rig.tasks, method, f"/v1/project-tasks{path}", query, body or {})

    assert ask("GET", "/projects")[1]["projects"][0]["id"] == "server/site"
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
    assert ask("POST", f"/{task_id}/add")[1]["task"]["state"] == "added"
    assert ask("POST", f"/{task_id}/ask", {"prompt": "x", "model": "m", "modelName": "M"})[0] == 409
    assert ask("POST", f"/{task_id}/undo")[1]["task"]["state"] == "review"
    assert ask("POST", f"/{task_id}/discard") == (200, {"task": None})
    for path in (f"/{task_id}", "/../../etc/passwd", "/nope/changes", f"/{task_id}/changes/x"):
        assert ask("GET", path)[0] == 404
    for path in ("/nope/add", f"/{task_id}/explode", "/a/b/c"):
        assert ask("POST", path)[0] == 404


# What the sandbox is allowed.


def test_the_sandbox_has_no_way_out_but_the_gateway(tmp_path):
    command = sandbox.container_command("20261223-0123abcd", tmp_path, "glimmer", "ses_1", sandbox.Limits())
    text = " ".join(command)
    assert "--network ods-project-tasks" in text and "--cap-drop ALL" in text and "--read-only" in text
    assert "--security-opt no-new-privileges" in text and "--privileged" not in text and "docker.sock" not in text
    volumes = [command[index + 1] for index, part in enumerate(command) if part == "--volume"]
    assert volumes == [
        f"{tmp_path}/work:/work", f"{tmp_path}/home:/home/task", f"{tmp_path}/home/.config/opencode:/home/task/.config/opencode:ro"]
    assert command[-2:] == ["--session", "ses_1"]
    assert "--session" not in sandbox.container_command("20261223-0123abcd", tmp_path, "glimmer", "", sandbox.Limits())


def test_opencode_gets_the_model_and_no_key(tmp_path):
    sandbox.prepare_home(tmp_path, "glimmer", "Muse Glimmer")
    settings = json.loads((tmp_path / ".config/opencode/opencode.json").read_text())
    assert settings["provider"]["orvyn"]["options"] == {"baseURL": "http://gateway:4000/v1", "apiKey": "none", "timeout": False}
    assert list(settings["provider"]["orvyn"]["models"]) == ["glimmer"]
    assert settings["permission"]["doom_loop"] == settings["permission"]["question"] == "deny"
    assert "/work" in (tmp_path / ".config/opencode/AGENTS.md").read_text()


@pytest.mark.parametrize(
    ("tool", "asked", "target"),
    [("read", {"filePath": "/work/src/a.js"}, "src/a.js"), ("grep", {"pattern": "TODO", "path": ""}, "TODO"),
     ("todowrite", {"todos": [{"status": "completed"}, {"status": "pending"}]}, "1 of 2 done"), ("odd", {}, "")],
)
def test_steps_say_what_they_were_about(tool, asked, target):
    step = sandbox.read_step({"type": "tool_use", "part": {"tool": tool, "state": {"status": "completed", "input": asked}}})
    assert step["target"] == target and step["ok"]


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
