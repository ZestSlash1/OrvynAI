import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, Check, Loader2, Square, Undo2 } from 'lucide-react'
import GitDiffViewer from '../workbench/GitDiffViewer'
import TaskChecks from './TaskChecks'
import TaskForm from './TaskForm'
import TaskPlan, { PlanBar } from './TaskPlan'
import TaskSteps, { TaskText } from './TaskSteps'
import { useProjectTask } from '../../hooks/useProjectTask'
import { actOnTask, askForMore, buildPlan, changeSummary, clock, currentTurn, stateLabel, taskTitle } from '../../lib/projectTasks'

function useSeconds(running) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

// Keeps the newest step in view, unless you scrolled up to read.
function useFollowing(length, active) {
  const box = useRef(null)
  const following = useRef(true)
  useEffect(() => {
    if (active && following.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [length, active])
  const onScroll = () => {
    const { scrollTop, scrollHeight, clientHeight } = box.current
    following.current = scrollHeight - scrollTop - clientHeight < 60
  }
  return { ref: box, onScroll }
}

function Progress({ task, steps, busy, onStop }) {
  const now = useSeconds(true)
  const started = currentTurn(steps)[0]?.at || task.updatedAt
  return <div className="task-progress" role="status">
    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
    <span><b>{stateLabel(task)}</b>{task.note && <small>{task.note}</small>}</span>
    <span className="tabular-nums" aria-hidden="true">{clock(now - started)}</span>
    <button type="button" className="orvyn-btn-ghost" disabled={busy} onClick={onStop}><Square size={11} aria-hidden="true" />Stop</button>
  </div>
}

function Discard({ busy, act }) {
  const [sure, setSure] = useState(false)
  if (!sure) return <button type="button" className="orvyn-btn-ghost" disabled={busy} onClick={() => setSure(true)}>Discard</button>
  return <>
    <button type="button" className="orvyn-btn-ghost is-danger" disabled={busy} onClick={() => act('discard')}>Delete this task</button>
    <button type="button" className="orvyn-btn-ghost" onClick={() => setSure(false)}>Keep it</button>
  </>
}

function Decision({ task, busy, act }) {
  if (task.state === 'added') {
    return <div className="task-decision"><span><Check size={14} aria-hidden="true" />These changes are in {task.projectName} now, not committed.</span>
      <button type="button" className="orvyn-btn-ghost" disabled={busy} onClick={() => act('undo')}><Undo2 size={13} aria-hidden="true" />Undo</button></div>
  }
  return <div className="task-decision">
    {task.files > 0 && <button type="button" className="orvyn-btn-lime" disabled={busy} onClick={() => act('add')}><Check size={13} aria-hidden="true" />Add to {task.projectName}</button>}
    <Discard busy={busy} act={act} />
  </div>
}

/** One task: what it is doing now, or what it changed and what you want to do with that. */
export default function TaskDetail({ id, models, onChanged, onBack }) {
  const { task, steps, error, active, changes, loadChanges, reload } = useProjectTask(id)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')
  const scroll = useFollowing(steps.length, active)
  const state = task?.state
  const changed = useRef(onChanged)
  changed.current = onChanged
  // Only a new state is news for the list, not every poll of the same task.
  useEffect(() => { if (task) changed.current(id, task) }, [id, state])

  if (!task) return <div className="task-detail"><p className="task-empty">{error || 'Opening the task…'}</p></div>

  const attempt = async (request, leaves = false) => {
    setBusy(true)
    setRefusal('')
    try {
      onChanged(id, await request())
      if (!leaves) reload()
      return true
    } catch (failure) {
      setRefusal(failure.message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const act = action => attempt(() => actOnTask(id, action), action === 'discard')
  const build = choice => attempt(() => buildPlan(id, choice))
  const ask = async more => {
    onChanged(id, await askForMore(id, more))
    setRefusal('')
    reload()
  }

  const isBuilding = Boolean(task.plan) && task.turn === 'build'
  const plan = <TaskPlan task={task} models={models} active={active} busy={busy} onBuild={build}>
    {state === 'planned' && <Discard busy={busy} act={act} />}
  </TaskPlan>

  return <article className="task-detail" aria-label={taskTitle(task)}>
    <header className="task-head">
      <button type="button" className="orvyn-icon-btn task-back" aria-label="All tasks" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /></button>
      <span><strong>{taskTitle(task)}</strong><small>{task.projectName} · {task.modelName} · {stateLabel(task)}</small></span>
    </header>
    {active && isBuilding && <PlanBar steps={task.planSteps} />}
    <div className="task-body" {...scroll}>
      {active ? <>
        {isBuilding && plan}
        <TaskSteps steps={isBuilding ? currentTurn(steps) : steps} />
      </> : <>
        {task.error && <p role="alert" className="task-problem"><AlertCircle size={14} aria-hidden="true" />{task.error}</p>}
        {task.summary && <TaskText>{task.summary}</TaskText>}
        {task.files > 0 && <TaskChecks checks={task.checks} />}
        {task.plan && plan}
        {task.leftOut.length > 0 && <p className="task-aside">Not in the copy, because {task.leftOut.length === 1 ? 'it holds' : 'they hold'} secrets: {task.leftOut.slice(0, 6).join(', ')}{task.leftOut.length > 6 ? ` and ${task.leftOut.length - 6} more` : ''}.</p>}
        {state !== 'planned' && <Decision key={state} task={task} busy={busy} act={act} />}
        {refusal && <p role="alert" className="task-problem"><AlertCircle size={14} aria-hidden="true" />{refusal}</p>}
        {task.files > 0 && <section className="task-changes" aria-label={changeSummary(task)}>
          <GitDiffViewer files={changes.files} loading={changes.loading} error={changes.error} onRefresh={loadChanges} />
        </section>}
        <details className="task-history">
          <summary>How it got there, in {steps.length} steps</summary>
          <TaskSteps steps={steps} />
        </details>
      </>}
    </div>
    <footer className="task-foot">
      {active ? <Progress task={task} steps={steps} busy={busy} onStop={() => act('stop')} />
        : state !== 'added' && <TaskForm key={id} models={models} initial={{ model: task.model }} draft={id} label={state === 'planned' ? 'Change the plan' : 'Go on with this task'} submitLabel="Send" onSubmit={ask}
          placeholder={task.error ? 'Say what to do differently, or just “go on”' : state === 'planned' ? 'Say what should be different in the plan' : 'Ask for a change, or ask about it'} />}
    </footer>
  </article>
}
