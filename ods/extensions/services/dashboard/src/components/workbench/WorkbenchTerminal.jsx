import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Loader2, MessageSquarePlus, Play, Square, Terminal as TerminalIcon, Trash2, X } from 'lucide-react'
import { ansiSegments, plainText } from '../../lib/ansi'
import { linkFiles } from '../../lib/fileReferences'
import { useTerminalSession } from './terminalSessions'
import './workbench.css'

const ASKED_LINES = 60
const NO_FILES = []

/** What a command printed, with its colours, and with the project's files as links. */
export function TerminalOutput({ text, files = NO_FILES, project, onOpenFile, tone }) {
  const parts = useMemo(() => ansiSegments(text)
    .flatMap(({ text: piece, ...style }) => linkFiles(piece, files, project).map(part => ({ part, style }))), [text, files, project])
  return <pre className={`orvyn-terminal-output ${tone || ''}`}>{parts.map(({ part, style }, index) => {
      const link = typeof part === 'object'
      const className = [style.color && `is-${style.color}`, style.bold && 'is-bold', style.dim && 'is-dim'].filter(Boolean).join(' ')
      if (link) return <button key={index} type="button" className={`orvyn-terminal-file ${className}`} title={`Open ${part.path}`} onClick={() => onOpenFile?.(part.path, part.line ? { line: part.line } : undefined)}>{part.text}</button>
      return className ? <span key={index} className={className}>{part}</span> : part
  })}</pre>
}

export function failureQuestion({ command, exitCode, output, error }) {
  const lines = plainText([...output.map(part => part.text), error].filter(Boolean).join('')).trimEnd().split('\n')
  return `\`${command}\` failed with exit code ${exitCode}. Find the cause and fix it.\n\n\`\`\`\n${lines.slice(-ASKED_LINES).join('\n')}\n\`\`\`\n`
}

export default function WorkbenchTerminal({ machineId, projectId, files = NO_FILES, request, onOpenFile, onAsk, onClose }) {
  const { entries, history, running, stop, place, run, clear } = useTerminalSession(machineId, projectId)
  const [command, setCommand] = useState('')
  const historyIndex = useRef(-1)
  const draft = useRef('')
  const outputRef = useRef(null)
  const inputRef = useRef(null)
  const last = entries.findLast(entry => !entry.pending && !entry.stopped)
  const atEnd = useRef(true)

  // New output keeps the end in view, unless you scrolled up to read.
  useLayoutEffect(() => {
    if (atEnd.current) outputRef.current.scrollTop = outputRef.current.scrollHeight
  }, [entries])

  // Only when the owner just asked for the terminal, never because it moved.
  useEffect(() => {
    if (!request || request.handled) return
    request.handled = true
    if (request.text) setCommand(request.text)
    inputRef.current?.focus({ preventScroll: true })
  }, [request])

  function submit(event) {
    event.preventDefault()
    const text = command.trim()
    if (!text || running) return
    historyIndex.current = -1
    draft.current = ''
    setCommand('')
    atEnd.current = true
    void run(text)
  }

  function onKeyDown(event) {
    const selected = event.currentTarget.selectionStart !== event.currentTarget.selectionEnd
    if (stop && event.ctrlKey && event.key.toLowerCase() === 'c' && !selected) { event.preventDefault(); stop(); return }
    if (event.key === 'ArrowUp' && history.length) {
      event.preventDefault()
      if (historyIndex.current === -1) { draft.current = command; historyIndex.current = history.length - 1 }
      else historyIndex.current = Math.max(0, historyIndex.current - 1)
      setCommand(history[historyIndex.current])
    }
    if (event.key === 'ArrowDown' && historyIndex.current !== -1) {
      event.preventDefault()
      historyIndex.current = historyIndex.current < history.length - 1 ? historyIndex.current + 1 : -1
      setCommand(historyIndex.current === -1 ? draft.current : history[historyIndex.current])
    }
  }

  return <section aria-label="Workbench terminal" data-testid="workbench-terminal" className="orvyn-terminal orvyn-terminal-mono">
    <header>
      <TerminalIcon size={13} aria-hidden="true" />
      <strong>Terminal</strong>
      <span className="orvyn-terminal-place" title={machineId}>{[projectId, place].filter(Boolean).join('/')}</span>
      {last && <span data-testid="terminal-exit-pill" className={`orvyn-exit tabular-nums ${last.exitCode === 0 ? '' : 'text-[#F43F5E]'}`}>exit {last.exitCode}</span>}
      <button type="button" className="orvyn-icon-btn" onClick={clear} aria-label="Clear terminal" title="Clear"><Trash2 size={13} aria-hidden="true" /></button>
      <button type="button" className="orvyn-icon-btn" onClick={onClose} aria-label="Close terminal" title="Close"><X size={14} aria-hidden="true" /></button>
    </header>
    <div ref={outputRef} className="orvyn-terminal-log" onScroll={({ currentTarget: log }) => { atEnd.current = log.scrollHeight - log.scrollTop - log.clientHeight < 24 }}>
      {entries.length === 0 && <p className="orvyn-terminal-note">Run a command in {projectId || 'this project'}. The up arrow brings back earlier ones.</p>}
      {entries.map(entry => {
        const failed = !entry.pending && !entry.stopped && entry.exitCode !== 0
        return <div key={entry.id} className="orvyn-terminal-entry">
          <p className="orvyn-terminal-command"><span aria-hidden="true">$</span><b>{entry.command}</b>
            {entry.pending && <Loader2 size={12} className="animate-spin" role="img" aria-label="Running" />}
            {entry.seconds >= 1 && <small className="tabular-nums">{entry.seconds.toFixed(entry.seconds < 10 ? 1 : 0)}s</small>}
          </p>
          {entry.cut && <p className="orvyn-terminal-note">Showing the end of a long output.</p>}
          {/* Many tools print notices on stderr: only a failed command makes them an error. */}
          {entry.output.map((part, index) => <TerminalOutput key={index} text={part.text} files={files} project={projectId} onOpenFile={onOpenFile} tone={part.stream === 'stdout' ? '' : failed ? 'is-error' : 'is-notice'} />)}
          {entry.stopped && <p className="orvyn-terminal-note">Stopped</p>}
          {entry.error && <p className="orvyn-terminal-output is-error">{entry.error}</p>}
          {failed && onAsk && <button type="button" className="orvyn-btn-ghost" onClick={() => onAsk(failureQuestion(entry))}><MessageSquarePlus size={13} aria-hidden="true" />Ask Orvyn to fix this</button>}
        </div>
      })}
    </div>
    <form onSubmit={submit}>
      <span aria-hidden="true">{place ? `${place} $` : '$'}</span>
      <input ref={inputRef} type="text" value={command} placeholder="Run command…" aria-label="Run command" autoComplete="off" autoCapitalize="off" spellCheck={false}
        onChange={event => { historyIndex.current = -1; setCommand(event.target.value) }} onKeyDown={onKeyDown} />
      {stop ? <button type="button" onClick={stop} aria-label="Stop command" title="Stop (Ctrl+C)"><Square size={10} aria-hidden="true" /><span>Stop</span></button>
        : <button type="submit" disabled={running || !command.trim()} aria-label="Execute command"><Play size={11} aria-hidden="true" /><span>Run</span></button>}
    </form>
  </section>
}
