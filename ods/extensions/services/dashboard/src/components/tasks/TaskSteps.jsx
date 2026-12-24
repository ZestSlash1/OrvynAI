import { AlertCircle, ArrowRightLeft, ChevronRight, FileText, ListChecks, MessageSquare, PencilLine, Search, ShieldCheck, Terminal, Wrench } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { stepVerb } from '../../lib/projectTasks'

const ICONS = { read: FileText, list: FileText, edit: PencilLine, write: PencilLine, patch: PencilLine, apply_patch: PencilLine, bash: Terminal, grep: Search, glob: Search, todowrite: ListChecks }

export function TaskText({ children }) {
  return <div className="task-text">
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{ a: ({ children: label, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{label}</a> }}>{children}</ReactMarkdown>
  </div>
}

function ToolStep({ step }) {
  const Icon = ICONS[step.tool] || Wrench
  const line = <>
    <Icon size={13} aria-hidden="true" />
    <span className="task-step-what"><b>{stepVerb(step)}</b> <code>{step.target.split('\n')[0]}</code></span>
    {!step.ok && <span className="task-step-failed">did not work</span>}
    {step.seconds >= 1 && <small className="tabular-nums">{Math.round(step.seconds)} s</small>}
  </>
  if (!step.output) return <div className="task-step">{line}</div>
  // What went wrong is worth seeing at once. The rest opens when you want it.
  return <details className="task-step-more" open={!step.ok || undefined}>
    <summary className="task-step">{line}<ChevronRight size={13} className="task-step-arrow" aria-hidden="true" /></summary>
    <pre tabIndex={0}>{step.output.trim()}</pre>
  </details>
}

function CheckStep({ step }) {
  const how = step.ok ? 'passed' : step.early ? 'failed already' : step.broke ? 'failed' : 'failed as before'
  const line = <>
    <ShieldCheck size={13} aria-hidden="true" />
    <span className="task-step-what"><b>{step.early ? 'Before starting:' : 'Orvyn checked:'}</b> {step.name}</span>
    <span className={step.broke ? 'task-step-failed' : 'task-step-how'}>{how}</span>
    {step.seconds >= 1 && <small className="tabular-nums">{Math.round(step.seconds)} s</small>}
  </>
  if (!step.output) return <div className="task-step">{line}</div>
  return <details className="task-step-more">
    <summary className="task-step">{line}<ChevronRight size={13} className="task-step-arrow" aria-hidden="true" /></summary>
    <pre tabIndex={0}>{step.output.trim()}</pre>
  </details>
}

function Step({ step }) {
  if (step.kind === 'check') return <CheckStep step={step} />
  if (step.kind === 'part') return <h3 className="task-part">{step.number > 0 && <small>Step {step.number} of {step.count}</small>}{step.text}</h3>
  if (step.kind === 'tool') return <ToolStep step={step} />
  if (step.kind === 'say') return <TaskText>{step.text}</TaskText>
  if (step.kind === 'switch') return <p className="task-switch"><ArrowRightLeft size={13} aria-hidden="true" />{step.text}</p>
  if (step.kind === 'problem') return <p className="task-problem"><AlertCircle size={13} aria-hidden="true" />{step.text}</p>
  return <div className="task-asked"><MessageSquare size={13} aria-hidden="true" /><p>{step.text}</p><small>{step.model}</small></div>
}

// What the model said and did, in order.
export default function TaskSteps({ steps }) {
  return <ol className="task-steps" aria-label="Steps">
    {steps.map((step, index) => <li key={index}><Step step={step} /></li>)}
  </ol>
}
