import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Code2, FolderOpen, GitCompareArrows, MessageSquare, PanelRight, Terminal, X } from 'lucide-react'
import ProjectsHub from './ProjectsHub'
import WorkbenchEditor from './WorkbenchEditor'
import WorkbenchExplorer from './WorkbenchExplorer'
import GitDiffViewer, { mergeDiffFiles } from './GitDiffViewer'
import WorkbenchTerminal from './WorkbenchTerminal'
import { getMachineGitDiff } from '../../lib/machinesApi'
import { useWorkbench } from './WorkbenchContext'
import './workbench.css'

const SIZES_KEY = 'orvyn.workbench-sizes.v1'
const CHAT = { min: 360, max: 920, initial: 460 }

function readSizes() {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(SIZES_KEY) || '{}')
    return { chat: Number.isFinite(value.chat) ? value.chat : CHAT.initial }
  } catch { return { chat: CHAT.initial } }
}

function clamp(value, { min, max }) { return Math.max(min, Math.min(max, value)) }

// A vertical drag handle; direction 1 grows the pane to its left, -1 the pane to its right.
function PaneResizer({ label, value, limits, direction, onChange, onDragging }) {
  const drag = useRef(null)
  const end = event => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    onDragging(false)
  }
  return <div className="orvyn-resizer" role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
    aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={Math.round(value)}
    onPointerDown={event => {
      if (event.button !== 0) return
      drag.current = { pointerId: event.pointerId, x: event.clientX, start: value }
      event.currentTarget.setPointerCapture(event.pointerId)
      onDragging(true)
      event.preventDefault()
    }}
    onPointerMove={event => {
      if (drag.current?.pointerId !== event.pointerId) return
      onChange(clamp(drag.current.start + direction * (event.clientX - drag.current.x), limits))
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => onChange(limits.initial)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      onChange(clamp(value + direction * (event.key === 'ArrowRight' ? 24 : -24), limits))
    }} />
}

const MOBILE_PANES = [
  { id: 'code', label: 'Code', icon: Code2 },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
]

