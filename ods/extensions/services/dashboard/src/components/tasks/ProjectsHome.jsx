import { useEffect, useId, useState } from 'react'
import ProjectsHub from '../workbench/ProjectsHub'
import ProjectTasks from './ProjectTasks'
import { useChatModels } from '../../hooks/useChatModels'
import { useProjectTasks } from '../../hooks/useProjectTasks'
import { awaitsReview, isActive } from '../../lib/projectTasks'
import { useTaskSelection } from '../../lib/taskSelection'

const TABS = [{ id: 'tasks', label: 'Tasks' }, { id: 'chats', label: 'Chats and files' }]

/** The Projects page: tasks where they are set up, and always the projects' chats and files. */
export default function ProjectsHome() {
  const id = useId()
  const { tasks, offered, known, projects, error, replace, describe, addProject } = useProjectTasks()
  const { view } = useChatModels(undefined, tasks.some(isActive))
  const [tab, setTab] = useState('tasks')
  const { opened } = useTaskSelection()
  useEffect(() => { if (opened) setTab('tasks') }, [opened]) // chosen in the sidebar
  // Wait for the answer, so that the page does not first show one view and then the other.
  if (!known) return <div className="projects-home" aria-busy="true" />
  if (!offered || !view?.models.length) return <ProjectsHub />

  const waiting = tasks.filter(awaitsReview).length
  const moveWithArrows = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const other = TABS.find(item => item.id !== tab)
    setTab(other.id)
    event.currentTarget.querySelector(`[data-tab="${other.id}"]`)?.focus()
  }
  return <div className="projects-home">
    <div className="projects-tabs" role="tablist" aria-label="Projects" onKeyDown={moveWithArrows}>
      {TABS.map(item => <button key={item.id} type="button" role="tab" id={`${id}-${item.id}`} data-tab={item.id} aria-selected={tab === item.id} aria-controls={`${id}-panel`} tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)}>
        {item.label}{item.id === 'tasks' && waiting > 0 && <span className="orvyn-count tabular-nums" title={`${waiting} to look at`}>{waiting}</span>}
      </button>)}
    </div>
    <div className="projects-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
      {tab === 'tasks' ? <ProjectTasks tasks={tasks} projects={projects} models={view.models} defaultModel={view.active || view.chosen} error={error} replace={replace} describe={describe} addProject={addProject} /> : <ProjectsHub />}
    </div>
  </div>
}
