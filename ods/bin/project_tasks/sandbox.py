"""Runs OpenCode on a task's copy, in a container that sees nothing else.

The container has the copy, its own home folder and one network, on which only
the project-task gateway answers (extensions/services/project-tasks). It has no
keys, no Docker access and no way to this server's other services.
"""

from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Callable, NamedTuple

IMAGE = "ods-project-task-runner:local"
NETWORK = "ods-project-tasks"
LABEL = "ods.project-task"
GATEWAY = "http://gateway:4000/v1"
PROXY = "http://gateway:3128"
CONTEXT = 131072
MAX_ANSWER = 32768
KEPT_OUTPUT = 6000
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")  # colours, which mean nothing here

INSTRUCTIONS = """\
You are working on a copy of the owner's project, in /work. When you finish, the owner looks at your changes and
decides whether to add them to the project.

- Do the whole task. Nobody can answer questions while you work, so make a sensible choice and mention it at the end.
- Read the code around a change first, and keep to its style. Change only what the task needs.
- Finish what you start: no stubs, no TODOs, no made-up data where real data belongs.
- Check your work the way this project does it: run its tests, build or linter. If it has none, run what you changed.
  Say that something works only when you saw it work.
- Files with secrets, such as .env, are not in the copy. Do not invent their contents.
- Do not commit. The owner does that.
- End with a short summary in plain words: what you changed, how you checked it, and what does not work yet, if anything.
"""


class Limits(NamedTuple):
    memory: str = "4g"
    cpus: str = "2"
    minutes: float = 60  # for one conversation with the model: a whole task, or one step of a plan
    check_minutes: float = 10
    silent_minutes: float = 20  # a slow model can write one large file for ten minutes


class Outcome(NamedTuple):
    session: str
    error: str
    summary: str


def settings_folder(home: Path) -> Path:
    return home / ".config" / "opencode"


def prepare_home(home: Path, model: str, name: str, about: str = "", read_only: bool = False) -> None:
    """Write OpenCode's settings: the model to use, what it may do, and what it should know about the project."""
    settings = {
        "$schema": "https://opencode.ai/config.json",
        "autoupdate": False,
        "share": "disabled",
        "provider": {"orvyn": {
            "npm": "@ai-sdk/openai-compatible", "name": "Orvyn",
            # The gateway adds the real key. A long prompt takes a slow model minutes, so nothing here gives up on it.
            "options": {"baseURL": GATEWAY, "apiKey": "none", "timeout": False},
            "models": {model: {"name": name, "limit": {"context": CONTEXT, "output": MAX_ANSWER}}},
        }},
        "small_model": f"orvyn/{model}",
        # The container is the boundary. Inside it, only what would hang or loop is refused.
        "permission": {"*": "allow", "question": "deny", "doom_loop": "deny", **({"edit": "deny"} if read_only else {})},
    }
    folder = settings_folder(home)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "opencode.json").write_text(json.dumps(settings, indent=1))
    (folder / "AGENTS.md").write_text("\n".join(filter(None, [INSTRUCTIONS, about])))
    (folder / ".gitignore").write_text("*\n")  # OpenCode writes this itself when it is missing, and here it cannot


def container_name(task_id: str) -> str:
    return f"ods-project-task-{task_id}"


def container_command(task_id: str, folder: Path, model: str, session: str, limits: Limits, read_only: bool = False) -> list[str]:
    """Have a model work on the copy. Read-only when it should only look."""
    return [
        *_sandbox(task_id, folder, limits, read_only),
        "opencode", "run", "--format", "json", "--auto", "--model", f"orvyn/{model}", "--title", "Project task",
        *(["--session", session] if session else []),
    ]


def check_command(task_id: str, folder: Path, limits: Limits, command: str) -> list[str]:
    """Run one of the project's own commands on the copy."""
    return [*_sandbox(task_id, folder, limits, False), "sh", "-c", command]


