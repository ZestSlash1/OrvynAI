import { AlertCircle, Check, ChevronRight, Minus, X } from 'lucide-react'
import { checksSummary, isBroken } from '../../../lib/projectTasks'
import { TerminalOutput } from '../../workbench/WorkbenchTerminal'

function CheckRow({ check }) {
  const old = check.now === 'failed' && !isBroken(check)
  const Icon = check.now === 'passed' ? Check : check.now === 'failed' ? X : Minus
  const line = <>
    <span className="check-mark" aria-hidden="true"><Icon size={12} /></span>
    <span className="check-name"><strong>{check.name}</strong>{check.command !== check.name && <code>{check.command}</code>}</span>
    <small>{old ? 'Failed before too' : { passed: 'Passed', failed: 'Failed' }[check.now] || 'Not run'}</small>
  </>
  const state = old ? 'old' : check.now || 'none'
  if (check.now !== 'failed' || !check.output) return <li className="check-row" data-state={state}>{line}</li>
  return <li data-state={state}><details open={!old}>
    <summary className="check-row" data-state={state}>{line}<ChevronRight size={14} className="check-arrow" aria-hidden="true" /></summary>
    <div className="screen-terminal"><TerminalOutput text={check.output.trimEnd()} tone="" /></div>
  </details></li>
}

/** What Orvyn saw when it ran the project's own checks after the work. `old` says that there is work since. */
export default function ChecksPage({ checks, old }) {
  const summary = checksSummary(checks)
  if (!summary) return <div className="screen-quiet"><p>Orvyn found no tests, linter or build in this project, so nothing was checked. You can add commands under “Notes” when you start a task.</p></div>
  return <div className="bench-page">
    {old && <p className="check-old"><AlertCircle size={15} aria-hidden="true" />These results are from before the last work. Orvyn checks again at the end of it.</p>}
    <p className="check-summary" data-ok={summary.ok}>{!summary.ok && <AlertCircle size={15} aria-hidden="true" />}{summary.text}</p>
    <ul className="check-rows">{checks.map(check => <CheckRow key={check.command} check={check} />)}</ul>
    <p className="screen-note">Orvyn ran these itself after the work, so this is what it saw, not what the model said.</p>
  </div>
}