export default function OrvynWorkbench({ chat }) {
  const {
    workspace, editor, mode, setMode, mobile, mobilePane, setMobilePane,
    codeView, openHub, filesOpen, setFilesOpen, diffsOpen, setDiffsOpen,
    terminalOpen, setTerminalOpen, activeMachineId, activeProjectId, streamedChanges,
  } = useWorkbench()
  const [sizes, setSizes] = useState(readSizes)
  const [resizing, setResizing] = useState(false)
  const [gitDiffFiles, setGitDiffFiles] = useState([])
  const [liveDiffCount, setLiveDiffCount] = useState(null)

  useEffect(() => {
    try { globalThis.localStorage?.setItem(SIZES_KEY, JSON.stringify(sizes)) } catch { /* Session-only sizes. */ }
  }, [sizes])

  const isProjectBound = Boolean(activeProjectId && activeProjectId !== '__unassigned__')

  useEffect(() => {
    setLiveDiffCount(null)
    if (!isProjectBound || !activeMachineId || !activeProjectId) {
      setGitDiffFiles([])
      return undefined
    }
    const controller = new AbortController()
    getMachineGitDiff(activeMachineId, activeProjectId, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        setGitDiffFiles(Array.isArray(data?.files) ? data.files : [])
      })
      .catch(() => {
        if (!controller.signal.aborted) setGitDiffFiles([])
      })
    return () => controller.abort()
  }, [isProjectBound, activeMachineId, activeProjectId])

  const mergedDiffCount = useMemo(
    () => mergeDiffFiles(gitDiffFiles, streamedChanges).length,
    [gitDiffFiles, streamedChanges]
  )
  const diffCount = diffsOpen && liveDiffCount !== null ? liveDiffCount : mergedDiffCount
  const hasFiles = editor.tabs.length > 0
  const showHub = codeView !== 'files'
  const showEditor = mobile ? mobilePane === 'code' : mode === 'code' || (mode === 'split' && hasFiles)
  const showChat = mobile ? mobilePane === 'chat' : mode !== 'code'
  const hidden = visible => visible ? undefined : ''
  const machineLabel = activeMachineId || 'Orvyn Uploads'
  const projectLabel = activeProjectId || workspace.project || 'General'

  const toggleBtnClass = active => `inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
    active
      ? 'border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))] bg-[var(--orvyn-bg-elevated,#181B22)] text-[var(--orvyn-text-primary,#F5F6F8)]'
      : 'border-[var(--orvyn-border,rgba(255,255,255,0.1))] text-[var(--orvyn-text-secondary,#b4b8c2)] hover:text-[var(--orvyn-text-primary,#f4f4f5)]'
  }`

  return <div className="orvyn-workbench" data-mode={mode} data-editor={showEditor ? 'open' : 'closed'} data-mobile={mobile ? mobilePane : undefined} data-resizing={resizing || undefined}
    style={{ '--orvyn-chat-w': `${sizes.chat}px` }}>
    {mobile && <div className="orvyn-mobile-bar md:hidden flex items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-3 py-1.5 text-xs shrink-0">
      <div className="flex min-w-[76px] items-center">
        {mobilePane === 'chat' && (
          <button
            type="button"
            onClick={() => { openHub(); setMobilePane('code') }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[var(--orvyn-text-secondary,#b4b8c2)] hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.06))] hover:text-[var(--orvyn-text-primary,#f4f4f5)]"
          >
            <ArrowLeft size={13} />
            <span>Projects</span>
          </button>
        )}
      </div>
      <div className="orvyn-mobile-panes" role="tablist" aria-label="Workbench panes">
        {MOBILE_PANES.map(item => <button key={item.id} type="button" role="tab" aria-selected={mobilePane === item.id} onClick={() => {
          if (item.id === 'code') openHub()
          setMobilePane(item.id)
        }}>
          {mobilePane === item.id && <motion.span layoutId="mobile-pane-pill" className="orvyn-mode-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} aria-hidden="true" />}
          <item.icon size={14} /><span>{item.label}</span>
        </button>)}
      </div>
      <div className="flex min-w-[76px] items-center justify-end">
        {mobilePane === 'chat' && isProjectBound && (
          <button
            type="button"
            aria-expanded={filesOpen}
            onClick={() => setFilesOpen(value => !value)}
            className={toggleBtnClass(filesOpen)}
          >
            <FolderOpen size={12} />
            <span>Files</span>
          </button>
        )}
      </div>
    </div>}
    <section className="orvyn-pane orvyn-pane-editor" data-open={showEditor || undefined} aria-label={showHub ? 'Projects Hub' : 'Code editor'} aria-hidden={showEditor ? undefined : 'true'} inert={hidden(showEditor)}>
      {!mobile && mode === 'code' && <button type="button" className="orvyn-show-chat" onClick={() => setMode('split')} title="Show the chat next to the code (Alt+2)">
        <PanelRight size={14} /><span>Show chat</span>
      </button>}
      <div className="orvyn-pane-inner">
        {showHub ? <ProjectsHub /> : <WorkbenchEditor project={workspace.project} editor={editor} mode={mode} />}
      </div>
    </section>
    <section className="orvyn-pane orvyn-pane-chat" data-open={showChat || undefined} aria-label="Orvyn chat" aria-hidden={showChat ? undefined : 'true'} inert={hidden(showChat)}>
      {!mobile && mode === 'split' && showEditor && <PaneResizer label="Resize chat" value={sizes.chat} limits={CHAT} direction={-1} onDragging={setResizing} onChange={chatWidth => setSizes(current => ({ ...current, chat: chatWidth }))} />}
      <div className="orvyn-pane-inner orvyn-chat-inner flex flex-col min-h-0">
        {isProjectBound && (
          <div className="orvyn-chat-bar hidden md:flex items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-3 py-1.5 text-xs shrink-0">
            <button
              type="button"
              onClick={() => { openHub(); if (mobile) setMobilePane('code') }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[var(--orvyn-text-secondary,#b4b8c2)] hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.06))] hover:text-[var(--orvyn-text-primary,#f4f4f5)]"
            >
              <ArrowLeft size={13} />
              <span>Projects</span>
            </button>
            <span className="truncate text-[11px] font-medium text-[var(--orvyn-text-muted,#8e929b)]">
              {machineLabel} / <strong className="text-[var(--orvyn-text-primary,#f4f4f5)]">{projectLabel}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-expanded={filesOpen}
                onClick={() => setFilesOpen(value => !value)}
                className={toggleBtnClass(filesOpen)}
              >
                <FolderOpen size={12} />
                <span>Files</span>
              </button>
              <button
                type="button"
                aria-expanded={diffsOpen}
                onClick={() => setDiffsOpen(value => !value)}
                className={toggleBtnClass(diffsOpen)}
              >
                <GitCompareArrows size={12} />
                <span>Diffs</span>
                {diffCount > 0 && (
                  <span
                    data-testid="diffs-count-badge"
                    className="ml-0.5 rounded-full bg-[var(--orvyn-bg-hover,#1E222B)] px-1.5 text-[10px] font-medium tabular-nums text-[var(--orvyn-text-primary,#F5F6F8)]"
                  >
                    {diffCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-expanded={terminalOpen}
                onClick={() => setTerminalOpen(value => !value)}
                className={toggleBtnClass(terminalOpen)}
              >
                <Terminal size={12} />
                <span>Terminal</span>
              </button>
            </div>
          </div>
        )}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className={isProjectBound ? 'min-w-0 flex-1 flex flex-col min-h-0' : 'orvyn-chat-calm min-w-0 flex-1 flex flex-col min-h-0 mx-auto w-full max-w-[740px]'}>{chat}</div>
          {!mobile && isProjectBound && diffsOpen && (
            <aside aria-label="Git diffs" className="flex w-[400px] max-w-[50%] shrink-0 flex-col border-l border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#0D0E12)] overflow-hidden">
              <GitDiffViewer
                machineId={activeMachineId}
                projectId={activeProjectId}
                streamedChanges={streamedChanges}
                onCountChange={setLiveDiffCount}
                onClose={() => setDiffsOpen(false)}
              />
            </aside>
          )}
          {!mobile && isProjectBound && filesOpen && (
            <aside aria-label="Project files" className="flex w-[360px] max-w-[48%] shrink-0 flex-col border-l border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] overflow-hidden">
              <div className="min-h-0 flex-1 overflow-y-auto border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))]">
                <WorkbenchExplorer />
              </div>
              {hasFiles && (
                <div className="min-h-0 flex-1 overflow-hidden">
                  <WorkbenchEditor project={workspace.project} editor={editor} mode={mode} />
                </div>
              )}
            </aside>
          )}
        </div>
        {isProjectBound && terminalOpen && (
          <WorkbenchTerminal
            key={`${activeMachineId || ''}:${activeProjectId || ''}`}
            machineId={activeMachineId}
            projectId={activeProjectId}
            onClose={() => setTerminalOpen(false)}
          />
        )}
      </div>
    </section>
    {mobile && isProjectBound && diffsOpen && (
      <div role="dialog" aria-modal="true" aria-label="Git diffs" className="fixed inset-0 z-50 flex flex-col bg-[var(--orvyn-bg-void,#0c0d10)]">
        <GitDiffViewer
          machineId={activeMachineId}
          projectId={activeProjectId}
          streamedChanges={streamedChanges}
          onCountChange={setLiveDiffCount}
          onClose={() => setDiffsOpen(false)}
        />
      </div>
    )}
    {mobile && isProjectBound && filesOpen && (
      <div role="dialog" aria-modal="true" aria-label="Project files" className="fixed inset-0 z-50 flex flex-col bg-[var(--orvyn-bg-void,#0c0d10)]">
        <div className="flex items-center justify-between border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-3 py-2 text-xs">
          <span className="font-medium text-[var(--orvyn-text-primary,#f4f4f5)]">{machineLabel} / {projectLabel}</span>
          <button type="button" aria-label="Close files" onClick={() => setFilesOpen(false)} className="rounded p-1 text-[var(--orvyn-text-muted,#8e929b)] hover:text-white">
            <X size={15} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))]">
          <WorkbenchExplorer />
        </div>
        {hasFiles && (
          <div className="min-h-0 flex-1 overflow-hidden">
            <WorkbenchEditor project={workspace.project} editor={editor} mode={mode} />
          </div>
        )}
      </div>
    )}
  </div>
}