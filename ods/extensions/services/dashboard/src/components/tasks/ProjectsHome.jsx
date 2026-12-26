import { useEffect, useId, useState } from 'react'
import ProjectsHub from '../workbench/ProjectsHub'
import ProjectTasks from './ProjectTasks'
import Tabs from './Tabs'
import { useChatModels } from '../../hooks/useChatModels'
import { useProjectTasks } from '../../hooks/useProjectTasks'
import { awaitsReview, isActive } from '../../lib/projectTasks'
import { useTaskSelection } from '../../lib/taskSelection'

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
  const tabs = [{ id: 'tasks', label: 'Tasks', count: waiting, countTitle: `${waiting} to look at` }, { id: 'chats', label: 'Chats and files' }]
  return <div className="projects-home">
    <Tabs className="projects-tabs" label="Projects" tabs={tabs} value={tab} onChange={setTab} panelId={`${id}-panel`} idOf={item => `${id}-${item}`} />
    <div className="projects-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
      {tab === 'tasks' ? <ProjectTasks tasks={tasks} projects={projects} models={view.models} defaultModel={view.active || view.chosen} error={error} replace={replace} describe={describe} addProject={addProject} /> : <ProjectsHub />}
    </div>
  </div>
}
