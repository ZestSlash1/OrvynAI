import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertTriangle, Check, Copy, Eye, GitCompareArrows, Loader2, MessageSquarePlus, Code2, PanelRight, RefreshCw, Save, Terminal, Wand2, X } from 'lucide-react'
import FindBar from './FindBar'
import FileIcon from './FileIcon'
import { describeSelection } from '../../lib/editorPlace'
import { askComposer, diffStats, formatBytes, formatDocument, LANGUAGE_LABELS, lineDiff, runWorkbenchCommand } from '../../lib/orvynWorkbench'
import { copyText } from '../../lib/copyText'

const MAX_ASK_SELECTION = 4000
const START = { line: 1, column: 1, endLine: 1, selection: '' }
const TOAST_MOTION = {
  initial: { opacity: 0, y: 12, scale: 0.96 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 8, scale: 0.98 },
  transition: { type: 'spring', stiffness: 520, damping: 32 },
}
// The editor loads with the first opened file, not with the app shell.
const CodeCanvas = lazy(() => import('./CodeCanvas'))
const CodeSkeleton = () => <div className="orvyn-code-skeleton" aria-label="Loading editor">{Array.from({ length: 14 }, (_, i) => <span key={i} style={{ '--w': `${20 + ((i * 41) % 60)}%` }} />)}</div>

function DiffView({ before, after, beforeLabel, afterLabel }) {
  const rows = useMemo(() => lineDiff(before, after), [before, after])
  if (!rows) return <p className="orvyn-editor-note">This file is too large to compare in the browser.</p>
  const stats = diffStats(rows)
  return <div className="orvyn-diff" role="table" aria-label={`Changes from ${beforeLabel} to ${afterLabel}`}>
    <p className="orvyn-diff-summary tabular-nums"><span>{beforeLabel} → {afterLabel}</span><b className="is-add">+{stats.added}</b><b className="is-remove">−{stats.removed}</b></p>
    {stats.added + stats.removed === 0 && <p className="orvyn-editor-note">No differences.</p>}
    <div className="orvyn-diff-rows">
      {rows.map((row, index) => <div role="row" key={index} className={`orvyn-diff-row is-${row.type}`}>
        <span role="cell" className="tabular-nums">{row.left ?? ''}</span>
        <span role="cell" className="tabular-nums">{row.right ?? ''}</span>
        <span role="cell" aria-hidden="true">{row.type === 'add' ? '+' : row.type === 'remove' ? '−' : ' '}</span>
        <code role="cell">{row.text || ' '}</code>
      </div>)}
    </div>
  </div>
}

const SHORTCUTS = [
  { keys: ['Ctrl', 'P'], action: 'Open a file by name' },
  { keys: ['Alt', '4'], action: 'Show the changes' },
  { keys: ['Ctrl', '`'], action: 'Show the terminal' },
  { keys: ['Alt', '2'], action: 'Only the chat' },
]
const LISTED_CHANGES = 6

function EmptyEditor({ project, changed, onOpen }) {
  return <div className="orvyn-editor-empty">
    <h2>{project ? 'Open a file' : 'Your coding workbench'}</h2>
    <p>{project ? 'Choose one from the list on the left, or click any file name in the chat.' : 'Pick or upload a project on the left. Orvyn sees every file you open and save here.'}</p>
    {changed.length > 0 && <section aria-label="Changed files" className="orvyn-empty-changes">
      <h3>Changed in this project</h3>
      {changed.slice(0, LISTED_CHANGES).map(file => <button key={file.path} type="button" onClick={() => onOpen(file.path)}><FileIcon path={file.path} size={14} /><span>{file.path}</span></button>)}
    </section>}
    {project && <dl className="orvyn-shortcuts">
      {SHORTCUTS.map(({ keys, action }) => <div key={action}><dt>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dt><dd>{action}</dd></div>)}
    </dl>}
  </div>
}

