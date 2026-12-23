# Project Tasks

Give a model a task in one of your projects. It works on a copy, runs the project's own checks there, and shows you what
it changed. You decide whether that is added to the project.

## How it works
1. **Copy.** The project is copied as it is now, with changes you have not committed. Everything that git ignores stays
   out, and so do files with secrets such as `.env` and private keys.
2. **Model.** The task uses the model you picked, by name. Muse Glimmer is started on Google Colab when it is off, and the
   model on your home machine is loaded when it is not running.
3. **Work.** [OpenCode](https://opencode.ai) works in a sandbox: a container that sees the copy and nothing else.
4. **Look.** You see every step while it works, and all changes when it is done. You can ask for more in the same
   conversation.
   When the model's server fails, the task tries again for a minute or two, then ends and says so. The copy
   and the conversation are kept, so you can go on later or with another model.
5. **Add.** Adding makes all changes in your project, or none when you edited the same places meanwhile. It does not
   commit. Undo takes them out again. The newest 10 added tasks can be undone.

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
| `PROJECT_TASK_MINUTES` | `60` | The most one turn of a task may take |
| `PROJECT_TASK_MEMORY`, `PROJECT_TASK_CPUS` | `4g`, `2` | What the sandbox may use |
| `PROJECT_TASK_MODELS` | the chat models | The models a task may use, by their LiteLLM names, with commas |

A folder counts as a project when it has a `.git` folder or a file such as `package.json`, `pyproject.toml` or `index.html`.
A copy may have at most 20,000 files and 500 MB. List data and build folders in `.gitignore` to keep them out.

## Where the code is
- `bin/project_tasks/`: the tasks themselves, inside the host agent (`/v1/project-tasks`)
- `extensions/services/dashboard-api/routers/project_tasks.py`: the dashboard's `/api/project-tasks`
- `extensions/services/dashboard/src/components/tasks/`: the Projects page
- Tests: `tests/test_project_tasks_*.py` and `tests/` here
