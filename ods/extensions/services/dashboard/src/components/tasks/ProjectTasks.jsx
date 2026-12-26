import { useEffect, useState } from 'react'
import TaskDetail from './TaskDetail'
import TaskHome from './TaskHome'
import TaskList from './TaskList'
import { useCodingSpace } from '../../lib/codingSpace'
import { createTask } from '../../lib/projectTasks'
import { openTask, startTask, useTaskSelection } from '../../lib/taskSelection'
import './project-tasks.css'
import './thread/task-thread.css'
import './bench/task-bench.css'

const LAST_KEY = 'orvyn.last-task.v1'

function readLast() {
  try { return JSON.parse(globalThis.localStorage?.getItem(LAST_KEY)) || {} } catch { return {} }
}

function storeLast(choice) {
  try { globalThis.localStorage?.setItem(LAST_KEY, JSON.stringify(choice)) } catch { /* Private browsing: choose again next time. */ }
}

/** Hand a model a task in one of your projects, follow it, and decide what to do with the result. */
export default function ProjectTasks({ tasks, projects, models, defaultModel, error, replace, describe, addProject }) {
  const { list } = useCodingSpace()
  const selection = useTaskSelection()
  const opened = tasks.some(task => task.id === selection.id) ? selection.id : null
  const [last, setLast] = useState(readLast)
  const [wanted, setWanted] = useState(selection.project || last.project)
  useEffect(() => { if (selection.project) setWanted(selection.project) }, [selection])
  const project = projects.find(item => item.id === wanted) || projects[0]

  const made = added => {
    addProject(added)
    setWanted(added.id)
  }
  const start = async choice => {
    const task = await createTask(choice)
    const chosen = { project: choice.project, model: choice.model, planFirst: choice.planFirst }
    storeLast(chosen)
    setLast(chosen)
    replace(task.id, task)
    openTask(task.id)
  }
  const changed = (id, task) => {
    replace(id, task)
    if (!task) startTask()
  }

  return <div className="tasks" data-open={opened ? 'task' : 'home'} data-list={list || undefined}>
    <TaskList tasks={tasks} opened={opened} error={error} models={models} />
    {opened ? <TaskDetail key={opened} id={opened} models={models} onChanged={changed} onBack={() => startTask()} />
      : <TaskHome tasks={tasks} projects={projects} project={project} onProject={setWanted} models={models} last={last} defaultModel={defaultModel} onStart={start} onMade={made} onDescribe={describe} />}
  </div>
}
