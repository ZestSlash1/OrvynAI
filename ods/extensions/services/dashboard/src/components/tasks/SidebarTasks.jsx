import { useMemo, useState } from 'react'
import { Check, Folder, Plus } from 'lucide-react'
import { useProjectTasks } from '../../hooks/useProjectTasks'
import { awaitsReview, groupByProject, isActive, taskStatus, taskTitle } from '../../lib/projectTasks'
import { openTask, startTask, useTaskSelection } from '../../lib/taskSelection'
import { useOptionalWorkbench } from '../workbench/WorkbenchContext'

const SHOWN = 5
const chevron = <svg className="rail-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m5 6 3 3 3-3" /></svg>

function TaskMark({ task }) {
  if (isActive(task)) return <span className="rail-task-running" aria-hidden="true" />
  if (awaitsReview(task)) return <span className="orvyn-status-dot-unread" aria-hidden="true" />
  if (task.state === 'added') return <Check size={12} className="rail-task-added" aria-hidden="true" />
  return null
}

function ProjectGroup({ group, openId, onOpen }) {
  const [all, setAll] = useState(false)
  const shown = all ? group.tasks : group.tasks.slice(0, SHOWN)
  return <details className="rail-project" open>
    <summary title={group.name}>
      <Folder size={15} aria-hidden="true" /><span>{group.name}</span>
      <button type="button" className="orvyn-project-add-btn" aria-label={`New task in ${group.name}`} title={`New task in ${group.name}`}
        onClick={event => { event.preventDefault(); startTask(group.id); onOpen() }}><Plus size={12} aria-hidden="true" /></button>
      {chevron}
    </summary>
    {shown.map(task => <button key={task.id} type="button" className={`conversation-link ${task.id === openId ? 'active' : ''}`} aria-current={task.id === openId ? 'page' : undefined}
      title={`${taskTitle(task)}\n${taskStatus(task)}`} onClick={() => { openTask(task.id); onOpen() }}>
      <strong>{taskTitle(task)}</strong><span className="sr-only">, {taskStatus(task)}</span><TaskMark task={task} />
    </button>)}
    {group.tasks.length > SHOWN && <button type="button" className="rail-show-more" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer' : `Show more (${group.tasks.length - SHOWN})`}</button>}
  </details>
}

/** Your projects with their tasks below them, one click away from every page. */
export default function SidebarTasks({ onOpen }) {
  const { tasks, offered } = useProjectTasks()
  const { id } = useTaskSelection()
  const workbench = useOptionalWorkbench()
  const groups = useMemo(() => groupByProject(tasks), [tasks])
  if (!offered) return null
  const openId = workbench?.codePane === 'hub' ? id : null
  return <div className="pixel-original-sections sidebar-tasks">
    <details className="rail-section" open>
      <summary>Project tasks
        <button type="button" className="orvyn-project-add-btn" aria-label="New project task" title="New project task" onClick={event => { event.preventDefault(); startTask(); onOpen() }}><Plus size={12} aria-hidden="true" /></button>
        {chevron}</summary>
      {groups.map(group => <ProjectGroup key={group.id} group={group} openId={openId} onOpen={onOpen} />)}
      {!groups.length && <span className="rail-empty">Hand Orvyn a task in one of your projects.</span>}
    </details>
  </div>
}
