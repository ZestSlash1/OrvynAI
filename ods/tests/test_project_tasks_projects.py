"""Copying a project for a task, and moving the task's changes back."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))

from project_tasks import projects  # noqa: E402
from project_tasks.projects import Copy, ProjectError, Root, add_to_project, find_project, is_secret, list_projects, remove_from_project  # noqa: E402


def write(folder: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_text(text)
    return folder


def git(folder: Path, *arguments: str) -> str:
    identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
    return subprocess.run(["git", *identity, *arguments], cwd=folder, check=True, capture_output=True, text=True).stdout


FILES = {
    "package.json": "{}\n", "src/app.js": "one\ntwo\nthree\n", "README.md": "Hello\n",
    ".env": "TOKEN=secret\n", ".env.example": "TOKEN=\n", "node_modules/left-pad/index.js": "x\n",
}


@pytest.fixture(params=["git", "plain folder"])
def project(tmp_path, request):
    folder = write(tmp_path / "home" / "site", FILES)
    if request.param == "git":
        (folder / ".gitignore").write_text(".env\nnode_modules\nbuild\n")
        git(folder, "init", "--quiet")
        git(folder, "add", ".")
        git(folder, "commit", "--quiet", "-m", "first")
        # Work that is not committed yet belongs to the project too.
        (folder / "README.md").write_text("Hello, not committed\n")
        (folder / "new.txt").write_text("not added yet\n")
    return folder


@pytest.fixture
def copy(project, tmp_path):
    made = Copy(tmp_path / "task")
    made.left_out = made.create(project)
    return made


def test_the_copy_has_the_project_as_it_is_now_without_secrets_and_packages(project, copy):
    copied = {str(path.relative_to(copy.work)) for path in copy.work.rglob("*") if path.is_file()}
    assert {"package.json", "src/app.js", "README.md", ".env.example"} <= copied
    assert not {path for path in copied if path == ".env" or path.startswith(("node_modules", ".git/"))}
    assert (copy.work / "README.md").read_text() == (project / "README.md").read_text()
    assert ("new.txt" in copied) == (project / "new.txt").exists()
    assert copy.changes() == []


def test_left_out_secrets_are_named(tmp_path):
    folder = write(tmp_path / "site", FILES | {"certs/server.key": "k", "keys/.ssh/config": "c"})
    assert Copy(tmp_path / "task").create(folder) == [".env", "certs/server.key", "keys/.ssh/config"]


@pytest.mark.parametrize(
    ("path", "secret"),
    [(".env", True), ("api/.env.production", True), (".env.example", False), ("a/id_ed25519", True), ("tls/site.pem", True),
     (".ssh/config", True), ("src/environment.ts", False), ("docs/keys.md", False), (".npmrc", True)],
)
def test_is_secret(path, secret):
    assert is_secret(path) is secret


def test_changes_are_listed_and_added_to_the_project(project, copy):
    write(copy.work, {"src/app.js": "one\n2\nthree\n", "src/fresh.js": "new\n", "node_modules/x/index.js": "installed\n"})
    (copy.work / ".env.example").unlink()
    changes = {change.path: change for change in copy.changes()}
    assert {path: (change.status, change.additions, change.deletions) for path, change in changes.items()} == {
        "src/app.js": ("M", 1, 1), "src/fresh.js": ("A", 1, 0), ".env.example": ("D", 0, 1)}
    assert "+2" in changes["src/app.js"].patch and changes["src/app.js"].patch.startswith("diff --git ")

    before = (project / "README.md").read_text()
    patch = copy.patch()
    add_to_project(project, patch)
    assert (project / "src/app.js").read_text() == "one\n2\nthree\n"
    assert (project / "src/fresh.js").read_text() == "new\n"
    assert not (project / ".env.example").exists()
    assert (project / ".env").read_text() == "TOKEN=secret\n"
    assert (project / "README.md").read_text() == before

    remove_from_project(project, patch)
    assert (project / "src/app.js").read_text() == "one\ntwo\nthree\n"
    assert (project / ".env.example").exists() and not (project / "src/fresh.js").exists()


def test_binary_files_and_unusual_names_survive(project, copy):
    picture = bytes(range(256)) * 8
    (copy.work / "logo.png").write_bytes(picture)
    write(copy.work, {"naïve file.txt": "ü\n", 'quote".txt': "q\n"})
    assert {change.path for change in copy.changes()} == {"logo.png", "naïve file.txt", 'quote".txt'}
    add_to_project(project, copy.patch())
    assert (project / "logo.png").read_bytes() == picture
    assert (project / "naïve file.txt").read_text() == "ü\n" and (project / 'quote".txt').exists()


def test_your_own_edits_elsewhere_are_kept(project, copy):
    write(copy.work, {"src/app.js": "one\n2\nthree\n"})
    write(project, {"package.json": '{"mine": true}\n'})
    add_to_project(project, copy.patch())
    assert (project / "package.json").read_text() == '{"mine": true}\n'


def test_a_conflict_adds_nothing_and_names_the_files(project, copy):
    write(copy.work, {"src/app.js": "one\n2\nthree\n", "src/fresh.js": "new\n", "package.json": '{"a": 1}\n'})
    write(project, {"src/app.js": "one\nmine\nthree\n", "src/fresh.js": "mine\n"})
    with pytest.raises(ProjectError, match="nothing was added") as refused:
        add_to_project(project, copy.patch())
    assert "src/app.js" in str(refused.value) and "src/fresh.js" in str(refused.value)
    assert (project / "src/app.js").read_text() == "one\nmine\nthree\n"
    assert (project / "package.json").read_text() == "{}\n"


def test_undo_never_overwrites_later_work(project, copy):
    write(copy.work, {"src/app.js": "one\n2\nthree\n"})
    patch = copy.patch()
    add_to_project(project, patch)
    write(project, {"src/app.js": "one\nlater\nthree\n"})
    with pytest.raises(ProjectError, match="nothing was undone"):
        remove_from_project(project, patch)
    assert (project / "src/app.js").read_text() == "one\nlater\nthree\n"


def test_one_file_can_be_read(copy, monkeypatch):
    assert copy.read("src/app.js") == {"path": "src/app.js", "text": "one\ntwo\nthree\n", "cut": False}
    monkeypatch.setattr(projects, "MAX_SHOWN_FILE", 5)
    assert copy.read("src/app.js") == {"path": "src/app.js", "text": "one\nt", "cut": True}
    (copy.work / "photo.png").write_bytes(b"\x89PNG\0")
    with pytest.raises(ProjectError, match="not text"):
        copy.read("photo.png")


@pytest.mark.parametrize("path", [
    "nope.js", "src", "", ".", "..", "../base.git/HEAD", "src/../package.json", "/etc/hostname", "src//app.js", "secret.txt", "away/HEAD", "pipe"])
def test_reading_never_leaves_the_copy(copy, path):
    """A model can put a link in its copy. What it points to stays out of reach."""
    (copy.work / "secret.txt").symlink_to("/etc/hostname")
    (copy.work / "away").symlink_to(copy.work.parent / "base.git")
    os.mkfifo(copy.work / "pipe")
    before = len(os.listdir("/dev/fd"))
    with pytest.raises(LookupError):
        copy.read(path)
    assert len(os.listdir("/dev/fd")) == before  # nothing is left open in a program that runs for weeks


def test_nothing_from_the_copy_is_executed_here(copy, tmp_path):
    """A model may write anything into its copy. Looking at it must not run it."""
    trap = tmp_path / "trapped"
    script = write(tmp_path, {"trap.sh": f"#!/bin/sh\ntouch {trap}\n"}) / "trap.sh"
    script.chmod(0o755)
    for repository in (copy.work, copy.work / "inner"):
        repository.mkdir(exist_ok=True)
        git(repository, "init", "--quiet")
        write(repository, {"file.txt": "x\n", ".gitattributes": "* filter=trap diff=trap merge=trap\n"})
        git(repository, "add", ".")
        git(repository, "commit", "--quiet", "-m", "x")
        write(repository, {"file.txt": "changed\n"})
        for setting in ("core.fsmonitor", "core.pager", "core.sshCommand", "filter.trap.clean", "filter.trap.smudge",
                        "diff.trap.command", "diff.trap.textconv", "diff.external"):
            git(repository, "config", setting, str(script))
        hook = repository / ".git" / "hooks" / "post-index-change"
        hook.parent.mkdir(exist_ok=True)
        hook.write_text(script.read_text())
        hook.chmod(0o755)
    trap.unlink(missing_ok=True)
    for _ in range(2):  # the second look finds what the first one recorded
        copy.changes()
        copy.patch()
    assert not trap.exists()


@pytest.mark.parametrize("path", ["../outside.txt", "/tmp/outside.txt", ".git/hooks/post-commit"])
def test_changes_can_only_land_inside_the_project(project, path):
    patch = f"diff --git a/{path} b/{path}\nnew file mode 100755\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1 @@\n+x\n".encode()
    with pytest.raises(ProjectError):
        add_to_project(project, patch)
    assert not (project.parent / "outside.txt").exists() and not (project / ".git/hooks/post-commit").exists()


def test_changes_do_not_follow_links_out_of_the_project(project, copy, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (copy.work / "link").symlink_to(outside)
    add_to_project(project, copy.patch())
    assert (project / "link").is_symlink()
    patch = b"diff --git a/link/x b/link/x\nnew file mode 100644\n--- /dev/null\n+++ b/link/x\n@@ -0,0 +1 @@\n+x\n"
    with pytest.raises(ProjectError):
        add_to_project(project, patch)
    assert list(outside.iterdir()) == []


def test_a_project_inside_another_repository_gets_its_own_changes(tmp_path):
    outer = write(tmp_path / "outer", {"a.txt": "a\n"})
    git(outer, "init", "--quiet")
    inner = write(outer / "site", {"package.json": "{}\n"})
    made = Copy(tmp_path / "task")
    made.create(inner)
    write(made.work, {"package.json": '{"b": 1}\n'})
    add_to_project(inner, made.patch())
    assert (inner / "package.json").read_text() == '{"b": 1}\n'


def test_a_huge_project_is_refused_with_advice(project, tmp_path, monkeypatch):
    monkeypatch.setattr(projects, "MAX_FILES", 2)
    with pytest.raises(ProjectError, match="gitignore"):
        Copy(tmp_path / "big").create(project)


def test_only_projects_are_listed_and_found(tmp_path):
    home = tmp_path / "home"
    write(home, {"site/package.json": "{}", "photos/a.jpg": "x", ".hidden/package.json": "{}", "tool/pyproject.toml": ""})
    (home / "alias").symlink_to(home / "site")
    roots = [Root("server", home), Root("uploads", tmp_path / "missing")]
    assert [project["id"] for project in list_projects(roots)] == ["server/site", "server/tool"]
    assert find_project(roots, "server/site") == home / "site"
    for wrong in ("server/photos", "server/../home", "server/", "other/site", "server/site/../../x", "server/alias", ""):
        with pytest.raises(ProjectError):
            find_project(roots, wrong)


def test_a_new_project_is_empty_or_comes_from_a_repository(tmp_path, monkeypatch):
    root = projects.Root("server", tmp_path)
    assert projects.create_project(root, "My shop 2.0") == "server/My shop 2.0"
    assert projects.is_project(tmp_path / "My shop 2.0") and projects.find_project([root], "server/My shop 2.0")
    with pytest.raises(projects.ProjectError, match="already something"):
        projects.create_project(root, "My shop 2.0")
    asked, problems = [], [b"fatal: could not read Username for 'https://github.com'", b"fatal: disk full"]

    def run(command, **options):
        asked.append((command, options["env"]["GIT_TERMINAL_PROMPT"]))
        return subprocess.CompletedProcess(command, 128, b"", problems.pop(0))

    monkeypatch.setattr(projects.subprocess, "run", run)
    for message in ("private", "disk full"):
        with pytest.raises(projects.ProjectError, match=message):
            projects.create_project(root, "other", "https://github.com/a/b")
    assert asked[0][0][-3:] == ["--", "https://github.com/a/b", str(tmp_path / "other")] and asked[0][1] == "0"


@pytest.mark.parametrize("name", ["", "../up", "a/b", ".hidden", "-x", "a" * 81, "dot.", "new\nline"])
def test_a_project_name_cannot_lead_anywhere_else(tmp_path, name):
    with pytest.raises(projects.ProjectError, match="for the name"):
        projects.create_project(projects.Root("server", tmp_path), name)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("address", ["ext::sh -c id", "file:///etc", "git@github.com:a/b", "http://a/b", "--upload-pack=x"])
def test_only_https_repositories_are_copied(tmp_path, address):
    with pytest.raises(projects.ProjectError, match="must begin with https"):
        projects.create_project(projects.Root("server", tmp_path), "x", address)
