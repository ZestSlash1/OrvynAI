import { Check, MessageSquareText, Plus, X } from 'lucide-react'
import PixelMascot from '../PixelMascot'
import ColabUsage from '../ColabUsage'
import { age, awaitsReview, isActive, stateLabel, taskStatus, taskTitle } from '../../lib/projectTasks'
import { openTask, startTask } from '../../lib/taskSelection'

// What needs you stands above what is over. A task is in the first group that it belongs to.
const GROUPS = [
  { name: 'Working on it', has: isActive },
  { name: 'Waiting for you', has: awaitsReview },
  { name: 'Earlier', has: () => true },
]
const MARKS = { added: Check, answered: MessageSquareText, failed: X }

export function groupTasks(tasks) {
  const left = [...tasks]
  return GROUPS.map(({ name, has }) => {
    const found = left.filter(has)
    found.forEach(task => left.splice(left.indexOf(task), 1))
    return { name, tasks: found }
  }).filter(group => group.tasks.length)
}

function Mark({ task }) {
  if (isActive(task)) return <PixelMascot size="row" state="working" />
  if (awaitsReview(task)) return <i className="task-dot" aria-hidden="true" />
  const Icon = MARKS[task.state]
  return Icon ? <Icon size={13} aria-hidden="true" /> : null
}

// Next to its mark, a row says only what the mark does not.
function rowStatus(task) {
  if (isActive(task)) return taskStatus(task)
  if (task.state === 'planned') return stateLabel(task)
  return awaitsReview(task) ? `${task.files} ${task.files === 1 ? 'file' : 'files'}` : ''
}

function TaskRow({ task, open }) {
  const status = rowStatus(task)
  return <li><button type="button" className="task-row" aria-current={open || undefined} data-state={isActive(task) ? 'active' : awaitsReview(task) ? 'review' : task.state} title={taskTitle(task)} onClick={() => openTask(task.id)}>
    <span className="task-mark"><Mark task={task} /></span>
    <span className="task-row-words"><strong>{taskTitle(task)}</strong>{' '}<small><b>{task.projectName}</b>{' '}{status ? <span>{status}</span> : <span className="sr-only">{stateLabel(task)}</span>}
      {!isActive(task) && <time dateTime={new Date(task.updatedAt * 1000).toISOString()}>{age(task.updatedAt).replace(' ago', '')}</time>}</small></span>
  </button></li>
}

/** Your tasks: what is being worked on, what waits for you, and what is over. */
export default function TaskList({ tasks, opened, error, models }) {
  return <nav className="task-list" aria-label="Tasks">
    <button type="button" className="task-new" aria-current={!opened || undefined} onClick={() => startTask()}><Plus size={15} aria-hidden="true" />New task</button>
    {error && <p role="alert" className="task-problem">{error}</p>}
    <div className="task-groups">
      {groupTasks(tasks).map(group => <section key={group.name}>
        <h3>{group.name}</h3>
        <ul>{group.tasks.map(task => <TaskRow key={task.id} task={task} open={task.id === opened} />)}</ul>
      </section>)}
      {!tasks.length && <p className="task-aside">Tasks you start show up here.</p>}
    </div>
    <ColabUsage models={models} />
  </nav>
}
