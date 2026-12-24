"""What Orvyn tells a model at each point of a task, and how it reads a plan.

A large task goes better in small steps. The model first reads the project and
writes a plan, the owner changes or approves it, and each step is then done in
a conversation of its own, so that the last step gets as much attention as the
first. That way a small model can finish a large task too.
"""

from __future__ import annotations

import re
from typing import Iterable, NamedTuple

from .checks import PACKAGES, Result

MAX_STEPS = 12
SHOWN_OUTPUT = 4000  # of a check that failed: the end is where the reason is
SHOWN_SUMMARY = 700

_STEP = re.compile(r"^\s{0,3}(?:[-*]|\d+[.)])\s+\[[ xX]?\]\s+(.+?)\s*$", re.MULTILINE)


class Step(NamedTuple):
    title: str
    state: str = "waiting"  # then working, then done
    summary: str = ""


PLAN = """\
Make a plan for the task below. Do not carry it out: the copy is read-only for now. The owner reads your plan and may
change it. Then it is carried out one step at a time, each step by an engineer who sees the task, the plan and the code,
but not this conversation. So write down what you found out.

The task:
{task}

First read what matters: how the code around this works, how it is tested, and what is already there that can be used.
Then answer with the plan and nothing else, in this form:

**Goal.** One or two sentences: what will be different for the person who uses this.

**Steps**
- [ ] A short title for the first step
  The files to change or create, the names and behaviour that matter, and the test that proves it works.
- [ ] The next step
  The same.

**Choices.** What the task left open, and what you chose. Leave this out when there is nothing.

Rules for the steps: use as few as make sense, one for a small task and never more than {most}. Each one leaves the
project working and includes its own tests. No steps for only reading, only testing or only cleaning up.
"""

CHANGE_PLAN = """\
The owner wants your plan to be different:

{wish}

Answer with the whole plan again, changed, in the same form. The copy is still read-only.
"""

STEP = """\
You carry out one step of a plan. The task was:
{task}

The whole plan:
{plan}

{progress}
Now do step {number} of {count}, and only that one: {title}
{unfinished}
Read the code this step touches before you change it. When the plan turns out to be wrong about something, do what the
task needs and say so. Finish the step completely, with its tests: nothing is left as a stub or a TODO. End with two or
three sentences that the next engineer needs: what is there now, and what it is called.
"""

UNFINISHED = "This step was started before and interrupted. Look with `git status` and `git diff` at what is already there.\n"

TAKE_OVER = """\
The model that worked on this was cut off, and you take over from it. What it read and did so far is above, and what it
changed is in the copy. Go on from there instead of starting over. This is what was asked:

{prompt}
"""

REVIEW = """\
The work on the task below is done, by others. You are the last one to look at it before the owner does. The task was:
{task}

See everything that changed with `git status` and `git diff HEAD`, and read new files in full. Then go through the task
point by point: is it there, is it connected to the rest, and does it really work? Look for what a user would run into:
missing cases, broken neighbours, errors that are hidden, leftovers and stubs.

Repair the problems that normal use runs into, and leave far-fetched cases alone. Do not rewrite what works, and do not
change anything for the sake of style. When it is all there and works, stop looking.

End with a summary for the owner in plain words: what they have now and how to use it, how it was checked, and what does
not work yet, if anything. Do not tell the story of your review.
"""

REPAIR = """\
Orvyn ran the project's own checks after your work. This does not pass, and it did before you started:

{failures}

Find the cause and repair it in the code. Do not weaken, skip or delete a check to make it pass, unless the task itself
changed what is right; then change the check to match and say so. End with one or two sentences about what was wrong.
"""


def read_plan(answer: str) -> str:
    """The plan in a model's answer, without the code block that some put around it."""
    text = answer.strip()
    fenced = re.fullmatch(r"```(?:markdown|md)?\n(.*)\n```", text, re.DOTALL)
    return fenced.group(1).strip() if fenced else text


def read_steps(plan: str) -> list[Step]:
    """The steps of a plan, from its checklist. A plan without one is a single step."""
    titles = [_plain(title) for title in _STEP.findall(plan)]
    return [Step(title) for title in titles if title] or [Step("Do the whole task")]


def _plain(title: str) -> str:
    """A step's title without its markdown."""
    return re.sub(r"\*\*|__|`", "", title).strip().rstrip(":.")[:160]


def plan_prompt(task: str) -> str:
    return PLAN.format(task=task, most=MAX_STEPS)


def change_plan_prompt(wish: str) -> str:
    return CHANGE_PLAN.format(wish=wish)


def step_prompt(task: str, plan: str, steps: list[Step], index: int) -> str:
    done = [f"Step {number}, {step.title}: {step.summary or 'done'}" for number, step in enumerate(steps[:index], 1)]
    progress = "Already done, and in the code:\n" + "\n".join(done) + "\n" if done else "Nothing is done yet.\n"
    step = steps[index]
    return STEP.format(
        task=task, plan=plan, progress=progress, number=index + 1, count=len(steps), title=step.title,
        unfinished=UNFINISHED if step.state == "working" else "",
    )


def take_over_prompt(prompt: str) -> str:
    return TAKE_OVER.format(prompt=prompt)


def review_prompt(task: str) -> str:
    return REVIEW.format(task=task)


def repair_prompt(broken: Iterable[Result]) -> str:
    return REPAIR.format(failures="\n\n".join(f"$ {result.command}\n{result.output[-SHOWN_OUTPUT:]}" for result in broken))


def about_project(notes: str, results: list[Result]) -> str:
    """What a model should know about this project before it starts: added to its standing instructions."""
    parts = [f"## The owner's notes about this project\n\n{notes.strip()}"] if notes.strip() else []
    packages = next((result for result in results if result.name == PACKAGES), None)
    if packages:
        state = "was already run in this copy." if packages.before == "passed" else "does not work here. Find out what is missing."
        parts.append(f"## Packages\n\n`{packages.command}` {state}")
    checks = [f"- `{result.command}`{_history(result)}" for result in results if result is not packages]
    if checks:
        parts.append("## This project's checks\n\nRun these before you finish. Orvyn runs them too when you are done:\n\n" + "\n".join(checks))
    return "\n\n".join(parts)


def _history(result: Result) -> str:
    return {
        "passed": " (passes now)", "failed": " (failed already before your work: repair it only if the task is about that)",
    }.get(result.before, "")
