import { AlertCircle, Check, ChevronRight, Minus, X } from 'lucide-react'
import { checksSummary, isBroken } from '../../lib/projectTasks'

function CheckRow({ check }) {
  const Icon = check.now === 'passed' ? Check : check.now === 'failed' ? X : Minus
  const old = check.now === 'failed' && !isBroken(check)
  const line = <>
    <Icon size={13} aria-hidden="true" />
    <span className="task-step-what">{check.name} <code>{check.command === check.name ? '' : check.command}</code></span>
    <small>{old ? 'failed before too' : check.now || 'not run'}</small>
  </>
  const state = old ? 'old' : check.now || 'none'
  if (check.now !== 'failed' || !check.output) return <li className="task-step" data-check={state}>{line}</li>
  return <li><details className="task-step-more">
    <summary className="task-step" data-check={state}>{line}<ChevronRight size={13} className="task-step-arrow" aria-hidden="true" /></summary>
    <pre tabIndex={0}>{check.output.trim()}</pre>
  </details></li>
}

/** What Orvyn saw when it ran the project's own checks after the work. */
export default function TaskChecks({ checks }) {
  const summary = checksSummary(checks)
  if (!summary) return <p className="task-aside">Orvyn found no tests, linter or build in this project, so nothing was checked. You can add commands under “Notes” when you start a task.</p>
  return <details className="task-checks" data-ok={summary.ok} open={!summary.ok || undefined}>
    <summary>{summary.ok ? <Check size={14} aria-hidden="true" /> : <AlertCircle size={14} aria-hidden="true" />}<span>{summary.text}</span><small>Checked by Orvyn</small></summary>
    <ul>{checks.map(check => <CheckRow key={check.command} check={check} />)}</ul>
  </details>
}
