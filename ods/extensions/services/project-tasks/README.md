# Project Tasks

Give a model a task in one of your projects. It makes a plan that you approve, works on a copy step by step, and shows you
what it changed. Orvyn runs the project's own checks itself, before and after. You decide whether the result is added.

## Work on a project
1. Open **Projects**, or press **+** beside a project under **Project tasks** in the sidebar.
   For something new, choose **New project…** in the list of projects: an empty one, or a copy from GitHub.
2. Say what should be different when it is done. Choose the project, the model, and how to work:
   - **Plan first** for anything larger. You get a plan before anything is changed.
   - **Do it now** for small changes and questions.
3. Read the plan. Press **Go ahead**, change it yourself, or say below it what should be different.
4. Watch it, or leave it alone. The sidebar shows a spinning ring while it works, and a dot when it needs you.
5. Read what it says, and look at the changes and checks beside it. Then **Add to** the project, ask for more, or discard it.

### What you see
The conversation is in the middle, and the work stands beside it:

| Beside the conversation | What it shows |
|---|---|
| **Live** | Each step as it happens: code that is written, files that are read, what commands print. It holds still once you look into it; **Now** follows the work again |
| **Replay** | The same after the work. Press play, or drag along the line of marks. Each mark is a step, larger edits are taller, and red ones failed |
| **Changes** | Every changed file. While it works: the edits so far |
| **Checks**, **Plan** | What Orvyn's own checks said, and how far the plan is |

Press a file, a command or a file name in the conversation to see it there. Choose at the top how much the conversation
tells, or press `Ctrl+O` for the next view:

- **Focus**: only what you asked for and what came of it.
- **Normal**: everything that was said, with the work in between in a few words.
- **Verbose**: every step, with its thoughts and its output.

Under **Aa** you choose the colour of your light, the text size and the line width. These choices are kept in your browser.

Under **Notes for** the project, write what every task there should know, and how the work is checked if Orvyn does not find
out by itself. `AGENTS.md` or `CLAUDE.md` in the project is read too.

## How it works
1. **Copy.** The project is copied as it is now, with changes you have not committed. Everything that git ignores stays
   out, and so do files with secrets such as `.env` and private keys.
2. **Model.** The task uses the model you picked, by name. Muse Glimmer is started on Google Colab when it is off. When
   Google has no L4, the next free GPU is used, mostly a T4, which is slower. The model at home is loaded when it is not
   running. When Colab cannot go on, because your units are used up, there is no GPU or Google took the machine away, the
   model at home takes over in the middle of the task: the copy, the plan and the conversation stay.
3. **Before.** While the model gets ready, Orvyn installs the packages and runs the project's checks. So it knows what
   failed before the task.
4. **Plan.** The model can only read now. Its plan is a list of steps.
5. **Work.** [OpenCode](https://opencode.ai) works in a sandbox: a container that sees the copy and nothing else. Each step
   is a new conversation that knows the task, the plan and what is done, so a long task does not wear the model out.
6. **Check.** After each step Orvyn runs the checks. What passed before and fails now goes back to the model, twice at
   most. If it still fails, the plan stops there and tells you.
7. **Last look.** After a plan with several steps, a new conversation compares the result with what you asked for, and
   repairs what is missing.
8. **Add.** Adding makes all changes in your project, or none when you edited the same places meanwhile. It does not
   commit. Undo takes them out again. The newest 10 added tasks can be undone.

When the model's server fails, the task tries again for a short time, then ends and says so. The copy, the plan and the
conversation are kept: press **Continue the plan**, also with another model.

### Which checks
| Project | Packages | Checks |
|---|---|---|
| `package.json` | npm, pnpm or yarn, by its lockfile | the scripts `typecheck`, `lint`, `test` and `build` |
| `pyproject.toml`, `requirements.txt` or `setup.py` | uv | pytest, when there are tests |
| `Makefile` only | | `make test` |

Files that a check writes, such as reports or a build, do not become part of the task.

Tasks are done one at a time. The task's files are in `data/project-tasks/`.

## The sandbox
The model can run any command there. It has no keys, no access to Docker, and one network on which only the gateway in
`gateway/` answers. Through it a task can use the models it is allowed to use, and open HTTPS connections to public
addresses, for example to install packages. This server's own services, the home network and the cloud's internal addresses
are refused. What a model leaves in its copy is never run outside: git looks at it with settings that the model cannot reach.

A task can send what is in the copy to the internet, like any coding tool with internet access.

## Set up
1. Needs `litellm`. Muse Glimmer also needs Studio, see [its README](../upscayl/README.md).
2. Rename `compose.yaml.disabled` to `compose.yaml` if it has that name, and start `project-task-gateway`.
3. Restart the host agent. The sandbox image is built when the first task starts, which takes a few minutes once.

| Setting in `.env` | Default | Meaning |
|---|---|---|
| `PROJECT_TASK_FOLDER` | your home folder | The folder whose sub-folders are your projects |
| `PROJECT_TASK_MINUTES` | `60` | The most that one step, plan or answer may take. One check gets 10 minutes |
| `PROJECT_TASK_MEMORY`, `PROJECT_TASK_CPUS` | `4g`, `2` | What the sandbox may use |
| `PROJECT_TASK_MODELS` | the chat models | The models a task may use, by their LiteLLM names, with commas |

A folder counts as a project when it has a `.git` folder or a file such as `package.json`, `pyproject.toml` or `index.html`.
A copy may have at most 20,000 files and 500 MB. List data and build folders in `.gitignore` to keep them out.

## What is kept of each step
`steps.jsonl` has one line for each step. An edit is kept as a patch of up to 40,000 characters, a thought of up to 4,000,
and what a command printed or a search found of up to 6,000. What was read is not kept: the page asks for the file as it is
in the copy now (`/file?path=`). No link in the copy is followed for that, because a model could point one at any file of this
server. Tasks from before this was kept show their files as they are now.

## Where the code is
- `bin/project_tasks/`: the tasks themselves, inside the host agent (`/v1/project-tasks`). `plans.py` has what the model is
  told, `checks.py` how a project is checked, and `turns.py` the order of it all
- `extensions/services/dashboard-api/routers/project_tasks.py`: the dashboard's `/api/project-tasks`
- `extensions/services/dashboard/src/components/tasks/`: the Projects page. `thread/` is the conversation, `bench/` what stands
  beside it, and `src/lib/taskStory.js` decides what each view tells
- Tests: `tests/test_project_tasks_*.py` and `tests/` here
