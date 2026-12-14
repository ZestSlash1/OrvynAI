import { lazy, Suspense, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertTriangle, Check, Copy, Eye, GitCompareArrows, Loader2, MessageSquarePlus, Code2, RefreshCw, Save, Wand2, X } from 'lucide-react'
import FileIcon from './FileIcon'
import { askComposer, diffStats, formatBytes, formatDocument, LANGUAGE_LABELS, lineDiff, runWorkbenchCommand } from '../../lib/orvynWorkbench'

const MAX_ASK_SELECTION = 4000
// highlight.js loads with the first opened file, not with the app shell.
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

function EmptyEditor({ project }) {
  return <div className="orvyn-editor-empty">
    <span className="orvyn-empty-mark is-large" aria-hidden="true" />
    <h2>{project ? 'Open a file to start' : 'Your coding workbench'}</h2>
    <p>{project ? 'Choose a file in the explorer, or ask Orvyn to create one.' : 'Pick or upload a project on the left. Orvyn sees every file you open and save here.'}</p>
    <dl className="orvyn-shortcuts">
      <div><dt><kbd>Ctrl</kbd><kbd>K</kbd></dt><dd>Quick open & commands</dd></div>
      <div><dt><kbd>Ctrl</kbd><kbd>S</kbd></dt><dd>Save file</dd></div>
      <div><dt><kbd>Alt</kbd><kbd>1</kbd>–<kbd>3</kbd></dt><dd>Split · Chat · Code</dd></div>
    </dl>
  </div>
}

export default function WorkbenchEditor({ project, editor, mode }) {
  const { tabs, active, activeTab: tab, jump, toast } = editor
  const [caret, setCaret] = useState({ line: 1, column: 1, endLine: 1, selection: '' })
  const dirty = Boolean(tab && tab.saved != null && tab.content !== tab.saved)
  const view = tab?.view || 'code'
  const isMarkdown = tab?.language === 'markdown'

  function copy() {
    if (!tab) return
    navigator.clipboard?.writeText(tab.content).then(() => editor.notify('Copied to clipboard'), () => editor.notify('Clipboard is unavailable', 'error'))
  }
  function format() {
    if (!tab || tab.binary) return
    try {
      const next = formatDocument(tab.content, tab.path)
      if (next === tab.content) { editor.notify('Already formatted'); return }
      editor.edit(tab.path, next)
      editor.notify('Formatted')
    } catch (error) {
      editor.notify(`Could not format: ${error.message}`, 'error')
    }
  }
  function ask() {
    if (!tab) return
    const location = `\`uploads/${project}/${tab.path}\``
    const selection = caret.selection.trim() ? caret.selection.slice(0, MAX_ASK_SELECTION) : ''
    const text = selection
      ? `About ${location}, lines ${caret.line}–${caret.endLine}:\n\n\`\`\`${tab.language || ''}\n${selection}\n\`\`\`\n\n`
      : `About ${location}: `
    if (mode === 'code') runWorkbenchCommand('mode', 'split')
    askComposer(text)
  }

  return <div className="orvyn-editor">
    <div className="orvyn-tabs" role="tablist" aria-label="Open files">
      <AnimatePresence initial={false}>
        {tabs.map(item => {
          const isActive = item.path === active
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
      {tab?.updatedByOrvyn && !tab.diskChanged && !tab.conflict && <motion.div key={`updated-${tab.updatedByOrvyn}`} className="orvyn-banner is-lime" role="status" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
        <RefreshCw size={13} /><span>Updated by Orvyn — new lines are highlighted.</span>
      </motion.div>}
    </AnimatePresence>

    <div className="orvyn-editor-body">
      {!tab && <EmptyEditor project={project} />}
      {tab?.loading && <CodeSkeleton />}
      {tab && !tab.loading && tab.error && <p role="alert" className="orvyn-editor-note">{tab.error}</p>}
      {tab && !tab.loading && !tab.error && tab.binary && <div className="orvyn-editor-note"><p>{tab.path.split('/').pop()} is a binary file ({formatBytes(tab.size)}).</p><a className="orvyn-btn-ghost" href={`/api/pixel/workspace/download?project=${encodeURIComponent(project)}`}>Download project .zip</a></div>}
      {tab && !tab.loading && !tab.error && !tab.binary && tab.saved != null && <>
        {view === 'code' && <Suspense fallback={<CodeSkeleton />}><CodeCanvas key={tab.path} label={`Editing ${tab.path}`} value={tab.content} language={tab.language}
          onChange={content => editor.edit(tab.path, content)} onSave={() => void editor.save(tab.path)} jumpTo={jump} flashLines={tab.flash} onCaret={setCaret} /></Suspense>}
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

    <AnimatePresence>
      {toast && <motion.div key={toast.at} className={`orvyn-toast ${toast.tone === 'error' ? 'is-error' : ''}`} role="status"
        initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 520, damping: 32 }}>
        {toast.tone === 'error' ? <AlertTriangle size={14} /> : <Check size={14} />}<span>{toast.text}</span>
      </motion.div>}
    </AnimatePresence>
  </div>
}
