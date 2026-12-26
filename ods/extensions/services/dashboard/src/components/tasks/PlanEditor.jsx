import { useId, useState } from 'react'
import { Play } from 'lucide-react'
import { keepDraft, readDraft } from '../../lib/taskDrafts'

export const planDraft = id => `plan.${id}`

/** The plan as text, to change it before it is carried out. What you write is kept until you send it or go back. */
export default function PlanEditor({ task, busy, onBuild, onLeave }) {
  const id = useId()
  const [text, setText] = useState(() => readDraft(planDraft(task.id)) || task.plan)
  const write = value => { setText(value); keepDraft(planDraft(task.id), value) }
  const leave = () => { keepDraft(planDraft(task.id), ''); onLeave() }
  const build = async () => { if (await onBuild(text)) leave() }
  return <section className="plan-editor" aria-label="Change the plan">
    <label htmlFor={`${id}-plan`}>Each line that starts with <code>- [ ]</code> is a step. What stands below it tells how.</label>
    <textarea id={`${id}-plan`} autoFocus value={text} onChange={event => write(event.target.value)} />
    <div className="strip-actions">
      <button type="button" className="orvyn-btn-ghost" onClick={leave}>Back to the plan as it was</button>
      <button type="button" className="orvyn-btn-lime" disabled={busy || !text.trim()} onClick={build}><Play size={12} aria-hidden="true" />Go ahead with this</button>
    </div>
  </section>
}
