import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ChevronRight, ChevronsDownUp, ChevronsUpDown, GitCompareArrows, Loader2, MessageSquarePlus, RefreshCw, SquareArrowOutUpRight, X } from 'lucide-react'
import { parsePatchLines } from '../../lib/diffFiles'
import { markChangedWords, markHtml } from '../../lib/diffMarks'
import { languageForPath } from '../../lib/orvynWorkbench'
import { useHighlighter } from './useHighlighter'

const STATUS = {
  M: { title: 'Changed', className: 'is-changed' },
  A: { title: 'New', className: 'is-new' },
  U: { title: 'New', className: 'is-new' },
  D: { title: 'Deleted', className: 'is-deleted' },
}
// Files open by default until the page holds this many lines. The first one may
// be larger, since a single file is often the whole change.
const OPEN_LINES = 1200
const FIRST_FILE_LINES = 3000
const SIGNS = { add: '+', remove: '−' }

function hunkLabel(text) {
  const match = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(text)
  return match ? { line: Number(match[1]), context: match[2] } : { line: null, context: text }
}

function CodeLine({ row, highlight, language }) {
  if (highlight) {
    const html = highlight(row.text, language)
    return <code dangerouslySetInnerHTML={{ __html: (row.mark ? markHtml(html, row.mark) : html) || ' ' }} />
  }
  if (!row.mark) return <code>{row.text || ' '}</code>
  const [start, end] = row.mark
  return <code>{row.text.slice(0, start)}<mark>{row.text.slice(start, end)}</mark>{row.text.slice(end)}</code>
}

// `arriving` gives each line its place in the order, for code that shows up line by line.
export function DiffRows({ file, highlight, onOpenFile, arriving = false, without = 'This change is too large to show here. Open the file to read it.' }) {
  const language = languageForPath(file.path)
  const rows = useMemo(() => markChangedWords(parsePatchLines(file.patch)), [file.patch])
  if (!rows.length) return <p className="orvyn-review-note">{without}</p>
  return <div className="orvyn-diff-rows">
    {rows.map((row, index) => {
      if (row.type === 'hunk') {
        const { line, context } = hunkLabel(row.text)
        return <div key={index} className="orvyn-diff-row is-meta">{line && <span className="tabular-nums">Line {line}</span>}<code>{context}</code></div>
      }
      return <div key={index} className={`orvyn-diff-row is-${row.type}`} style={arriving ? { '--line': index } : undefined}>
        <span className="tabular-nums">{row.oldLine ?? ''}</span>
        {row.newLine && onOpenFile
          ? <button type="button" className="tabular-nums" tabIndex={-1} title="Open the file at this line" onClick={() => onOpenFile(file.path, { line: row.newLine })}>{row.newLine}</button>
          : <span className="tabular-nums">{row.newLine ?? ''}</span>}
        <span aria-hidden="true">{SIGNS[row.type] || ' '}</span>
        <CodeLine row={row} highlight={highlight} language={language} />
      </div>
    })}
  </div>
}

function firstChangedLine(patch) {
  const row = parsePatchLines(patch).find(item => item.type === 'add' || item.type === 'remove')
  return row ? { line: row.newLine || row.oldLine } : undefined
}

function FileChanges({ file, open, onToggle, highlight, onOpenFile, onAsk, without, sectionRef }) {
  const status = STATUS[file.status] || STATUS.M
  const cut = file.path.lastIndexOf('/') + 1
  return <li ref={sectionRef} className="orvyn-review-file" data-open={open || undefined}>
    <div className="orvyn-review-head">
      <button type="button" className="orvyn-review-toggle" aria-expanded={open} title={file.path} onClick={onToggle}>
        <ChevronRight size={13} aria-hidden="true" />
        <span className={`orvyn-review-status ${status.className}`} title={status.title}>{file.status}</span>
        <span className="orvyn-review-path"><small>{file.path.slice(0, cut)}</small>{file.path.slice(cut)}</span>
        {file.additions != null && <span className="orvyn-review-counts tabular-nums"><b className="is-add">+{file.additions}</b> <b className="is-remove">−{file.deletions}</b></span>}
      </button>
      {onAsk && <button type="button" className="orvyn-icon-btn" aria-label={`Ask Orvyn about ${file.path}`} title="Ask Orvyn about this change" onClick={() => onAsk(file)}><MessageSquarePlus size={14} /></button>}
      {onOpenFile && file.status !== 'D' && <button type="button" className="orvyn-icon-btn" aria-label={`Open ${file.path}`} title="Open this file" onClick={() => onOpenFile(file.path, firstChangedLine(file.patch))}><SquareArrowOutUpRight size={14} /></button>}
    </div>
    {open && <DiffRows file={file} highlight={highlight} onOpenFile={file.status === 'D' ? null : onOpenFile} without={without} />}
  </li>
}

