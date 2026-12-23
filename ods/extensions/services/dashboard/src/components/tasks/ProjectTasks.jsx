import { useState } from 'react'
import { Plus } from 'lucide-react'
import TaskDetail from './TaskDetail'
import TaskForm from './TaskForm'
import { age, awaitsReview, changeSummary, createTask, isActive, stateLabel, taskTitle } from '../../lib/projectTasks'
import './project-tasks.css'

const LAST_KEY = 'orvyn.last-task.v1'

function readLast() {
  try { return JSON.parse(globalThis.localStorage?.getItem(LAST_KEY)) || {} } catch { return {} }
}

function storeLast(project, model) {
  try { globalThis.localStorage?.setItem(LAST_KEY, JSON.stringify({ project, model })) } catch { /* Private browsing: choose again next time. */ }
}

function TaskRow({ task, open, onOpen }) {
  return <li><button type="button" className="task-row" aria-current={open || undefined} data-state={isActive(task) ? 'active' : awaitsReview(task) ? 'review' : task.state} onClick={() => onOpen(task.id)}>
    <span className="task-dot" aria-hidden="true" />
    <span><strong>{taskTitle(task)}</strong>
      <small>{task.projectName} · {isActive(task) ? task.note || stateLabel(task) : awaitsReview(task) ? `${stateLabel(task)}, ${changeSummary(task)}` : stateLabel(task)}</small></span>
    {!isActive(task) && <time dateTime={new Date(task.updatedAt * 1000).toISOString()}>{age(task.updatedAt)}</time>}
  </button></li>
}

/** Hand a model a task in one of your projects, follow it, and decide what to do with the result. */
export default function ProjectTasks({ tasks, projects, models, defaultModel, error, replace }) {
  const [openId, setOpenId] = useState(null)
  const opened = tasks.some(task => task.id === openId) ? openId : null
  const last = readLast()

  const start = async ({ project, prompt, model }) => {
    const task = await createTask({ project, prompt, model })
    storeLast(project, model)
    replace(task.id, task)
    setOpenId(task.id)
  }
  const changed = (id, task) => {
    replace(id, task)
    if (!task) setOpenId(null)
  }

  return <div className="tasks" data-open={opened ? 'task' : 'list'}>
    <nav className="tasks-list" aria-label="Tasks">
      <button type="button" className="task-new" aria-current={!opened || undefined} onClick={() => setOpenId(null)}><Plus size={14} aria-hidden="true" />New task</button>
      {error && <p role="alert" className="task-problem">{error}</p>}
      {tasks.length > 0 ? <ul>{tasks.map(task => <TaskRow key={task.id} task={task} open={task.id === opened} onOpen={setOpenId} />)}</ul>
        : <p className="task-aside">Tasks you start show up here.</p>}
    </nav>
    {opened ? <TaskDetail key={opened} id={opened} models={models} onChanged={changed} onBack={() => setOpenId(null)} />
      : <section className="task-start" aria-label="New task">
        <h2>What should be done?</h2>
        <p>The model works on a copy of your project, runs its checks there, and shows you the changes. Your project stays as it is until you add them.</p>
        {projects.length > 0 ? <TaskForm projects={projects} models={models} initial={{ project: last.project, model: last.model || defaultModel }} label="What should be done?" submitLabel="Start" autoFocus onSubmit={start}
          placeholder="For example: add a dark mode switch to the settings page, and remember the choice" />
          : <p className="task-aside">No projects were found on this server.</p>}
      </section>}
  </div>
}
