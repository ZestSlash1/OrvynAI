import {useEffect, useRef, useState} from 'react'
import {ACTIVE_PROJECT_EVENT, PROJECTS_CHANGED_EVENT, announceProjectsChanged, currentConversationContext, getActiveProject, setActiveProject} from '../lib/orvynWorkbench'
import {UploadSkippedError, formatBytes, uploadWorkspaceFiles} from '../lib/workspaceUploader'
import {Check, ChevronDown, Code2, Download, FileUp, Folder, FolderPlus, FolderUp, Loader2, X} from 'lucide-react'

export { ACTIVE_PROJECT_KEY, getActiveProject } from '../lib/orvynWorkbench'

export default function PortalWorkspaceUpload({disabled, onInsert}) {
  const folderRef = useRef(null)
  const fileRef = useRef(null)
  const menuRef = useRef(null)
  const abortRef = useRef(null)

  const [open, setOpen] = useState(false)
  const [projects, setProjects] = useState([])
  const [activeProject, setActiveProjectState] = useState(getActiveProject)
  const [includeDeps, setIncludeDeps] = useState(false)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [state, setState] = useState(null)

  const selectProject = (name) => setActiveProject(name)

  const refreshProjects = async () => {
    try {
      const res = await fetch('/api/pixel/workspace/uploads', {cache: 'no-store'})
      if (!res.ok) return
      const data = await res.json()
      const list = Array.isArray(data?.uploads) ? data.uploads : []
      setProjects(list)
      // A chat about a project on a machine keeps it: only uploads are listed here.
      if (activeProject && !currentConversationContext().machineId && !list.some(p => p.name === activeProject)) {
        selectProject('')
      }
    } catch { /* ignore */ }
  }

  useEffect(() => { void refreshProjects() }, [])

  // The workbench explorer and this picker share one active project.
  useEffect(() => {
    const onProject = event => setActiveProjectState(event.detail || '')
    const onChanged = () => { void refreshProjects() }
    window.addEventListener(ACTIVE_PROJECT_EVENT, onProject)
    window.addEventListener(PROJECTS_CHANGED_EVENT, onChanged)
    return () => {
      window.removeEventListener(ACTIVE_PROJECT_EVENT, onProject)
      window.removeEventListener(PROJECTS_CHANGED_EVENT, onChanged)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void refreshProjects()
    const onDocClick = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const cancelUpload = () => abortRef.current?.abort()

  const handleCreateProject = async (e) => {
    e.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed || creating) return
    setCreating(true)
    try {
      const res = await fetch('/api/pixel/workspace/project', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: trimmed}),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.detail || `HTTP ${res.status}`)
      selectProject(data.name)
      announceProjectsChanged()
      setNewName('')
      setOpen(false)
      await refreshProjects()
    } catch (err) {
      setState({error: err?.message || 'Could not create project'})
    } finally {
      setCreating(false)
    }
  }

  const uploadList = async (fileList, isFolder) => {
    if (!fileList?.length) return
    setOpen(false)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const result = await uploadWorkspaceFiles(fileList, {
        isFolder, activeProject, includeDeps, signal: controller.signal,
        onProgress: progress => setState({...progress, phase: 'Packing & uploading', error: null}),
      })
      if (result?.selectedName) selectProject(result.selectedName)
      await refreshProjects()
      announceProjectsChanged()
      if (typeof onInsert === 'function' && result?.composerNote) onInsert(result.composerNote)
      setState(null)
    } catch (err) {
      if (err?.name === 'AbortError') setState(null)
      else if (err instanceof UploadSkippedError) setState({error: err.message})
      else setState(prev => prev ? {...prev, error: err?.message || 'Upload failed'} : {error: err?.message || 'Upload failed'})
    } finally {
      abortRef.current = null
    }
  }

  const busy = Boolean(state && !state.error)

  return (
    <div ref={menuRef} className="relative inline-flex items-center gap-1">
      <input ref={folderRef} hidden multiple type="file" webkitdirectory="" directory="" aria-label="Add project folder" disabled={disabled || busy} onChange={e => { const l = e.target.files; void uploadList(l, true); e.target.value = '' }} />
      <input ref={fileRef} hidden multiple type="file" aria-label="Upload files or archive" disabled={disabled || busy} onChange={e => { const l = e.target.files; void uploadList(l, false); e.target.value = '' }} />

      <button type="button" title={activeProject ? `Active project workspace: uploads/${activeProject}` : 'Add or select a project folder'} aria-label="Project workspace" aria-expanded={open} className="inline-flex items-center gap-1.5" disabled={disabled || busy} onClick={() => setOpen(v => !v)}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Folder size={14} />}
        <span className="max-w-[140px] truncate">{activeProject ? activeProject : 'Add Folder'}</span>
        <ChevronDown size={12} />
      </button>

      {open && (
        <div role="menu" className="absolute bottom-full left-0 z-50 mb-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-white/10 bg-[#141518] p-2 text-xs text-zinc-200 shadow-2xl">
          <div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            <span>Workspace Projects</span>
            <a href="https://code.slatebase.dev" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 normal-case tracking-normal text-zinc-300 hover:text-white" title="Open full OpenCode IDE">
              <Code2 size={12} /> IDE
            </a>
          </div>

          <div className="mb-2 flex gap-1.5">
            <button type="button" className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 font-medium text-white hover:bg-white/15" onClick={() => folderRef.current?.click()}>
              <FolderUp size={13} /> Add Folder
            </button>
            <button type="button" className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/5 px-2.5 py-1.5 text-zinc-200 hover:bg-white/10" onClick={() => fileRef.current?.click()}>
              <FileUp size={13} /> Files / Zip
            </button>
          </div>

          <label className="mb-2 flex cursor-pointer items-center gap-2 px-1.5 text-[11px] text-zinc-400">
            <input type="checkbox" checked={includeDeps} onChange={e => setIncludeDeps(e.target.checked)} className="rounded border-white/20" />
            <span>Include node_modules / build folders</span>
          </label>

          <form onSubmit={handleCreateProject} className="mb-2 flex gap-1">
            <input type="text" value={newName} onChange={e => setNewName(e.target.value)} placeholder="New project name..." maxLength={60} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none" />
            <button type="submit" disabled={!newName.trim() || creating} className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-white hover:bg-white/15 disabled:opacity-40" title="Create blank project folder">
              <FolderPlus size={13} />
            </button>
          </form>

          <div className="max-h-44 space-y-0.5 overflow-y-auto border-t border-white/10 pt-1.5">
            {projects.length === 0 ? (
              <div className="px-2 py-2 text-center text-[11px] text-zinc-500">No projects yet. Add a folder or zip above.</div>
            ) : (
              projects.map(p => {
                const isSel = activeProject === p.name
                return (
                  <div key={p.name} className={`flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 ${isSel ? 'bg-white/15 text-white' : 'hover:bg-white/5'}`}>
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => { selectProject(p.name); setOpen(false) }}>
                      {isSel ? <Check size={12} className="shrink-0 text-emerald-400" /> : <Folder size={12} className="shrink-0 text-zinc-400" />}
                      <span className="truncate font-medium">{p.name}</span>
                      <span className="shrink-0 text-[10px] text-zinc-400">{p.files}f · {formatBytes(p.bytes)}</span>
                    </button>
                    <a href={`/api/pixel/workspace/download?project=${encodeURIComponent(p.name)}`} className="shrink-0 rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white" title={`Download ${p.name}.zip`}>
                      <Download size={12} />
                    </a>
                  </div>
                )
              })
            )}
          </div>

          {activeProject && (
            <button type="button" onClick={() => { selectProject(''); setOpen(false) }} className="mt-1.5 w-full rounded-lg border-t border-white/10 pt-1.5 text-center text-[11px] text-zinc-400 hover:text-white">
              Exit project workspace
            </button>
          )}
        </div>
      )}

      {state && (
        <span role={state.error ? 'alert' : 'status'} className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs text-theme-text-secondary">
          {state.error ? (
            <>
              <span className="text-red-400">{state.error}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setState(null)}><X size={12} /></button>
            </>
          ) : (
            <>
              <span>
                {state.label}: {state.doneFiles}/{state.totalFiles} ({formatBytes(state.doneBytes)} / {formatBytes(state.totalBytes)})
                {state.skipped > 0 ? ` · skipped ${state.skipped} deps` : ''}
              </span>
              <button type="button" aria-label="Cancel upload" onClick={cancelUpload}><X size={12} /></button>
            </>
          )}
        </span>
      )}
    </div>
  )
}