def _sandbox(task_id: str, folder: Path, limits: Limits, read_only: bool) -> list[str]:
    environment = {
        "HOME": "/home/task",
        "CI": "1",  # so that test programs end, instead of waiting for changes
        **{name: PROXY for name in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy")},
        **{name: "gateway,localhost,127.0.0.1" for name in ("NO_PROXY", "no_proxy")},
        "NODE_USE_ENV_PROXY": "1", "NODE_OPTIONS": "--disable-warning=UNDICI-EHPA",  # it warns that this is new, each time
        "OPENCODE_DISABLE_AUTOUPDATE": "1", "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_DISABLE_LSP_DOWNLOAD": "1",
        # For a model that runs git in its copy. The owner's own name never goes in.
        **{f"GIT_{role}_NAME": "Orvyn" for role in ("AUTHOR", "COMMITTER")},
        **{f"GIT_{role}_EMAIL": "orvyn@localhost" for role in ("AUTHOR", "COMMITTER")},
    }
    return [
        "docker", "run", "--rm", "--interactive", "--init", "--name", container_name(task_id), "--label", f"{LABEL}={task_id}",
        "--network", NETWORK, "--user", f"{os.getuid()}:{os.getgid()}",
        "--read-only", "--tmpfs", "/tmp:rw,exec,nosuid,nodev,size=2g,mode=1777",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--memory", limits.memory, "--memory-swap", limits.memory, "--cpus", limits.cpus, "--pids-limit", "1024",
        "--volume", f"{folder / 'work'}:/work{':ro' if read_only else ''}", "--volume", f"{folder / 'home'}:/home/task",
        # Read-only, so that a model cannot change its own instructions. OpenCode also skips an install into this
        # folder then, which otherwise hangs it for good when a model takes long to answer.
        "--volume", f"{settings_folder(folder / 'home')}:/home/task/.config/opencode:ro", "--workdir", "/work",
        *(part for name, value in environment.items() for part in ("--env", f"{name}={value}")),
        IMAGE, "start-task",
    ]


def read_step(event: dict[str, Any]) -> dict[str, Any] | None:
    """What to show for one event that OpenCode reports, or None."""
    part = event.get("part") or {}
    if event.get("type") == "text":
        text = str(part.get("text") or "").strip()
        return {"kind": "say", "text": text} if text else None
    if event.get("type") == "error":
        return {"kind": "problem", "text": error_text(event.get("error"))}
    if event.get("type") != "tool_use":
        return None
    state = part.get("state") or {}
    asked, tool = state.get("input") or {}, str(part.get("tool") or "")
    failed = state.get("status") == "error"
    step = {"kind": "tool", "tool": tool, "target": _target(tool, asked), "ok": not failed, "seconds": _seconds(state)}
    if tool == "bash":
        code = (state.get("metadata") or {}).get("exit")
        step |= {"ok": not failed and code in (0, None), "output": str(state.get("output") or "")[-KEPT_OUTPUT:]}
    if failed:
        step["output"] = str(state.get("error") or "")[-KEPT_OUTPUT:]
    return step


def _target(tool: str, asked: dict[str, Any]) -> str:
    if tool == "todowrite":
        items = asked.get("todos") or []
        done = sum(item.get("status") == "completed" for item in items if isinstance(item, dict))
        return f"{done} of {len(items)} done"
    for name in ("command", "filePath", "path", "pattern", "url", "query", "description"):
        if asked.get(name):
            return str(asked[name]).removeprefix("/work/")[:2000]
    return ""


def _seconds(state: dict[str, Any]) -> float:
    time_used = state.get("time") or {}
    return round(max(0, (time_used.get("end") or 0) - (time_used.get("start") or 0)) / 1000, 1)


def error_text(error: Any) -> str:
    if isinstance(error, dict):
        error = (error.get("data") or {}).get("message") or error.get("message") or error.get("name")
    return str(error or "OpenCode stopped without saying why.")[:1000]


class Run:
    """One turn of a task: OpenCode works until it is done, stopped or out of time."""

    def __init__(self, command: list[str], task_id: str, limits: Limits, report: Callable[[dict[str, Any]], None]) -> None:
        self._command, self._task_id, self._limits, self._report = command, task_id, limits, report
        self.process: subprocess.Popen[str] | None = None
        self._stopped = threading.Event()
        self._heard = time.monotonic()
        self._why = ""

    def stop(self, why: str = "Stopped.") -> None:
        if not self._stopped.is_set():
            self._why = why
            self._stopped.set()
            remove_container(self._task_id)

    def follow(self, prompt: str) -> Outcome:
        session, summary, error, did_anything = "", "", "", False
        process = self.process = subprocess.Popen(
            self._command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
        )
        watcher = threading.Thread(target=self._watch, args=(process,), daemon=True)
        watcher.start()
        process.stdin.write(prompt)
        process.stdin.close()
        other = ""
        for line in process.stdout:
            self._heard = time.monotonic()
            try:
                event = json.loads(line)
            except ValueError:
                other = line.strip() or other
                continue
            session = event.get("sessionID") or session
            step = read_step(event)
            if step:
                did_anything = True
                self._report(step)
                summary = step["text"] if step["kind"] == "say" else summary
                error = step["text"] if step["kind"] == "problem" else error
        code = process.wait()
        if self._stopped.is_set():
            error = self._why
        elif code and not error:
            error = _exit_text(code, other)
        elif not did_anything:
            # An overloaded model server can end its answer before it began. OpenCode takes that for being done.
            error = "The model sent back an empty answer. Its server may be overloaded. Try again, or choose another model."
        return Outcome(session, error, summary)

    def _watch(self, process: subprocess.Popen[str]) -> None:
        started = time.monotonic()
        while process.poll() is None:
            if self._stopped.wait(1):
                # Again, because it may have been stopped just before the container existed.
                remove_container(self._task_id)
                time.sleep(1)
                continue
            now = time.monotonic()
            if now - started > self._limits.minutes * 60:
                self.stop(f"Stopped after {self._limits.minutes:.0f} minutes, which is the most a task may take.")
            elif now - self._heard > self._limits.silent_minutes * 60:
                self.stop(f"Stopped because the model did not answer for {self._limits.silent_minutes:.0f} minutes.")


def _exit_text(code: int, last_line: str) -> str:
    if code == 128 + signal.SIGKILL:
        return "The sandbox ran out of memory."
    return f"The sandbox stopped (code {code}): {last_line[:400] or 'no details were given'}"


def run_command(command: list[str], task_id: str, minutes: float, stopped: threading.Event) -> tuple[bool, str]:
    """Run a command to its end. Returns whether it went well, and the end of what it printed."""
    process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    printed: list[bytes] = [b""]
    reader = threading.Thread(target=_keep_the_end, args=(process, printed), daemon=True)
    reader.start()
    deadline, note = time.monotonic() + minutes * 60, ""
    while reader.is_alive():
        reader.join(0.5)
        if stopped.is_set() or time.monotonic() > deadline:
            note = "" if stopped.is_set() else f"\nStopped after {minutes:g} minutes, which is the most a check may take."
            remove_container(task_id)
    return process.wait() == 0 and not note, ANSI.sub("", printed[0].decode("utf-8", "replace")).strip()[-KEPT_OUTPUT:] + note


def _keep_the_end(process: subprocess.Popen[bytes], printed: list[bytes]) -> None:
    # A command can print without end, so only the last part is ever kept.
    while piece := process.stdout.read1(65536):
        printed[0] = (printed[0] + piece)[-4 * KEPT_OUTPUT:]


def remove_container(task_id: str) -> None:
    # It may have ended by itself just now, and then there is nothing to remove.
    subprocess.run(["docker", "rm", "--force", container_name(task_id)], capture_output=True, timeout=60)


def leftover_tasks() -> list[str]:
    """Tasks whose containers outlived the program that started them."""
    listed = subprocess.run(
        ["docker", "ps", "--all", "--filter", f"label={LABEL}", "--format", f'{{{{.Label "{LABEL}"}}}}'],
        capture_output=True, text=True, check=True, timeout=60,
    )
    return listed.stdout.split()
