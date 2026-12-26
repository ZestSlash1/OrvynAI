import { useState } from 'react'
import { ChevronRight, ShieldCheck } from 'lucide-react'
import { checksSummary } from '../../../lib/projectTasks'
import { checkResults, describeStep, duration, editedFiles, isLongRun, lastOfEach, looksText, runsText, stepType, workText } from '../../../lib/taskStory'
import FileIcon from '../../workbench/FileIcon'
import { TerminalOutput } from '../../workbench/WorkbenchTerminal'
import { Counts, stepIcon } from '../bench/StepView'
import { useBenchActions } from '../bench/useBench'

const holds = (steps, at) => steps.some(step => step.index === at) || undefined

/** One step on a line of its own. Press it to see it beside the conversation. */
export function WorkLineItem({ step, at, children }) {
  const { showStep } = useBenchActions()
  const { verb, what, code } = describeStep(step)
  const Icon = stepIcon(step)
  const failed = step.ok === false && (step.kind !== 'check' || step.broke)
  return <button type="button" className="thread-line" data-on={step.index === at || undefined} data-bad={failed || undefined} onClick={() => showStep(step.index)}>
    <Icon size={14} aria-hidden="true" />
    <span>{verb} {what && (code ? <code>{what}</code> : what)}</span>{' '}
    {step.ok === false && <small>{failed ? 'Failed' : step.early ? 'Fails already' : 'Failed as before'}</small>}{' '}
    {step.seconds >= 1 && step.kind !== 'think' && <small className="tabular-nums">{duration(step.seconds)}</small>}{' '}
    {children}
  </button>
}

// Several steps in a few words. They unfold below it.
function Group({ steps, text, at }) {
  const [open, setOpen] = useState(false)
  const Icon = stepIcon(steps[0])
  return <div className="thread-group">
    <button type="button" className="thread-line" aria-expanded={open} data-on={(!open && holds(steps, at)) || undefined} onClick={() => setOpen(value => !value)}>
      <Icon size={14} aria-hidden="true" /><span>{text}</span><ChevronRight size={13} className="thread-arrow" aria-hidden="true" />
    </button>
    {open && <div className="thread-unfolded">{steps.map(step => <WorkLineItem key={step.index} step={step} at={at} />)}</div>}
  </div>
}

function Files({ steps, at }) {
  const { showStep } = useBenchActions()
  return <div className="thread-files">{editedFiles(steps).map(file => {
    const cut = file.path.lastIndexOf('/') + 1
    return <button key={file.path} type="button" className="thread-chip" title={`${file.isNew ? 'New file' : 'Changed'}: ${file.path}`} data-on={steps.some(step => step.index === at && step.target === file.path) || undefined} onClick={() => showStep(file.index)}>
      <FileIcon path={file.path} size={14} /><span>{file.path.slice(cut)}</span>{' '}{file.counted && <Counts additions={file.additions} deletions={file.deletions} />}
    </button>
  })}</div>
}

function Checked({ steps }) {
  const { showChecks } = useBenchActions()
  const { early } = steps[0]
  const summary = checksSummary(checkResults(lastOfEach(steps)))
  return <button type="button" className="thread-line" data-bad={!summary.ok || undefined} onClick={showChecks}>
    <ShieldCheck size={14} aria-hidden="true" /><span>{early ? `Before starting: ${summary.text}` : summary.text}</span>
  </button>
}

function AllWork({ steps, seconds }) {
  const { showWork, showChanges } = useBenchActions()
  const files = editedFiles(steps)
  const sum = name => files.reduce((total, file) => total + file[name], 0)
  return <button type="button" className="thread-line" onClick={() => files.length ? showChanges() : showWork()}>
    <span>{workText(steps)}{seconds >= 1 ? ` in ${duration(seconds)}` : ''}</span>{' '}
    {files.some(file => file.counted) && <Counts additions={sum('additions')} deletions={sum('deletions')} />}
  </button>
}

/** The work between two messages, in a few words. */
export default function Work({ block, at, seconds }) {
  const { type, steps } = block
  if (type === 'work') return <AllWork steps={steps} seconds={seconds} />
  if (type === 'edit') return <Files steps={steps} at={at} />
  if (type === 'check') return <Checked steps={steps} />
  if (type === 'look' && steps.length > 1) return <Group steps={steps} text={looksText(steps)} at={at} />
  if (isLongRun(block)) return <Group steps={steps} text={runsText(steps)} at={at} />
  return steps.map(step => <WorkLineItem key={step.index} step={step} at={at} />)
}

const SHOWN_LINES = 14
const TIME = { hour: '2-digit', minute: '2-digit' }

/** One step with everything about it: when it was, what was thought, and what a command printed. */
export function WorkInFull({ step, at }) {
  const { showStep } = useBenchActions()
  const type = stepType(step)
  const time = step.at > 0 && new Date(step.at * 1000)
  const printed = ((type === 'edit' && step.patch) || step.output || '').trim()
  const lines = printed ? printed.split('\n') : []
  return <div className="thread-full">
    <WorkLineItem step={step} at={at}>{time && <time dateTime={time.toISOString()}>{time.toLocaleTimeString([], TIME)}</time>}</WorkLineItem>
    {type === 'think' && <p className="thread-thought">{step.text}</p>}
    {lines.length > 0 && <div className="thread-output" data-type={type}>
      {type === 'edit' && step.ok ? <pre>{lines.slice(1, SHOWN_LINES + 1).map((line, index) => <span key={index} data-sign={line[0]}>{line}{'\n'}</span>)}</pre> : <TerminalOutput text={lines.slice(-SHOWN_LINES).join('\n')} tone="" />}
      {lines.length > SHOWN_LINES + 1 && <button type="button" onClick={() => showStep(step.index)}>All {lines.length - (type === 'edit' ? 1 : 0)} lines</button>}
    </div>}
  </div>
}