function initiallyOpen(files) {
  let lines = 0
  return new Set(files.filter((file, index) => {
    const size = file.additions + file.deletions
    const open = lines + size <= OPEN_LINES || (index === 0 && size <= FIRST_FILE_LINES)
    if (open) lines += size
    return open
  }).map(file => file.path))
}

function Message({ icon: Icon, title, children, spin }) {
  return <div className="orvyn-review-message"><Icon size={18} className={spin ? 'animate-spin' : ''} aria-hidden="true" />{title && <strong>{title}</strong>}{children}</div>
}

// Every changed file on one page, newest state first, read top to bottom.
export default function GitDiffViewer({ files, isGit = true, loading = false, error = '', focus = null, startFolded = false, without, onRefresh, onOpenFile, onAsk, onReview, onClose }) {
  const highlight = useHighlighter()
  // Only the owner's own choices are kept; new files follow the default.
  const [chosen, setChosen] = useState(() => new Map())
  const defaults = useMemo(() => startFolded ? new Set() : initiallyOpen(files), [files, startFolded])
  const isOpen = path => chosen.has(path) ? chosen.get(path) : defaults.has(path)
  const someOpen = files.some(file => isOpen(file.path))
  const foldAll = () => setChosen(new Map(files.map(file => [file.path, !someOpen])))
  const sections = useRef(new Map())
  const totals = files.reduce((sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }), { additions: 0, deletions: 0 })

  useEffect(() => {
    if (!focus?.path) return
    setChosen(current => new Map(current).set(focus.path, true))
    sections.current.get(focus.path)?.scrollIntoView?.({ block: 'start' })
  }, [focus])

  return <div className="orvyn-review">
    <div className="orvyn-review-summary">
      <span>{files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} changed` : 'Changes'}</span>
      {files.some(file => file.additions != null) && <span className="orvyn-review-counts tabular-nums"><b className="is-add">+{totals.additions}</b> <b className="is-remove">−{totals.deletions}</b></span>}
      <span className="orvyn-review-actions">
        {onReview && files.length > 0 && <button type="button" className="orvyn-btn-ghost" onClick={() => onReview(files)}>Ask Orvyn to review</button>}
        {files.length > 1 && <button type="button" className="orvyn-icon-btn" aria-label={someOpen ? 'Fold all files' : 'Open all files'} title={someOpen ? 'Fold all' : 'Open all'} onClick={foldAll}>{someOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}</button>}
        {onRefresh && <button type="button" className="orvyn-icon-btn" aria-label="Refresh changes" title="Refresh" disabled={loading} onClick={onRefresh}><RefreshCw size={13} className={loading ? 'orvyn-spin-slow' : ''} /></button>}
        {onClose && <button type="button" className="orvyn-icon-btn" aria-label="Close changes" title="Close" onClick={onClose}><X size={14} /></button>}
      </span>
    </div>
    {files.length > 0 && <ul className="orvyn-review-files" aria-label="Changed files">
      {files.map(file => <FileChanges key={file.path} file={file} open={isOpen(file.path)} highlight={highlight} onOpenFile={onOpenFile} onAsk={onAsk} without={without}
        sectionRef={node => { if (node) sections.current.set(file.path, node); else sections.current.delete(file.path) }}
        onToggle={() => setChosen(current => new Map(current).set(file.path, !isOpen(file.path)))} />)}
    </ul>}
    {files.length === 0 && (loading ? <Message icon={Loader2} spin><p>Reading the changes…</p></Message>
      : error ? <Message icon={AlertCircle} title="Could not read the changes"><p>{error}</p><button type="button" className="orvyn-btn-ghost" onClick={onRefresh}>Try again</button></Message>
        : isGit ? <Message icon={GitCompareArrows} title="No uncommitted changes"><p>What you or Orvyn change next shows up here.</p></Message>
          : <Message icon={GitCompareArrows} title="Not a git repository"><p>To see changes here, run <code>git init</code> in this project.</p></Message>)}
  </div>
}
