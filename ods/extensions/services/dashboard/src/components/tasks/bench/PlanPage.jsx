import { Check } from 'lucide-react'
import { planParts } from '../../../lib/projectTasks'
import TaskText from '../TaskText'

const STATES = { done: 'done', working: 'started', waiting: 'not started' }

/** How far a plan is, with how each step is done. */
export default function PlanPage({ task, active }) {
  const { before, steps, after } = planParts(task.plan)
  return <div className="bench-page">
    {before && <TaskText>{before}</TaskText>}
    <ol className="plan-steps" aria-label="Plan">
      {task.planSteps.map((step, index) => <li key={index} data-state={step.state} data-now={(active && step.state === 'working') || undefined}>
        <span className="plan-mark" aria-hidden="true">{step.state === 'done' ? <Check size={12} /> : index + 1}</span>
        <div><strong>{step.title}<span className="sr-only">, {STATES[step.state]}</span></strong>{steps[index]?.how && <TaskText>{steps[index].how}</TaskText>}</div>
      </li>)}
    </ol>
    {after && <TaskText>{after}</TaskText>}
  </div>
}
