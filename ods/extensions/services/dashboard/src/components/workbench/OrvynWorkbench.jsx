import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Code2, FolderOpen, GitCompareArrows, MessageSquare, Terminal, X } from 'lucide-react'
import ProjectsHome from '../tasks/ProjectsHome'
import WorkbenchEditor from './WorkbenchEditor'
import WorkbenchExplorer from './WorkbenchExplorer'
import GitDiffViewer from './GitDiffViewer'
import QuickOpen from './QuickOpen'
import Sheet from './Sheet'
import WorkbenchTerminal from './WorkbenchTerminal'
import { askComposer } from '../../lib/orvynWorkbench'
import { useProjectFiles } from './useProjectFiles'
import { useWorkbench } from './WorkbenchContext'
import './workbench.css'

const SIZES_KEY = 'orvyn.workbench-sizes.v1'
const CHAT = { min: 360, max: 920, initial: 520 }
const TERMINAL = { min: 120, max: 640, initial: 240 }

function clamp(value, { min, max }) { return Math.max(min, Math.min(max, value)) }
function readSizes() {
  const size = (value, limits) => Number.isFinite(value) ? clamp(value, limits) : limits.initial
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(SIZES_KEY) || '{}')
    return { chat: size(value.chat, CHAT), terminal: size(value.terminal, TERMINAL) }
  } catch { return { chat: CHAT.initial, terminal: TERMINAL.initial } }
}

// A drag handle on the edge of a pane that grows when it is pulled away from it:
// left for the chat, up for the terminal. Double-click restores the usual size.
function PaneResizer({ label, value, limits, across = false, onChange, onDragging }) {
  const drag = useRef(null)
  const at = event => across ? event.clientY : event.clientX
  const end = event => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    onDragging(false)
  }
  return <div className={`orvyn-resizer ${across ? 'is-across' : ''}`} role="separator" aria-orientation={across ? 'horizontal' : 'vertical'} aria-label={label} tabIndex={0}
    aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={Math.round(value)}
    onPointerDown={event => {
      if (event.button !== 0) return
      drag.current = { pointerId: event.pointerId, from: at(event), start: value }
      event.currentTarget.setPointerCapture(event.pointerId)
      onDragging(true)
      event.preventDefault()
    }}
    onPointerMove={event => {
      if (drag.current?.pointerId !== event.pointerId) return
      onChange(clamp(drag.current.start - (at(event) - drag.current.from), limits))
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => onChange(limits.initial)}
    onKeyDown={event => {
      const grow = across ? 'ArrowUp' : 'ArrowLeft'
      const shrink = across ? 'ArrowDown' : 'ArrowRight'
      if (event.key !== grow && event.key !== shrink) return
      event.preventDefault()
      onChange(clamp(value + (event.key === grow ? 24 : -24), limits))
    }} />
}

const MOBILE_PANES = [
  { id: 'code', label: 'Code', icon: Code2 },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
]

function BarToggle({ icon: Icon, label, open, count = 0, title, onClick }) {
  return <button type="button" className="orvyn-bar-toggle" aria-expanded={open} title={title} onClick={onClick}>
    <Icon size={13} aria-hidden="true" /><span>{label}</span>
    {count > 0 && <span data-testid="changes-count-badge" className="orvyn-count tabular-nums">{count}</span>}
  </button>
}

