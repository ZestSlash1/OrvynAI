"""How a project's own checks are found, and what a model is told at each point."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bin"))

from project_tasks import plans  # noqa: E402
from project_tasks.checks import Check, Result, changes_packages, how_to_check, merge  # noqa: E402


def project(folder: Path, **files: str) -> Path:
    for name, text in files.items():
        path = folder / name.replace("__", "/").replace("_dot_", ".")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return folder


def package(**values) -> str:
    return json.dumps(values)


def test_a_node_project(tmp_path):
    scripts = {"test": "vitest run", "build": "vite build", "lint": "eslint .", "dev": "vite", "tsc": "tsc --noEmit"}
    project(tmp_path, package_dot_json=package(scripts=scripts, devDependencies={"vite": "8"}))
    found = how_to_check(tmp_path)
    assert found.install.startswith("npm install --no-package-lock")  # so that it does not add a lockfile to the project
    assert found.checks == [
        Check("Types", "npm run tsc"), Check("Linter", "npm run lint"), Check("Tests", "npm run test"), Check("Build", "npm run build")]
    assert found.in_order()[0] == Check("Packages", found.install)


@pytest.mark.parametrize(
    ("lockfile", "install", "test"),
    [("pnpm-lock.yaml", "pnpm install --frozen-lockfile", "pnpm run test"), ("yarn.lock", "yarn install --frozen-lockfile", "yarn run test"),
     ("package-lock.json", "npm ci --no-audit --no-fund", "npm run test")],
)
def test_the_projects_own_package_manager_is_used(tmp_path, lockfile, install, test):
    (tmp_path / "package.json").write_text(package(scripts={"test": "jest"}, dependencies={"jest": "30"}))
    (tmp_path / lockfile).write_text("")
    assert how_to_check(tmp_path) == (install, [Check("Tests", test)])


@pytest.mark.parametrize("text", ["not json", "[]", package(scripts="x"), package(scripts={"test": 'echo "Error: no test specified" && exit 1'})])
def test_a_package_json_without_checks_or_with_nonsense(tmp_path, text):
    (tmp_path / "package.json").write_text(text)
    assert how_to_check(tmp_path) == ("", [])


def test_python_projects(tmp_path):
    tools_only = project(tmp_path / "a", requirements_dot_txt="flask", pyproject_dot_toml="[tool.ruff]\n", tests__test_x_dot_py="")
    found = how_to_check(tools_only)
    assert found.install.endswith("-r requirements.txt pytest") and found.checks == [Check("Tests", ".venv/bin/python -m pytest -q")]
    installable = project(tmp_path / "b", pyproject_dot_toml="[project]\nname='x'\n")
    assert how_to_check(installable).install.endswith("-e . pytest") and how_to_check(installable).checks == []
    locked = project(tmp_path / "c", pyproject_dot_toml="[project]\n", uv_dot_lock="", conftest_dot_py="")
    assert how_to_check(locked) == ("uv sync", [Check("Tests", "uv run --with pytest pytest -q")])


def test_both_languages_a_makefile_and_nothing(tmp_path):
    both = project(tmp_path / "a", package_dot_json=package(scripts={"build": "x"}, dependencies={"y": "1"}), requirements_dot_txt="", tests__a="")
    found = how_to_check(both)
    assert found.install.count(" && ") == 2 and [check.name for check in found.checks] == ["Build", "Tests"]
    assert how_to_check(project(tmp_path / "b", Makefile="lint:\n\ttrue\ntest: lint\n\ttrue\n")).checks == [Check("Tests", "make test")]
    assert how_to_check(project(tmp_path / "c", index_dot_html="<p>")) == ("", [])


def test_the_owners_commands_replace_what_was_found(tmp_path):
    (tmp_path / "package.json").write_text(package(scripts={"test": "x"}, dependencies={"y": "1"}))
    found = how_to_check(tmp_path, "# quick ones\n npm run quick \n\nmake smoke")
    assert found.checks == [Check("npm run quick", "npm run quick"), Check("make smoke", "make smoke")] and found.install


def test_a_check_is_broken_only_when_the_task_broke_it():
    earlier = [Result("Tests", "npm test", before="passed"), Result("Linter", "npm run lint", before="failed")]
    tests, linter, new = merge(earlier, [Check("Tests", "npm test"), Check("Linter", "npm run lint"), Check("Build", "npm run build")])
    for result in (tests, linter, new):
        assert not result.is_broken
        result.now = "failed"
    assert (tests.is_broken, linter.is_broken, new.is_broken) == (True, False, True)


def test_which_files_change_the_packages():
    assert changes_packages(["src/a.js", "web/package.json"]) and changes_packages(["uv.lock"])
    assert not changes_packages(["src/package.json.md", "README.md"])


def test_steps_are_read_from_a_plan():
    plan = """**Goal.** Pay.

**Steps**
- [ ] **Add `Cart.total()`**
  In cart.js. Its test:
      - [ ] this is not a step
* [ ] Show the total:
2. [x] Send the order
- not a step

**Choices.** None."""
    assert [step.title for step in plans.read_steps(plan)] == ["Add Cart.total()", "Show the total", "Send the order"]
    assert [step.title for step in plans.read_steps("Just do it.")] == ["Do the whole task"]
    assert plans.read_plan(f"```markdown\n{plan}\n```") == plan == plans.read_plan(f"{plan}\n")


def test_a_step_is_told_what_was_done_and_what_is_next():
    steps = [plans.Step("Add it", "done", "`Cart.total` is there."), plans.Step("Show {it}", "working"), plans.Step("Send it")]
    text = plans.step_prompt("Sell {things}", "The plan", steps, 1)
    assert "Sell {things}" in text and "Step 1, Add it: `Cart.total` is there." in text and "Send it" not in text
    assert "step 2 of 3, and only that one: Show {it}" in text and "interrupted" in text
    assert "Nothing is done yet" in plans.step_prompt("Sell", "The plan", steps, 0)


def test_what_a_model_is_told_about_the_project():
    results = [
        Result("Packages", "npm ci", before="passed"), Result("Tests", "npm test", before="passed"), Result("Linter", "npm run lint", before="failed")]
    text = plans.about_project("Prices are in cents.", results)
    assert "Prices are in cents." in text and "`npm ci` was already run" in text
    assert "- `npm test` (passes now)" in text and "- `npm run lint` (failed already" in text
    assert plans.about_project(" ", []) == ""


def test_a_repair_shows_the_end_of_what_went_wrong():
    text = plans.repair_prompt([Result("Tests", "npm test", output="x" * 9000 + "expected 2")])
    assert "$ npm test" in text and "expected 2" in text and len(text) < 6000