// `changes` adds the project's changes as the first tab: { files, active, onOpen, view }.
export default function WorkbenchEditor({ project, machineId = null, editor, mode, changes = null, terminalOpen = false, onToggleTerminal, onShowChat }) {
  const { tabs, active, jump, toast } = editor
  const showChanges = Boolean(changes?.active)
  const tab = showChanges ? null : editor.activeTab
  const [lastCaret, setLastCaret] = useState(null)
  // What was selected in one file says nothing about another.
  const caret = tab && lastCaret?.path === tab.path ? lastCaret : START
  const [finding, setFinding] = useState(null)
  const [matches, setMatches] = useState(null)
  const dirty = Boolean(tab && tab.saved != null && tab.content !== tab.saved)
  const view = tab?.view || 'code'
  const isMarkdown = tab?.language === 'markdown'

  useEffect(() => { setFinding(null) }, [active, showChanges])
  // Ctrl+F searches the open file while the editor has the keyboard; elsewhere
  // it stays the browser's own search.
  function onKeyDown(event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f' || !tab || tab.binary || view !== 'code') return
    event.preventDefault()
    setFinding({ query: caret.selection.includes('\n') ? '' : caret.selection, nonce: Date.now() })
  }

  function copy() {
    if (!tab) return
    copyText(tab.content).then(() => editor.notify('Copied to clipboard'), () => editor.notify('Clipboard is unavailable', 'error'))
  }
  function format() {
    if (!tab || tab.binary) return
    try {
      const next = formatDocument(tab.content, tab.path)
      if (next === tab.content) { editor.notify('Already formatted'); return }
      editor.rewrite(tab.path, next)
      editor.notify('Formatted')
    } catch (error) {
      editor.notify(`Could not format: ${error.message}`, 'error')
    }
  }
  function ask() {
    if (!tab) return
    const location = `\`${!machineId || machineId === 'uploads' ? `uploads/${project}/` : ''}${tab.path}\``
    const selection = caret.selection.trim() ? caret.selection.slice(0, MAX_ASK_SELECTION) : ''
    const text = selection
      ? `About ${location}, lines ${caret.line}–${caret.endLine}:\n\n\`\`\`${tab.language || ''}\n${selection}\n\`\`\`\n\n`
      : `About ${location}: `
    if (mode === 'code') runWorkbenchCommand('mode', 'split')
    askComposer(text)
  }

  return <div className="orvyn-editor" onKeyDown={onKeyDown}>
    <div className="orvyn-tabs" role="tablist" aria-label="Open files">
      {changes && <div className={`orvyn-tab orvyn-changes-tab ${showChanges ? 'is-active' : ''}`}>
        {showChanges && <motion.span layoutId="active-tab-pill" className="orvyn-tab-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} aria-hidden="true" />}
        <button type="button" role="tab" aria-selected={showChanges} className="orvyn-tab-label" onClick={() => changes.onOpen()}>
          <GitCompareArrows size={13} aria-hidden="true" /><span>Changes</span>{changes.files.length > 0 && <span className="orvyn-count tabular-nums">{changes.files.length}</span>}
        </button>
      </div>}
      <AnimatePresence initial={false}>
        {tabs.map(item => {
          const isActive = !showChanges && item.path === active
          const isDirty = item.saved != null && item.content !== item.saved
          return <motion.div key={item.path} layout className={`orvyn-tab ${isActive ? 'is-active' : ''}`}
            initial={{ opacity: 0, scale: 0.92, width: 0 }} animate={{ opacity: 1, scale: 1, width: 'auto' }} exit={{ opacity: 0, scale: 0.92, width: 0 }}
            transition={{ type: 'spring', stiffness: 460, damping: 36 }}>
            {isActive && <motion.span layoutId="active-tab-pill" className="orvyn-tab-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} aria-hidden="true" />}
            <button type="button" role="tab" aria-selected={isActive} title={item.path} className="orvyn-tab-label" onClick={() => editor.setActive(item.path)}
              onAuxClick={event => { if (event.button === 1) editor.close(item.path) }}>
              <FileIcon path={item.path} size={13} />
              <span>{item.path.split('/').pop()}</span>
            </button>
            <button type="button" className={`orvyn-tab-close ${isDirty ? 'is-dirty' : ''}`} aria-label={`Close ${item.path}${isDirty ? ' (unsaved)' : ''}`} onClick={() => editor.close(item.path)}>
              <span className="orvyn-dirty-dot" aria-hidden="true" /><X size={12} aria-hidden="true" />
            </button>
          </motion.div>
        })}
      </AnimatePresence>
      {(onToggleTerminal || onShowChat) && <span className="orvyn-tabs-actions">
        {onToggleTerminal && <button type="button" className="orvyn-bar-toggle" aria-expanded={terminalOpen} title="Terminal (Ctrl+`)" onClick={onToggleTerminal}><Terminal size={13} aria-hidden="true" /><span>Terminal</span></button>}
        {onShowChat && <button type="button" className="orvyn-bar-toggle" title="Show the chat beside the code (Alt+1)" onClick={onShowChat}><PanelRight size={13} aria-hidden="true" /><span>Show chat</span></button>}
      </span>}
    </div>

    {tab && <div className="orvyn-editor-toolbar">
      <nav className="orvyn-breadcrumb" aria-label="File path">
        <span>{project}</span>
        {tab.path.split('/').map((part, index, parts) => <span key={index} className={index === parts.length - 1 ? 'is-current' : ''}>{part}</span>)}
      </nav>
      <div className="orvyn-editor-actions">
        <div className="orvyn-segmented" role="group" aria-label="Editor view">
          <button type="button" aria-pressed={view === 'code'} onClick={() => editor.setView(tab.path, 'code')}><Code2 size={13} />Code</button>
          <button type="button" aria-pressed={view === 'diff'} disabled={tab.binary} onClick={() => editor.setView(tab.path, 'diff')}><GitCompareArrows size={13} />Diff</button>
          {isMarkdown && <button type="button" aria-pressed={view === 'preview'} onClick={() => editor.setView(tab.path, 'preview')}><Eye size={13} />Preview</button>}
        </div>
        <button type="button" className="orvyn-icon-btn" title="Copy file" aria-label="Copy file" disabled={tab.binary} onClick={copy}><Copy size={14} /></button>
        <button type="button" className="orvyn-icon-btn" title="Format (JSON pretty-print; trims trailing whitespace)" aria-label="Format document" disabled={tab.binary} onClick={format}><Wand2 size={14} /></button>
        <button type="button" className={`orvyn-icon-btn ${dirty ? 'is-lime' : ''}`} title="Save · Ctrl+S" aria-label="Save file" disabled={!dirty && !tab.missing} onClick={() => void editor.save(tab.path)}>{tab.saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}</button>
        <button type="button" className="orvyn-ask-btn" title="Ask Orvyn about this file" aria-label="Ask Orvyn about this file" onClick={ask}><MessageSquarePlus size={14} /><span>Ask Orvyn</span></button>
      </div>
    </div>}

    <AnimatePresence>
      {tab && (tab.diskChanged || tab.conflict) && <motion.div key="conflict" className="orvyn-banner is-warn" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
        <AlertTriangle size={14} /><span>Orvyn changed this file on disk while you had unsaved edits.</span>
        <button type="button" onClick={() => void editor.compareWithDisk(tab.path)}>Compare</button>
        <button type="button" onClick={() => editor.reload(tab.path)}>Load disk version</button>
        <button type="button" onClick={() => void editor.save(tab.path, { force: true })}>Keep mine</button>
      </motion.div>}
      {tab?.missing && <motion.div key="missing" className="orvyn-banner is-warn" role="status" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
        <AlertTriangle size={14} /><span>This file is no longer on disk. Save to recreate it.</span>
      </motion.div>}
    </AnimatePresence>

    <div className="orvyn-editor-body">
      {showChanges && changes.view}
      {!tab && !showChanges && <EmptyEditor project={project} changed={changes?.files || []} onOpen={editor.open} />}
      {finding && tab && <FindBar key={finding.nonce} text={tab.content} initialQuery={finding.query} onMatches={setMatches} onClose={selected => {
        setFinding(null)
        // Back into the file, with the match selected and ready to be typed over.
        const { line, column } = selected ? describeSelection(tab.content, selected) : {}
        editor.open(tab.path, { line, column, length: selected && selected.end - selected.start })
      }} />}
      {tab?.loading && <CodeSkeleton />}
      {tab && !tab.loading && tab.error && <p role="alert" className="orvyn-editor-note">{tab.error}</p>}
      {tab && !tab.loading && !tab.error && tab.binary && <div className="orvyn-editor-note"><p>{tab.path.split('/').pop()} is a binary file ({formatBytes(tab.size)}).</p><a className="orvyn-btn-ghost" href={`/api/pixel/workspace/download?project=${encodeURIComponent(project)}`}>Download project .zip</a></div>}
      {tab && !tab.loading && !tab.error && !tab.binary && tab.saved != null && <>
        {view === 'code' && <Suspense fallback={<CodeSkeleton />}><CodeCanvas key={tab.path} label={`Editing ${tab.path}`} value={tab.content} path={tab.path} language={tab.language}
          onChange={content => editor.edit(tab.path, content)} onSave={() => void editor.save(tab.path)} place={editor.placeIn(tab.path)} jumpTo={jump?.path === tab.path ? jump : null} flashLines={tab.flash} matches={finding ? matches : null} onCaret={next => setLastCaret({ ...next, path: tab.path })} /></Suspense>}
        {view === 'diff' && <DiffView before={tab.diskContent ?? tab.saved} after={tab.content}
          beforeLabel={tab.diskContent != null ? 'On disk' : 'Last saved'} afterLabel="Your buffer" />}
        {view === 'preview' && <div className="orvyn-markdown-preview"><ReactMarkdown remarkPlugins={[remarkGfm]}>{tab.content}</ReactMarkdown></div>}
      </>}
    </div>

    {tab && <footer className="orvyn-statusline tabular-nums" aria-label="File status">
      <span>{dirty ? <><span className="orvyn-dirty-dot is-inline" aria-hidden="true" />Unsaved</> : tab.saving ? 'Saving…' : <><Check size={11} />Saved</>}</span>
      <span>Ln {caret.line}, Col {caret.column}</span>
      <span>{LANGUAGE_LABELS[tab.language] || 'Plain text'}</span>
      <span>{tab.content.length.toLocaleString()} chars</span>
      <span>UTF-8</span>
    </footer>}

    <div className="orvyn-toasts" role="status">
      <AnimatePresence>
        {tab?.updatedByOrvyn && !tab.diskChanged && !tab.conflict && <motion.div key={`updated-${tab.updatedByOrvyn}`} className="orvyn-toast" {...TOAST_MOTION}>
          <RefreshCw size={13} aria-hidden="true" /><span>Orvyn changed this file</span>
          {tab.flash?.lines.length > 0 && <button type="button" onClick={() => editor.showUpdate(tab.path)}>Show</button>}
        </motion.div>}
        {toast && <motion.div key={toast.at} className={`orvyn-toast ${toast.tone === 'error' ? 'is-error' : ''}`} {...TOAST_MOTION}>
          {toast.tone === 'error' ? <AlertTriangle size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}<span>{toast.text}</span>
        </motion.div>}
      </AnimatePresence>
    </div>
  </div>
}