export default function OrvynWorkbench({ chat }) {
  const {
    workspace, editor, mode, setMode, mobile, mobilePane, setMobilePane, codeView, setCodeView, openHub,
    filesOpen, setFilesOpen, diffsOpen, setDiffsOpen, terminalOpen, setTerminalOpen, terminalRequest,
    quickOpen, setQuickOpen, codePane, openChanges, toggleFiles, toggleChanges, toggleTerminal, git, changedFiles, focusedChange,
    isProjectBound, activeMachineId, activeProjectId,
  } = useWorkbench()
  const [sizes, setSizes] = useState(readSizes)
  const [resizing, setResizing] = useState(false)
  const projectFiles = useProjectFiles()

  useEffect(() => {
    try { globalThis.localStorage?.setItem(SIZES_KEY, JSON.stringify(sizes)) } catch { /* Session-only sizes. */ }
  }, [sizes])

  const showHub = codeView !== 'files'
  const showEditor = mobile ? mobilePane === 'code' : codePane !== null
  const showChat = mobile ? mobilePane === 'chat' : mode !== 'code'
  const hidden = visible => visible ? undefined : ''
  const machineLabel = activeMachineId || 'Orvyn Uploads'
  const projectLabel = activeProjectId || workspace.project || 'General'

  // Questions about the code are asked in the chat, so bring it into view.
  const ask = text => {
    if (mobile) { setDiffsOpen(false); setMobilePane('chat') }
    else if (mode === 'code') setMode('split')
    askComposer(text)
  }
  const review = <GitDiffViewer files={changedFiles} isGit={git.isGit} loading={git.loading} error={git.error} focus={focusedChange}
    onRefresh={git.refresh} onOpenFile={(path, position) => { if (mobile) setDiffsOpen(false); editor.open(path, position) }}
    onAsk={file => ask(`About my change in \`${file.path}\`: `)}
    onReview={files => ask(`Review my uncommitted changes in ${projectLabel}. Look for bugs, missing cases and anything unclear, and say which file and line each point is about.\n\nChanged files: ${files.map(file => `\`${file.path}\``).join(', ')}`)}
    onClose={mobile ? () => setDiffsOpen(false) : undefined} />

  const terminalBeside = !mobile && codePane !== null && codePane !== 'hub'
  const terminal = isProjectBound && terminalOpen && <div className="orvyn-terminal-dock" style={{ '--orvyn-terminal-h': `${sizes.terminal}px` }}>
    {!mobile && <PaneResizer across label="Resize terminal" value={sizes.terminal} limits={TERMINAL} onDragging={setResizing} onChange={height => setSizes(current => ({ ...current, terminal: height }))} />}
    <WorkbenchTerminal key={`${activeMachineId || ''}:${activeProjectId || ''}`} machineId={activeMachineId} projectId={activeProjectId} files={projectFiles}
      request={terminalRequest} onOpenFile={editor.open} onAsk={ask} onClose={() => setTerminalOpen(false)} />
  </div>

  const editorPane = <WorkbenchEditor project={workspace.project} machineId={activeMachineId} editor={editor} mode={mode} onShowChat={!mobile && mode === 'code' ? () => setMode('split') : undefined}
    onToggleTerminal={!mobile && mode === 'code' && isProjectBound ? toggleTerminal : undefined} terminalOpen={terminalOpen}
    changes={!mobile && isProjectBound ? { files: changedFiles, active: codePane === 'changes', onOpen: openChanges, view: review } : null} />

  return <div className="orvyn-workbench" data-mode={mode} data-editor={showEditor ? 'open' : 'closed'} data-mobile={mobile ? mobilePane : undefined} data-resizing={resizing || undefined}
    data-project={isProjectBound || undefined} style={{ '--orvyn-chat-w': `${sizes.chat}px` }}>
    {mobile && <div className="orvyn-mobile-bar md:hidden flex items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-3 py-1.5 text-xs shrink-0">
      <div className="flex min-w-[76px] items-center">
        <button type="button" className="orvyn-bar-back" onClick={() => { openHub(); setMobilePane('code') }}><ArrowLeft size={13} aria-hidden="true" /><span>Projects</span></button>
      </div>
      <div className="orvyn-mobile-panes" role="tablist" aria-label="Workbench panes">
        {MOBILE_PANES.map(item => <button key={item.id} type="button" role="tab" aria-selected={mobilePane === item.id} onClick={() => {
          // Back to the file that was open; without one, the list of projects.
          if (item.id === 'code') { if (editor.tabs.length) setCodeView('files'); else openHub() }
          setMobilePane(item.id)
        }}>
          {mobilePane === item.id && <motion.span layoutId="mobile-pane-pill" className="orvyn-mode-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} aria-hidden="true" />}
          <item.icon size={14} /><span>{item.label}</span>
        </button>)}
      </div>
      <div className="flex min-w-[76px] items-center justify-end gap-1">
        {isProjectBound && <>
          <button type="button" className="orvyn-bar-toggle" aria-label="Files" aria-expanded={filesOpen} onClick={toggleFiles}><FolderOpen size={15} aria-hidden="true" /></button>
          <button type="button" className="orvyn-bar-toggle" aria-label={`Changes${changedFiles.length ? `, ${changedFiles.length} ${changedFiles.length === 1 ? 'file' : 'files'}` : ''}`} aria-expanded={diffsOpen} onClick={toggleChanges}>
            <GitCompareArrows size={15} aria-hidden="true" />{changedFiles.length > 0 && <span className="orvyn-count tabular-nums" aria-hidden="true">{changedFiles.length}</span>}</button>
        </>}
      </div>
    </div>}
    <section className="orvyn-pane orvyn-pane-editor" data-open={showEditor || undefined} aria-label={showHub ? 'Projects Hub' : 'Code editor'} aria-hidden={showEditor ? undefined : 'true'} inert={hidden(showEditor)}>
      <div className="orvyn-pane-inner">
        {showHub ? <ProjectsHome /> : editorPane}
        {terminalBeside && terminal}
      </div>
    </section>
    <section className="orvyn-pane orvyn-pane-chat" data-open={showChat || undefined} aria-label="Orvyn chat" aria-hidden={showChat ? undefined : 'true'} inert={hidden(showChat)}>
      {!mobile && mode === 'split' && showEditor && <PaneResizer label="Resize chat" value={sizes.chat} limits={CHAT} onDragging={setResizing} onChange={width => setSizes(current => ({ ...current, chat: width }))} />}
      <div className="orvyn-pane-inner orvyn-chat-inner flex flex-col min-h-0">
        {isProjectBound && !mobile && <div className="orvyn-chat-bar">
          <button type="button" className="orvyn-bar-back" onClick={openHub} title="All projects"><ArrowLeft size={13} aria-hidden="true" /><span>Projects</span></button>
          <span className="orvyn-bar-place" title={`${machineLabel} / ${projectLabel}`}><small>{machineLabel} / </small><strong>{projectLabel}</strong></span>
          <span className="orvyn-bar-toggles">
            <BarToggle icon={FolderOpen} label="Files" title="Show files beside the chat" open={codePane === 'files'} onClick={toggleFiles} />
            <BarToggle icon={GitCompareArrows} label="Changes" title="Changes (Alt+4)" open={codePane === 'changes'} count={changedFiles.length} onClick={toggleChanges} />
            <BarToggle icon={Terminal} label="Terminal" title="Terminal (Ctrl+`)" open={terminalOpen} onClick={toggleTerminal} />
          </span>
        </div>}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className={isProjectBound ? 'min-w-0 flex-1 flex flex-col min-h-0' : 'orvyn-chat-calm min-w-0 flex-1 flex flex-col min-h-0'}>{chat}</div>
        </div>
        {!terminalBeside && terminal}
      </div>
    </section>
    {quickOpen && workspace.project && <QuickOpen project={workspace.project} files={projectFiles} changed={changedFiles} waiting={workspace.tree ? '' : workspace.treeError || 'Reading the list of files…'} onOpen={editor.open} onClose={() => setQuickOpen(false)} />}
    {mobile && isProjectBound && diffsOpen && <Sheet label="Changes" onClose={() => setDiffsOpen(false)}>{review}</Sheet>}
    {mobile && isProjectBound && filesOpen && <Sheet label="Project files" onClose={() => setFilesOpen(false)}>
      <div className="orvyn-sheet-head"><strong>{projectLabel}</strong>
        <button type="button" className="orvyn-icon-btn" aria-label="Close files" onClick={() => setFilesOpen(false)}><X size={17} aria-hidden="true" /></button></div>
      <div className="orvyn-sheet-body"><WorkbenchExplorer /></div>
    </Sheet>}
  </div>
}
