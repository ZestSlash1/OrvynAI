import { useEffect, useRef, useState } from 'react'
import { Loader2, Play, Terminal as TerminalIcon, Trash2, X } from 'lucide-react'
import { execMachineCommand } from '../../lib/machinesApi'
import './workbench.css'

let entryCounter = 0
function nextEntryId() {
  entryCounter += 1
  return `term-${entryCounter}`
}

export default function WorkbenchTerminal({ machineId, projectId, onClose }) {
  const [command, setCommand] = useState('')
  const [entries, setEntries] = useState([])
  const [running, setRunning] = useState(false)
  const [lastExitCode, setLastExitCode] = useState(null)
  const [history, setHistory] = useState([])

  const historyIndexRef = useRef(-1)
  const draftRef = useRef('')
  const outputRef = useRef(null)
  const inputRef = useRef(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight
    }
  }, [entries])

  const handleClear = () => {
    setEntries([])
    setLastExitCode(null)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const trimmed = command.trim()
    if (!trimmed || running) return

    setHistory(prev => (prev[prev.length - 1] === trimmed ? prev : [...prev, trimmed]))
    historyIndexRef.current = -1
    draftRef.current = ''
    setCommand('')
    setRunning(true)

    const id = nextEntryId()
    setEntries(prev => [...prev, { id, command: trimmed, pending: true, stdout: '', stderr: '', exitCode: null, error: '' }])

    try {
      const result = await execMachineCommand(machineId, { project: projectId, command: trimmed })
      if (!mountedRef.current) return
      const exitCode = Number.isInteger(result?.exit_code) ? result.exit_code : 0
      const stdout = typeof result?.stdout === 'string' ? result.stdout : ''
      const stderr = typeof result?.stderr === 'string' ? result.stderr : ''
      setLastExitCode(exitCode)
      setEntries(prev =>
        prev.map(entry =>
          entry.id === id
            ? { ...entry, pending: false, stdout, stderr, exitCode, error: '' }
            : entry
        )
      )
    } catch (error) {
      if (!mountedRef.current) return
      const exitCode = Number.isInteger(error?.status) && error.status > 0 ? error.status : 1
      setLastExitCode(exitCode)
      setEntries(prev =>
        prev.map(entry =>
          entry.id === id
            ? { ...entry, pending: false, exitCode, error: error?.message || 'Command execution failed' }
            : entry
        )
      )
    } finally {
      if (mountedRef.current) {
        setRunning(false)
        inputRef.current?.focus?.()
      }
    }
  }

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowUp') {
      if (!history.length) return
      event.preventDefault()
      if (historyIndexRef.current === -1) {
        draftRef.current = command
        historyIndexRef.current = history.length - 1
      } else {
        historyIndexRef.current = Math.max(0, historyIndexRef.current - 1)
      }
      setCommand(history[historyIndexRef.current] ?? '')
      return
    }
    if (event.key === 'ArrowDown') {
      if (historyIndexRef.current === -1) return
      event.preventDefault()
      if (historyIndexRef.current < history.length - 1) {
        historyIndexRef.current += 1
        setCommand(history[historyIndexRef.current] ?? '')
      } else {
        historyIndexRef.current = -1
        setCommand(draftRef.current)
      }
    }
  }

  return (
    <section
      aria-label="Workbench terminal"
      data-testid="workbench-terminal"
      className="orvyn-terminal-mono flex h-[220px] shrink-0 flex-col border-t border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-surface,#12141A)] text-[var(--orvyn-text-primary,#F5F6F8)]"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#0D0E12)] px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon size={13} className="shrink-0 text-[var(--orvyn-text-secondary,#98A0B0)]" aria-hidden="true" />
          <span className="font-medium text-[var(--orvyn-text-primary,#F5F6F8)]">Terminal</span>
          {projectId && (
            <span className="orvyn-terminal-mono truncate font-mono text-[11px] text-[var(--orvyn-text-muted,#5B6270)]">
              {machineId ? `${machineId} / ${projectId}` : projectId}
            </span>
          )}
          {lastExitCode !== null && (
            <span
              data-testid="terminal-exit-pill"
              className={`orvyn-terminal-mono inline-flex items-center rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
                lastExitCode === 0
                  ? 'border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-elevated,#181B22)] text-[var(--orvyn-text-secondary,#98A0B0)]'
                  : 'border-[#F43F5E]/40 bg-[#F43F5E]/10 text-[#F43F5E]'
              }`}
            >
              exit {lastExitCode}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear terminal"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--orvyn-text-secondary,#98A0B0)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] hover:text-[var(--orvyn-text-primary,#F5F6F8)]"
          >
            <Trash2 size={12} aria-hidden="true" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close terminal"
            className="inline-flex items-center justify-center rounded-md p-1 text-[var(--orvyn-text-secondary,#98A0B0)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] hover:text-[var(--orvyn-text-primary,#F5F6F8)]"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={outputRef}
        className="orvyn-terminal-mono min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[12px] leading-[1.5] tabular-nums"
      >
        {entries.length === 0 ? (
          <p className="text-[11px] text-[var(--orvyn-text-muted,#5B6270)]">
            Run a command in {projectId || 'this project'}. Use ↑/↓ for history.
          </p>
        ) : (
          <div className="space-y-2">
            {entries.map(entry => (
              <div key={entry.id} className="space-y-1">
                <div className="flex items-center gap-2 text-[var(--orvyn-text-secondary,#98A0B0)]">
                  <span className="orvyn-terminal-mono select-none text-[var(--orvyn-text-muted,#5B6270)]">$</span>
                  <span className="orvyn-terminal-mono text-[var(--orvyn-text-primary,#F5F6F8)]">{entry.command}</span>
                  {entry.pending && (
                    <Loader2 size={11} className="animate-spin text-[var(--orvyn-text-muted,#5B6270)]" aria-hidden="true" />
                  )}
                </div>
                {entry.stdout && (
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12px] text-[var(--orvyn-text-primary,#F5F6F8)]">
                    {entry.stdout}
                  </pre>
                )}
                {entry.stderr && (
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12px] text-[#F43F5E]">
                    {entry.stderr}
                  </pre>
                )}
                {entry.error && (
                  <p className="orvyn-terminal-mono font-mono text-[12px] text-[#F43F5E]">{entry.error}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#0D0E12)] px-3 py-1.5"
      >
        <span className="orvyn-terminal-mono select-none font-mono text-xs text-[var(--orvyn-text-muted,#5B6270)]">$</span>
        <input
          ref={inputRef}
          type="text"
          value={command}
          onChange={event => {
            historyIndexRef.current = -1
            setCommand(event.target.value)
          }}
          onKeyDown={handleKeyDown}
          placeholder="Run command…"
          aria-label="Run command"
          className="orvyn-terminal-mono min-w-0 flex-1 bg-transparent font-mono text-xs text-[var(--orvyn-text-primary,#F5F6F8)] placeholder:text-[var(--orvyn-text-muted,#5B6270)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={running || !command.trim()}
          aria-label="Execute command"
          className="orvyn-terminal-mono inline-flex items-center gap-1 rounded-md border border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-elevated,#181B22)] px-2 py-1 font-mono text-[11px] font-medium text-[var(--orvyn-text-primary,#F5F6F8)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] disabled:opacity-40"
        >
          <Play size={11} aria-hidden="true" />
          <span>Run</span>
        </button>
      </form>
    </section>
  )
}
