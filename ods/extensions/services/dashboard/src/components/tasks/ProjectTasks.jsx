import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import NewProject from './NewProject'
import ProjectNotes from './ProjectNotes'
import TaskDetail from './TaskDetail'
import TaskForm from './TaskForm'
import ColabUsage from '../ColabUsage'
import { age, awaitsReview, createTask, isActive, taskStatus, taskTitle } from '../../lib/projectTasks'
import { openTask, startTask, useTaskSelection } from '../../lib/taskSelection'
import './project-tasks.css'

const LAST_KEY = 'orvyn.last-task.v1'

function readLast() {
  try { return JSON.parse(globalThis.localStorage?.getItem(LAST_KEY)) || {} } catch { return {} }
}

function storeLast(choice) {
  try { globalThis.localStorage?.setItem(LAST_KEY, JSON.stringify(choice)) } catch { /* Private browsing: choose again next time. */ }
}

function TaskRow({ task, open }) {
  return <li><button type="button" className="task-row" aria-current={open || undefined} data-state={isActive(task) ? 'active' : awaitsReview(task) ? 'review' : task.state} onClick={() => openTask(task.id)}>
    <span className="task-dot" aria-hidden="true" />
    <span><strong>{taskTitle(task)}</strong>
      <small>{task.projectName} · {taskStatus(task)}</small></span>
    {!isActive(task) && <time dateTime={new Date(task.updatedAt * 1000).toISOString()}>{age(task.updatedAt)}</time>}
  </button></li>
}

/** Hand a model a task in one of your projects, follow it, and decide what to do with the result. */
export default function ProjectTasks({ tasks, projects, models, defaultModel, error, replace, describe, addProject }) {
  const selection = useTaskSelection()
  const opened = tasks.some(task => task.id === selection.id) ? selection.id : null
  const [last] = useState(readLast)
  const [wanted, setWanted] = useState(selection.project || last.project)
  useEffect(() => { if (selection.project) setWanted(selection.project) }, [selection])
  const project = projects.find(item => item.id === wanted) || projects[0]

  const [making, setMaking] = useState(false)
  const made = added => {
    addProject(added)
    setWanted(added.id)
    setMaking(false)
  }

  const start = async choice => {
    const task = await createTask(choice)
    storeLast({ project: choice.project, model: choice.model, planFirst: choice.planFirst })
    replace(task.id, task)
    openTask(task.id)
  }
  const changed = (id, task) => {
    replace(id, task)
    if (!task) startTask()
  }

  return <div className="tasks" data-open={opened ? 'task' : 'list'}>
    <nav className="tasks-list" aria-label="Tasks">
      <button type="button" className="task-new" aria-current={!opened || undefined} onClick={() => startTask()}><Plus size={14} aria-hidden="true" />New task</button>
      {error && <p role="alert" className="task-problem">{error}</p>}
      {tasks.length > 0 ? <ul>{tasks.map(task => <TaskRow key={task.id} task={task} open={task.id === opened} />)}</ul>
        : <p className="task-aside">Tasks you start show up here.</p>}
      <ColabUsage models={models} />
    </nav>
    {opened ? <TaskDetail key={opened} id={opened} models={models} onChanged={changed} onBack={() => startTask()} />
      : <section className="task-start" aria-label="New task">
        <h2>What should be done?</h2>
        <p>The model works on a copy of your project, runs its checks there, and shows you the changes. Your project stays as it is until you add them.</p>
        {project ? <>
          <TaskForm projects={projects} project={project.id} onProject={setWanted} onNewProject={() => setMaking(true)} models={models} initial={{ model: last.model || defaultModel, planFirst: last.planFirst }} draft="new" label="What should be done?" submitLabel="Start" autoFocus onSubmit={start}
            placeholder="Write what you want done…" />
          {making ? <NewProject onMade={made} onCancel={() => setMaking(false)} /> : <ProjectNotes key={project.id} project={project} onSaved={describe} />}
        </> : <>
          <p>There is no project on this server yet. Make one to begin.</p>
          <NewProject onMade={made} />
        </>}
      </section>}
  </div>
}
