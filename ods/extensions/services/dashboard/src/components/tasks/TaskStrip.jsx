import { AlertCircle, Check, GitCompareArrows, PencilLine, Play, Plus, RotateCcw, ShieldCheck, Undo2 } from 'lucide-react'
import { checksSummary, isPlanUnfinished } from '../../lib/projectTasks'
import { startTask } from '../../lib/taskSelection'
import { useBenchActions } from './bench/useBench'
import { Counts } from './bench/StepView'

function Result({ task, unchecked }) {
  const { showChanges, showChecks } = useBenchActions()
  const checks = unchecked ? null : checksSummary(task.checks)
  return <>
    <button type="button" className="strip-fact" title="See the changes" onClick={() => showChanges()}><GitCompareArrows size={14} aria-hidden="true" />{task.files} {task.files === 1 ? 'file' : 'files'}{' '}<Counts additions={task.additions} deletions={task.deletions} /></button>
    <button type="button" className="strip-fact" data-bad={(checks && !checks.ok) || undefined} title={checks?.text || (unchecked ? 'This ended before Orvyn could check the last work' : 'Nothing was checked')} onClick={showChecks}><ShieldCheck size={14} aria-hidden="true" /><span>{checks?.short || (unchecked ? 'Not checked yet' : 'Not checked')}</span></button>
  </>
}

function Sure({ task, busy, act, onKeep }) {
  return <div className="task-strip" data-tone="bad">
    <p>Delete this task and its copy? {task.state === 'added' ? `What it added to ${task.projectName} stays, but you cannot undo it any more.` : `${task.projectName} itself is not touched.`}</p>
    <span className="strip-actions">
      <button type="button" className="orvyn-btn-ghost" onClick={onKeep}>Keep it</button>
      <button type="button" className="orvyn-btn-ghost is-danger" disabled={busy} onClick={() => act('discard')}>Delete this task</button>
    </span>
  </div>
}

/**
 * What came of the work, and what you can do with it. Between the conversation and the message box, always in reach.
 * `told` says that the conversation already ends with what went wrong, and `checked` that Orvyn's checks saw the last work.
 */
export default function TaskStrip({ task, actions, onEditPlan, discarding, setDiscarding, told, checked }) {
  const { busy, act, build, goOn } = actions
  if (discarding) return <Sure task={task} busy={busy} act={act} onKeep={() => setDiscarding(false)} />
  const { state, projectName } = task
  const canAdd = task.files > 0 && state !== 'added' && state !== 'planned'
  const unfinished = isPlanUnfinished(task)
  const broken = state === 'failed' || state === 'stopped'
  if (state === 'answered' && !unfinished) return null
  const discard = <button type="button" className="orvyn-btn-ghost is-quiet" disabled={busy} onClick={() => setDiscarding(true)}>Discard</button>
  // One lit button: what most people do next here.
  const next = unfinished ? <button type="button" className="orvyn-btn-lime" disabled={busy} onClick={() => build(task.plan)}><Play size={12} aria-hidden="true" />Continue the plan</button>
    : broken && <button type="button" className="orvyn-btn-lime" disabled={busy} onClick={goOn}><RotateCcw size={12} aria-hidden="true" />Go on</button>

  return <div className="task-strip" data-tone={state === 'added' ? 'good' : broken ? 'bad' : undefined}>
    {task.error && (told ? <p>This did not finish.</p> : <p role="alert" className="strip-error"><AlertCircle size={14} aria-hidden="true" />{task.error}</p>)}
    {state === 'planned' && <p>Read the plan above. Nothing was changed yet.</p>}
    {state === 'added' && <p><Check size={14} aria-hidden="true" />These changes are in {projectName} now, not committed.</p>}
    {canAdd && <Result task={task} unchecked={broken && !checked} />}
    <span className="strip-actions">
      {state === 'added' ? <>
        <button type="button" className="orvyn-btn-ghost is-quiet" disabled={busy} onClick={() => act('undo')}><Undo2 size={13} aria-hidden="true" />Undo</button>
        <button type="button" className="orvyn-btn-ghost" onClick={() => startTask(task.project)}><Plus size={13} aria-hidden="true" />Next task</button>
      </> : discard}
      {state === 'planned' && <>
        <button type="button" className="orvyn-btn-ghost" onClick={onEditPlan}><PencilLine size={12} aria-hidden="true" />Change it myself</button>
        <button type="button" className="orvyn-btn-lime" disabled={busy} onClick={() => build(task.plan)}><Play size={12} aria-hidden="true" />Go ahead</button>
      </>}
      {canAdd && <button type="button" className={next ? 'orvyn-btn-ghost' : 'orvyn-btn-lime'} disabled={busy} onClick={() => act('add')}><Check size={13} aria-hidden="true" /><span>Add to {projectName}</span></button>}
      {next}
    </span>
  </div>
}
