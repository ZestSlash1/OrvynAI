import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, Code2, Download, FileArchive, Folder, FolderOpen, FolderPlus, FolderUp,
  GitCompareArrows, Loader2, MoreHorizontal, RefreshCw, Search, Sparkles, X,
} from 'lucide-react'
import { useWorkbench } from './WorkbenchContext'
import FileIcon from './FileIcon'
import { askComposer, announceProjectsChanged, flattenTree, formatBytes, parentFolders, runWorkbenchCommand, WORKBENCH_COMMAND_EVENT } from '../../lib/orvynWorkbench'
import { UploadSkippedError, uploadWorkspaceFiles } from '../../lib/workspaceUploader'
import { searchMachineFiles } from '../../lib/machinesApi'
import { workspaceApi } from './useWorkspace'

export const OPENCODE_IDE_URL = 'https://code.slatebase.dev'
const PILL_SPRING = { type: 'spring', stiffness: 420, damping: 32 }
const STAGGER_SECONDS = 0.018
const STAGGER_CAP = 24

function relativeTime(at) {
  const seconds = Math.round((Date.now() - at) / 1000)
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`
  return `${Math.round(seconds / 3600)}h ago`
}

function folderHasChange(node, ...maps) {
  const prefix = `${node.path}/`
  return maps.some(map => { for (const path of map.keys()) if (path.startsWith(prefix)) return true; return false })
}

const GIT_MARKS = { M: 'Changed', A: 'New', U: 'New', D: 'Deleted' }

function TreeRows({ nodes, depth, expanded, toggle, activePath, modified, git, onOpen }) {
  return nodes.map((node, index) => {
    const delay = Math.min(index, STAGGER_CAP) * STAGGER_SECONDS
    if (node.type === 'dir') {
      const open = expanded.has(node.path)
      return <motion.div key={node.path} role="none" initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.18 }}>
        <button type="button" role="treeitem" aria-expanded={open} aria-level={depth + 1} data-tree-row={node.path} data-kind="dir"
          className="orvyn-tree-row" style={{ '--depth': depth }} onClick={() => toggle(node.path)}>
          <motion.span className="orvyn-tree-caret" animate={{ rotate: open ? 90 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 34 }}><ChevronRight size={13} /></motion.span>
          {open ? <FolderOpen size={15} className="orvyn-folder-icon" aria-hidden="true" /> : <Folder size={15} className="orvyn-folder-icon" aria-hidden="true" />}
          <span className="orvyn-tree-name">{node.name}</span>
          {!open && folderHasChange(node, modified, git) && <span className="orvyn-change-dot is-muted" aria-label="Contains changed files" />}
        </button>
        <AnimatePresence initial={false}>
          {open && <motion.div role="group" key="children" className="orvyn-tree-children"
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ height: { type: 'spring', stiffness: 380, damping: 36 }, opacity: { duration: 0.16 } }}>
            {node.children?.length
              ? <TreeRows nodes={node.children} depth={depth + 1} expanded={expanded} toggle={toggle} activePath={activePath} modified={modified} git={git} onOpen={onOpen} />
              : <p className="orvyn-tree-empty" style={{ '--depth': depth + 1 }}>Empty folder</p>}
          </motion.div>}
        </AnimatePresence>
      </motion.div>
    }
    const isActive = node.path === activePath
    const change = modified.get(node.path)
    const mark = git.get(node.path)
    return <motion.div key={node.path} role="none" initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.18 }}>
      <button type="button" role="treeitem" aria-selected={isActive} aria-level={depth + 1} data-tree-row={node.path} data-kind="file"
        className={`orvyn-tree-row ${isActive ? 'is-active' : ''} ${mark ? `is-git-${mark}` : ''}`} style={{ '--depth': depth }}
        title={`${node.path} · ${formatBytes(node.size)}`} onClick={() => onOpen(node.path)}>
        {isActive && <motion.span layoutId="active-file-pill" className="orvyn-active-pill" transition={PILL_SPRING} aria-hidden="true" />}
        <span className="orvyn-tree-caret" aria-hidden="true" />
        <FileIcon path={node.path} />
        <span className="orvyn-tree-name">{node.name}</span>
        {change && !isActive && <span className={`orvyn-change-dot ${change.by === 'you' ? 'is-yours' : ''}`} aria-label={change.by === 'you' ? 'Saved by you' : 'Changed by Orvyn'} />}
        {mark && <span className="orvyn-git-mark" title={GIT_MARKS[mark]} aria-label={GIT_MARKS[mark]}>{mark}</span>}
      </button>
    </motion.div>
  })
}

function ProjectSwitcher({ workspace, includeDeps, onIncludeDeps, onUploadFolder, onUploadFiles }) {
  const { projects, project, selectProject, refreshProjects } = workspace
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    refreshProjects().catch(err => setError(err.message))
    const onDoc = event => { if (!ref.current?.contains(event.target)) setOpen(false) }
    const onKey = event => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [open, refreshProjects])
  useEffect(() => {
    const onCommand = event => { if (event.detail?.command === 'new-project') setOpen(true) }
    window.addEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
    return () => window.removeEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
  }, [])

  async function create(event) {
    event.preventDefault()
    if (!name.trim() || creating) return
    setCreating(true)
    try {
      const data = await workspaceApi('/api/pixel/workspace/project', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim() }),
      })
      selectProject(data.name)
      announceProjectsChanged()
      setName('')
      setError('')
      setOpen(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setCreating(false)
    }
  }

  const current = projects.find(item => item.name === project)
  return <div ref={ref} className="orvyn-project-switcher">
    <button type="button" className="orvyn-project-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)} title={project ? [project, current?.files > 0 && `${current.files} files`, current?.bytes > 0 && formatBytes(current.bytes)].filter(Boolean).join(' · ') : 'Choose a project'}>
      {project ? <FolderOpen size={16} aria-hidden="true" /> : <Folder size={16} aria-hidden="true" />}
      <span className="orvyn-project-name">{project || 'Choose a project'}</span>
      {current?.files > 0 && <small className="tabular-nums">{current.files} files</small>}
      <ChevronDown size={13} aria-hidden="true" />
    </button>
    <AnimatePresence>
      {open && <motion.div role="menu" className="orvyn-project-menu" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.16 }}>
        <p className="orvyn-popover-label">Projects</p>
        <div className="orvyn-project-list">
          {projects.length === 0 && <p className="orvyn-popover-empty">No projects yet. Add a folder or create one below.</p>}
          {projects.map(item => <div key={item.name} className={`orvyn-project-item ${item.name === project ? 'is-current' : ''}`}>
            <button type="button" role="menuitemradio" aria-checked={item.name === project} onClick={() => { selectProject(item.name); setOpen(false) }}>
              {item.name === project ? <Check size={13} className="text-[color:var(--orvyn-text-primary)]" /> : <Folder size={13} />}
              <span className="truncate">{item.name}</span>
              {item.files > 0 && <small className="tabular-nums">{item.files} files · {formatBytes(item.bytes)}</small>}
            </button>
            {!workspace.machineId && <a href={`/api/pixel/workspace/download?project=${encodeURIComponent(item.name)}`} title={`Download ${item.name}.zip`} aria-label={`Download ${item.name}.zip`}><Download size={13} /></a>}
          </div>)}
        </div>
        <form className="orvyn-new-project" onSubmit={create}>
          <input aria-label="New project name" value={name} maxLength={60} placeholder="New project name…" onChange={event => setName(event.target.value)} />
          <button type="submit" className="orvyn-btn-lime" disabled={!name.trim() || creating}>{creating ? <Loader2 size={13} className="animate-spin" /> : <FolderPlus size={13} />}<span>Create</span></button>
        </form>
        {error && <p role="alert" className="orvyn-popover-error">{error}</p>}
        <label className="orvyn-deps-toggle"><input type="checkbox" checked={includeDeps} onChange={event => onIncludeDeps(event.target.checked)} /><span>Include node_modules / build folders in uploads</span></label>
        <div className="orvyn-popover-actions">
          <button type="button" onClick={() => { setOpen(false); onUploadFolder() }}><FolderUp size={13} />Add Folder</button>
          <button type="button" onClick={() => { setOpen(false); onUploadFiles() }}><FileArchive size={13} />Files / Zip</button>
          {project && <button type="button" onClick={() => { selectProject(''); setOpen(false) }}><X size={13} />Exit project</button>}
        </div>
      </motion.div>}
    </AnimatePresence>
  </div>
}

function SearchPanel({ machineId, project, files, onOpen }) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState(null)
  const [state, setState] = useState('idle')
  const inputRef = useRef(null)
  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 || !project) { setResult(null); setState('idle'); return undefined }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      setState('loading')
      try {
        const data = machineId
          ? await searchMachineFiles(machineId, project, q, { signal: controller.signal })
          : await workspaceApi(`/api/pixel/workspace/search?project=${encodeURIComponent(project)}&q=${encodeURIComponent(q)}`, { signal: controller.signal })
        setResult(data)
        setState('done')
      } catch (error) {
        if (error.name !== 'AbortError') { setResult({ error: error.message }); setState('done') }
      }
    }, 280)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, project, machineId])
  const q = query.trim().toLowerCase()
  const nameMatches = q.length >= 1 ? files.filter(path => path.toLowerCase().includes(q)).slice(0, 12) : []
  const grouped = useMemo(() => {
    const map = new Map()
    for (const match of result?.matches || []) {
      if (!map.has(match.path)) map.set(match.path, [])
      map.get(match.path).push(match)
    }
    return [...map.entries()]
  }, [result])
  return <div className="orvyn-panel">
    <label className="orvyn-search-field"><Search size={14} aria-hidden="true" /><input ref={inputRef} aria-label="Search in project" placeholder={project ? `Search ${project}…` : 'Choose a project first'} disabled={!project} value={query} onChange={event => setQuery(event.target.value)} />{state === 'loading' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}</label>
    {nameMatches.length > 0 && <section className="orvyn-search-group"><p className="orvyn-popover-label">Files</p>
      {nameMatches.map(path => <button type="button" key={path} className="orvyn-search-hit" onClick={() => onOpen(path)}><FileIcon path={path} size={13} /><span className="truncate">{path}</span></button>)}
    </section>}
    {result?.error && <p role="alert" className="orvyn-panel-note">{result.error}</p>}
    {grouped.length > 0 && <section className="orvyn-search-group"><p className="orvyn-popover-label tabular-nums">{result.matches.length}{result.truncated ? '+' : ''} matches in {grouped.length} files</p>
      {grouped.map(([path, matches]) => <div key={path} className="orvyn-search-file">
        <p className="orvyn-search-file-name"><FileIcon path={path} size={13} /><span className="truncate">{path}</span><small className="tabular-nums">{matches.length}</small></p>
        {matches.slice(0, 20).map(match => <button type="button" key={`${match.line}:${match.column}`} className="orvyn-search-line" onClick={() => onOpen(path, { line: match.line, column: match.column, length: query.trim().length })}>
          <span className="tabular-nums">{match.line}</span>
          <code>{match.preview.slice(0, match.offset)}<mark>{match.preview.slice(match.offset, match.offset + query.trim().length)}</mark>{match.preview.slice(match.offset + query.trim().length)}</code>
        </button>)}
      </div>)}
    </section>}
    {state === 'done' && !result?.error && grouped.length === 0 && nameMatches.length === 0 && <p className="orvyn-panel-note">No matches for “{query.trim()}”.</p>}
    {state === 'idle' && !q && <p className="orvyn-panel-note">Search file names and contents. Dependency and build folders are skipped.</p>}
  </div>
}

function ChangesPanel({ project, modified, onOpen }) {
  const entries = [...modified.entries()].sort((a, b) => b[1].at - a[1].at)
  return <div className="orvyn-panel">
    <p className="orvyn-popover-label tabular-nums">{entries.length} changed this session</p>
    {entries.length === 0 && <p className="orvyn-panel-note">Files Orvyn creates or edits, and files you save, show up here with a lime dot.</p>}
    {entries.map(([path, change]) => <button type="button" key={path} className="orvyn-change-row" onClick={() => onOpen(path)}>
      <FileIcon path={path} size={14} />
      <span className="orvyn-change-copy"><strong className="truncate">{path.split('/').pop()}</strong><small className="truncate">{path}</small></span>
      <span className={`orvyn-change-tag ${change.by === 'you' ? 'is-yours' : ''}`}>{change.isNew ? 'new · ' : ''}{change.by === 'you' ? 'You' : 'Orvyn'} · {relativeTime(change.at)}</span>
    </button>)}
    {entries.length > 0 && <button type="button" className="orvyn-btn-ghost orvyn-panel-cta" onClick={() => askComposer(`Summarize the changes made in \`uploads/${project}\` this session (${entries.map(([path]) => `\`${path}\``).join(', ')}) and point out anything I should review.`)}><Sparkles size={13} />Ask Orvyn to review these changes</button>}
  </div>
}

export default function WorkbenchExplorer() {
  const { workspace, editor: workbenchEditor, explorerOpen, setExplorerOpen, changedFiles } = useWorkbench()
  const git = useMemo(() => new Map(changedFiles.map(file => [file.path, file.status])), [changedFiles])
  // On a phone the sidebar is a drawer: opening a file should reveal it.
  const editor = useMemo(() => ({ ...workbenchEditor, open: (path, position) => { workbenchEditor.open(path, position); runWorkbenchCommand('close-sidebar') } }), [workbenchEditor])
  const { project, tree, treeError, loading, modified, refreshTree, selectProject } = workspace
  const [panel, setPanel] = useState('explorer')
  const [moreOpen, setMoreOpen] = useState(false)
  const [expanded, setExpanded] = useState(() => new Set())
  const [upload, setUpload] = useState(null)
  const [includeDeps, setIncludeDeps] = useState(false)
  const folderRef = useRef(null)
  const fileRef = useRef(null)
  const abortRef = useRef(null)
  const scrollRef = useRef(null)
  const files = useMemo(() => flattenTree(tree?.children).map(node => node.path), [tree])

  useEffect(() => { setExpanded(new Set()) }, [project])
  // Reveal the active file's folders.
  useEffect(() => {
    if (!editor.active) return
    setExpanded(current => {
      const missing = parentFolders(editor.active).filter(path => !current.has(path))
      return missing.length ? new Set([...current, ...missing]) : current
    })
  }, [editor.active])

  const toggle = useCallback(path => setExpanded(current => {
    const next = new Set(current)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    return next
  }), [])

  const startUpload = useCallback(async (fileList, isFolder) => {
    if (!fileList?.length) return
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const result = await uploadWorkspaceFiles(fileList, {
        isFolder, activeProject: project, includeDeps, signal: controller.signal,
        onProgress: progress => setUpload({ ...progress, error: '' }),
      })
      if (result?.selectedName) selectProject(result.selectedName)
      announceProjectsChanged()
      void refreshTree({ quiet: true })
      if (result?.composerNote) askComposer(result.composerNote)
      setUpload(null)
    } catch (error) {
      if (error?.name === 'AbortError') setUpload(null)
      else setUpload(current => ({ ...(current || {}), error: error instanceof UploadSkippedError ? error.message : error?.message || 'Upload failed' }))
    } finally {
      abortRef.current = null
    }
  }, [includeDeps, project, refreshTree, selectProject])

  useEffect(() => {
    const onCommand = event => {
      const command = event.detail?.command
      if (command === 'upload-folder') folderRef.current?.click()
      if (command === 'upload-files') fileRef.current?.click()
      if (command === 'search') { setExplorerOpen(true); setPanel('search') }
      if (command === 'explorer') setPanel('explorer')
      if (command === 'refresh-tree') void refreshTree()
    }
    window.addEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
    return () => window.removeEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
  }, [refreshTree, setExplorerOpen])

  function onTreeKey(event) {
    const rows = [...(scrollRef.current?.querySelectorAll('[data-tree-row]') || [])]
    const index = rows.indexOf(document.activeElement)
    if (index < 0) return
    const row = rows[index]
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus()
    } else if (event.key === 'ArrowRight' && row.dataset.kind === 'dir' && !expanded.has(row.dataset.treeRow)) {
      event.preventDefault(); toggle(row.dataset.treeRow)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (row.dataset.kind === 'dir' && expanded.has(row.dataset.treeRow)) toggle(row.dataset.treeRow)
      else rows.find(item => item.dataset.treeRow === parentFolders(row.dataset.treeRow).at(-1))?.focus()
    }
  }

  const busy = Boolean(upload && !upload.error)
  const percent = upload?.totalBytes ? Math.min(100, Math.round((upload.doneBytes / upload.totalBytes) * 100)) : 0
  const more = [
    { label: 'Add folder', icon: FolderUp, run: () => folderRef.current?.click(), disabled: busy },
    { label: 'Upload files / .zip', icon: FileArchive, run: () => fileRef.current?.click(), disabled: busy },
    { label: 'Changes', icon: GitCompareArrows, run: () => setPanel('changes'), badge: modified.size },
  ]
  const pick = run => () => { setMoreOpen(false); setExplorerOpen(true); run() }
  return <section className="orvyn-files" aria-label="Project files">
    <input ref={folderRef} hidden multiple type="file" webkitdirectory="" directory="" aria-label="Upload project folder" onChange={event => { void startUpload(event.target.files, true); event.target.value = '' }} />
    <input ref={fileRef} hidden multiple type="file" aria-label="Upload files or archive" onChange={event => { void startUpload(event.target.files, false); event.target.value = '' }} />
    <div className="orvyn-files-head">
      <button type="button" className="orvyn-files-toggle" aria-expanded={explorerOpen} onClick={() => setExplorerOpen(value => !value)}>
        <span>Files</span>
        <ChevronDown size={13} className={explorerOpen ? '' : 'is-folded'} aria-hidden="true" />
      </button>
      <span className="orvyn-files-actions">
        <button type="button" title="Search in project" aria-label="Search in project" onClick={pick(() => setPanel('search'))}><Search size={14} /></button>
        {project && <button type="button" title="Refresh file tree" aria-label="Refresh file tree" onClick={() => void refreshTree()}><RefreshCw size={13} className={loading || workspace.agentActive ? 'orvyn-spin-slow' : ''} /></button>}
        <button type="button" title="More" aria-label="More file actions" aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)}><MoreHorizontal size={15} />{modified.size > 0 && <span className="orvyn-change-dot" aria-hidden="true" />}</button>
      </span>
    </div>
    <AnimatePresence initial={false}>
      {moreOpen && <motion.div key="more" role="menu" className="orvyn-files-more" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.15 }}>
        {more.map(item => <button key={item.label} type="button" role="menuitem" disabled={item.disabled} onClick={pick(item.run)}>
          <item.icon size={14} /><span>{item.label}</span>{item.badge > 0 && <small className="tabular-nums">{item.badge}</small>}
        </button>)}
        {project && !workspace.machineId && <a role="menuitem" href={`/api/pixel/workspace/download?project=${encodeURIComponent(project)}`} onClick={() => setMoreOpen(false)}><Download size={14} /><span>Download {project}.zip</span></a>}
        <a role="menuitem" href={OPENCODE_IDE_URL} target="_blank" rel="noopener noreferrer" onClick={() => setMoreOpen(false)}><Code2 size={14} /><span>Open in OpenCode IDE</span></a>
      </motion.div>}
    </AnimatePresence>
    {explorerOpen && <>
      <ProjectSwitcher workspace={workspace} includeDeps={includeDeps} onIncludeDeps={setIncludeDeps} onUploadFolder={() => folderRef.current?.click()} onUploadFiles={() => fileRef.current?.click()} />
      <AnimatePresence>
        {upload && <motion.div className={`orvyn-upload ${upload.error ? 'is-error' : ''}`} role={upload.error ? 'alert' : 'status'} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
          <div className="orvyn-upload-copy">
            <span className="truncate">{upload.error || `${upload.label} · ${upload.doneFiles}/${upload.totalFiles} files`}</span>
            {!upload.error && <small className="tabular-nums">{formatBytes(upload.doneBytes)} / {formatBytes(upload.totalBytes)}</small>}
            <button type="button" aria-label={upload.error ? 'Dismiss' : 'Cancel upload'} onClick={() => upload.error ? setUpload(null) : abortRef.current?.abort()}><X size={12} /></button>
          </div>
          {!upload.error && <div className="orvyn-liquid-track" role="progressbar" aria-label="Upload progress" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}><motion.div className="orvyn-liquid-fill" animate={{ width: `${Math.max(4, percent)}%` }} transition={{ type: 'spring', stiffness: 120, damping: 24 }} /></div>}
          {!upload.error && upload.skipped > 0 && <small>Skipped {upload.skipped} dependency/build files</small>}
        </motion.div>}
      </AnimatePresence>
      <div ref={scrollRef} className="orvyn-explorer-scroll">
        {panel !== 'explorer' && <button type="button" className="orvyn-panel-back" onClick={() => setPanel('explorer')}><ArrowLeft size={13} />Back to files</button>}
        {panel === 'search' && <SearchPanel machineId={workspace.machineId} project={project} files={files} onOpen={editor.open} />}
        {panel === 'changes' && <ChangesPanel project={project} modified={modified} onOpen={editor.open} />}
        {panel === 'explorer' && <>
          {!project && <p className="orvyn-panel-note">Pick a project above, or add a folder or .zip from the “…” menu.</p>}
          {project && treeError && <p role="alert" className="orvyn-panel-note">{treeError}</p>}
          {project && !tree && !treeError && <div className="orvyn-tree-skeleton" aria-label="Loading files">{Array.from({ length: 7 }, (_, i) => <span key={i} style={{ '--w': `${48 + ((i * 37) % 40)}%` }} />)}</div>}
          {tree && <div role="tree" aria-label={`${project} files`} className="orvyn-tree" onKeyDown={onTreeKey}>
            {tree.children.length === 0 && <p className="orvyn-panel-note">This project is empty. Ask Orvyn to scaffold something, or upload files.</p>}
            <TreeRows nodes={tree.children} depth={0} expanded={expanded} toggle={toggle} activePath={editor.active} modified={modified} git={git} onOpen={editor.open} />
            {tree.truncated && <p className="orvyn-panel-note">Showing the first 20,000 entries.</p>}
          </div>}
        </>}
      </div>
    </>}
  </section>
}
