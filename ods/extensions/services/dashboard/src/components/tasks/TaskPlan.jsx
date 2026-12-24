import { useId, useState } from 'react'
import { Check, Loader2, PencilLine, Play } from 'lucide-react'
import ModelSelect, { knownModel } from './ModelSelect'
import { TaskText } from './TaskSteps'
import { keepDraft, readDraft } from '../../lib/taskDrafts'
import { isPlanUnfinished, readablePlan } from '../../lib/projectTasks'

const STATES = { done: 'done', working: 'started', waiting: 'not started' }

/** How far a plan is, as one line that stays in view while the work goes on. */
export function PlanBar({ steps }) {
  const done = steps.filter(step => step.state === 'done').length
  return <div className="plan-bar" role="img" aria-label={`${done} of ${steps.length} steps done`}>
    {steps.map((step, index) => <span key={index} data-state={step.state} />)}
  </div>
}

function PlanSteps({ task, running }) {
  return <ol className="plan-steps" aria-label="Plan">
    {task.planSteps.map((step, index) => <li key={index} data-state={step.state}>
      <span className="plan-mark" aria-hidden="true">{step.state === 'done' ? <Check size={12} /> : step.state === 'working' && running ? <Loader2 size={12} className="animate-spin" /> : index + 1}</span>
      <span>{step.title}<span className="sr-only">, {STATES[step.state]}</span></span>
    </li>)}
  </ol>
}

/** A plan to approve or change before anything is done, and to follow or continue afterwards. */
export default function TaskPlan({ task, models, active, busy, onBuild, children }) {
  const id = useId()
  const draft = `plan.${task.id}`
  const [text, setText] = useState(() => readDraft(draft))
  const [editing, setEditing] = useState(Boolean(text))
  const [model, setModel] = useState(task.model)
  const chosenModel = knownModel(models, model)
  const waiting = task.state === 'planned'
  const write = value => { setText(value); keepDraft(draft, value) }
  const leave = () => { write(''); setEditing(false) }
  const build = async plan => { if (await onBuild({ plan, model: chosenModel })) leave() }

  if (waiting && editing) {
    return <section className="task-plan" aria-label="Change the plan">
      <label htmlFor={`${id}-plan`} className="task-aside">Each line that starts with <code>- [ ]</code> is a step. What stands below it tells how.</label>
      <textarea id={`${id}-plan`} className="plan-edit" autoFocus value={text} onChange={event => write(event.target.value)} />
      <div className="task-decision">
        <button type="button" className="orvyn-btn-lime" disabled={busy || !text.trim()} onClick={() => build(text)}><Play size={12} aria-hidden="true" />Go ahead with this</button>
        <ModelSelect models={models} value={chosenModel} onChange={setModel} />
        <button type="button" className="orvyn-btn-ghost" onClick={leave}>Back to the plan as it was</button>
      </div>
    </section>
  }
  return <section className="task-plan" aria-label="The plan">
    {waiting ? <TaskText>{readablePlan(task.plan)}</TaskText> : <>
      <PlanSteps task={task} running={active} />
      {!active && <details className="task-history"><summary>The whole plan</summary><TaskText>{readablePlan(task.plan)}</TaskText></details>}
    </>}
    {(waiting || isPlanUnfinished(task)) && <div className="task-decision" data-in-view={waiting || undefined}>
      <button type="button" className="orvyn-btn-lime" disabled={busy} onClick={() => build(task.plan)}><Play size={12} aria-hidden="true" />{waiting ? 'Go ahead' : 'Continue the plan'}</button>
      <ModelSelect models={models} value={chosenModel} onChange={setModel} />
      {waiting && <button type="button" className="orvyn-btn-ghost" onClick={() => { write(task.plan); setEditing(true) }}><PencilLine size={12} aria-hidden="true" />Change it myself</button>}
      {children}
    </div>}
  </section>
}
