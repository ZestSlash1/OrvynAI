import { useEffect, useState } from 'react'
import { BookOpen, Check, Copy, FileCode2, FilePlus2, Globe, ListChecks, Loader2, PencilLine, Search, ShieldCheck, Sparkles, Terminal, Wrench } from 'lucide-react'
import { copyText } from '../../../lib/copyText'
import { describeStep, duration, stepType } from '../../../lib/taskStory'
import { useTaskFile } from '../../../hooks/useTaskFile'
import { DiffRows } from '../../workbench/GitDiffViewer'
import { useHighlighter } from '../../workbench/useHighlighter'
import { TerminalOutput } from '../../workbench/WorkbenchTerminal'
import CodeText from './CodeText'

const ICONS = { read: BookOpen, list: BookOpen, grep: Search, glob: Search, webfetch: Globe, bash: Terminal, write: FilePlus2, todowrite: ListChecks }
export function stepIcon(step) {
  if (step.kind === 'check') return ShieldCheck
  if (step.kind === 'think') return Sparkles
  return ICONS[step.tool] || (stepType(step) === 'edit' ? PencilLine : Wrench)
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  return <button type="button" className="orvyn-icon-btn" aria-label={copied ? 'Copied' : 'Copy'} title={copied ? 'Copied' : 'Copy'} onClick={() => copyText(text).then(() => setCopied(true), () => setCopied(false))}>
    {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
  </button>
}

export function Counts({ additions, deletions }) {
  return <span className="orvyn-review-counts tabular-nums"><b className="is-add">+{additions}</b> <b className="is-remove">−{deletions}</b></span>
}

function PathName({ path }) {
  const cut = path.lastIndexOf('/') + 1
  return <code title={path}><small>{path.slice(0, cut)}</small>{path.slice(cut)}</code>
}

/** The line above the screen: what you are looking at. */
function Caption({ icon: Icon, verb, children, copy }) {
  return <header className="screen-caption"><Icon size={14} aria-hidden="true" /><span className="screen-what">{verb && <span>{verb}</span>} {children}</span>{copy && <CopyButton text={copy} />}</header>
}

function StepCaption({ step, copy }) {
  const { verb, what, code } = describeStep(step)
  const isFile = ['edit', 'look'].includes(stepType(step)) && !['grep', 'glob', 'webfetch'].includes(step.tool)
  return <Caption icon={stepIcon(step)} verb={verb} copy={copy}>
    {what && (isFile ? <PathName path={what} /> : code ? <code>{what}</code> : what)}
    {step.additions != null && <Counts additions={step.additions} deletions={step.deletions} />}
    {step.new && <small className="screen-tag">New file</small>}
    {step.ok === false && <small className="screen-tag" data-bad={step.kind !== 'check' || step.broke || undefined}>{step.kind === 'check' && !step.broke ? 'Failed as before' : 'Failed'}</small>}
    {step.kind !== 'think' && step.seconds >= 1 && <small className="tabular-nums">{duration(step.seconds)}</small>}
  </Caption>
}

function Quiet({ children, spin }) {
  return <div className="screen-quiet">{spin && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{children}</div>
}

// A file of the copy, as it is now. `without` says something else when it cannot be shown.
function FileNow({ task, path, version, reading, note, without }) {
  const { file, error, loading } = useTaskFile(task.id, path, version)
  if (loading) return <Quiet spin>Opening {path.split('/').pop()}…</Quiet>
  if (!file) return <Quiet>{without}<p>{error}</p></Quiet>
  return <div className="screen-body" tabIndex={0} role="region" aria-label={path}>
    {note && <p className="screen-note">{note}</p>}
    <CodeText text={file.text} path={path} reading={reading} />
    {file.cut && <p className="screen-note">This file goes on. It is too long to show all of it here.</p>}
  </div>
}

function Command({ step }) {
  const nothing = step.kind === 'check' && step.ok ? 'It passed.' : 'It printed nothing.'
  return <div className="screen-body screen-terminal" tabIndex={0} role="region" aria-label="What the command printed">
    <p className="screen-command"><span aria-hidden="true">$</span><code>{step.target}</code></p>
    {step.output?.trim() ? <TerminalOutput text={step.output.trimEnd()} tone="" /> : <p className="screen-note">{nothing}</p>}
  </div>
}

function Edit({ step, task, version, arriving, onShowChanges }) {
  const highlight = useHighlighter()
  if (!step.ok) return <div className="screen-body screen-terminal"><TerminalOutput text={step.output || 'This edit did not work.'} tone="" /><p className="screen-note">Nothing was changed. Orvyn tries again when this happens.</p></div>
  if (!step.patch) return <FileNow task={task} path={step.target} version={version} note="This is the file as it is now. Which lines this step changed was not kept yet when it was made."
    without={<><strong>Which lines this step changed was not kept</strong><button type="button" className="orvyn-btn-ghost" onClick={() => onShowChanges(step.target)}>See all changes in this file</button></>} />
  return <div className="screen-body orvyn-review" data-new={step.new || step.additions == null || undefined} data-arriving={arriving || undefined} tabIndex={0} role="region" aria-label={`What changed in ${step.target}`}>
    <DiffRows file={{ path: step.target, patch: step.patch }} highlight={highlight} arriving={arriving} />
    {step.cut && <p className="screen-note">This change goes on. <button type="button" onClick={() => onShowChanges(step.target)}>See all of it</button></p>}
  </div>
}

function Look({ step, task, version, arriving }) {
  if (step.tool === 'webfetch') return <Quiet><p>Orvyn read this page.</p><a href={/^https?:/.test(step.target) ? step.target : undefined} target="_blank" rel="noopener noreferrer">{step.target}</a></Quiet>
  if (step.output) return <div className="screen-body screen-terminal" tabIndex={0} role="region" aria-label="What was found"><TerminalOutput text={step.output.trimEnd()} tone="" /></div>
  if (step.tool !== 'read' || /^(|\.|\/work)$/.test(step.target)) return <Quiet><p>Orvyn looked around here to find its way.</p></Quiet>
  return <FileNow task={task} path={step.target} version={version} reading={arriving} />
}

const DONE = 'completed'
function ToDo({ step }) {
  if (!step.items?.length) return <Quiet><p>Orvyn keeps a list of what is left to do.</p></Quiet>
  return <ul className="screen-body screen-todo">{step.items.map((item, index) => <li key={index} data-state={item.state}><span aria-hidden="true">{item.state === DONE && <Check size={11} />}</span>{item.text}{item.state === DONE && <span className="sr-only">, done</span>}</li>)}</ul>
}

/** One step of the work, as large as the panel: the code it wrote, what it read, or what a command printed. */
export default function StepView({ step, ...more }) {
  const type = stepType(step)
  const copy = type === 'run' || type === 'check' ? step.output : type === 'edit' && step.patch ? step.patch.split('\n').filter(line => /^[+ ]/.test(line)).map(line => line.slice(1)).join('\n') : ''
  return <>
    <StepCaption step={step} copy={copy} />
    {type === 'edit' ? <Edit step={step} {...more} /> : type === 'run' || type === 'check' ? <Command step={step} />
      : type === 'think' ? <p className="screen-body screen-thought" tabIndex={0}>{step.text}</p> : type === 'todo' ? <ToDo step={step} /> : <Look step={step} {...more} />}
  </>
}

/** Something else that you asked to see beside the conversation: a file, or code from a message. */
export function SubjectView({ subject, task, version }) {
  if (subject.path) return <><Caption icon={BookOpen}><PathName path={subject.path} /></Caption><FileNow task={task} path={subject.path} version={version} /></>
  return <><Caption icon={FileCode2} verb="From the conversation" copy={subject.text} /><div className="screen-body" tabIndex={0} role="region" aria-label="Code from the conversation"><CodeText text={subject.text} language={subject.language} /></div></>
}
