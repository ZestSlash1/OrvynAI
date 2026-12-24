import {useEffect, useRef, useState} from 'react'
import {ACTIVE_PROJECT_EVENT, PROJECTS_CHANGED_EVENT, announceProjectsChanged, currentConversationContext, getActiveProject, setActiveProject} from '../lib/orvynWorkbench'
import {chooseUpload, isUploading, reportUploadError, useChatUpload} from '../lib/chatUpload'
import {formatBytes} from '../lib/workspaceUploader'
import {Check, ChevronDown, Code2, Download, FileUp, Folder, FolderPlus, FolderUp, Loader2} from 'lucide-react'

export { ACTIVE_PROJECT_KEY, getActiveProject } from '../lib/orvynWorkbench'

/** The project a chat is about, and the way to bring in another one. */
export default function PortalWorkspaceUpload({disabled, onInsert}) {
  const folderRef = useRef(null)
  const fileRef = useRef(null)
  const menuRef = useRef(null)

  const [open, setOpen] = useState(false)
  const [projects, setProjects] = useState([])
  const [activeProject, setActiveProjectState] = useState(getActiveProject)
  const [includeDeps, setIncludeDeps] = useState(false)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const busy = isUploading(useChatUpload())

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
      reportUploadError(err?.message || 'Could not create project')
    } finally {
      setCreating(false)
    }
  }

  const choose = (fileList, isFolder) => {
    setOpen(false)
    chooseUpload(fileList, {isFolder, activeProject, includeDeps, onDone: result => {
      if (result?.selectedName) selectProject(result.selectedName)
      announceProjectsChanged()
      if (result?.composerNote) onInsert?.(result.composerNote)
    }})
  }

  return (
    <div ref={menuRef} className="composer-project relative inline-flex items-center gap-1">
      <input ref={folderRef} hidden multiple type="file" webkitdirectory="" directory="" aria-label="Add project folder" disabled={disabled || busy} onChange={e => { const l = e.target.files; choose(l, true); e.target.value = '' }} />
      <input ref={fileRef} hidden multiple type="file" aria-label="Upload files or archive" disabled={disabled || busy} onChange={e => { const l = e.target.files; choose(l, false); e.target.value = '' }} />

      <button type="button" title={activeProject ? `Active project workspace: uploads/${activeProject}` : 'Add or select a project folder'} aria-label="Project workspace" aria-expanded={open} className="inline-flex items-center gap-1.5" disabled={disabled || busy} onClick={() => setOpen(v => !v)}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Folder size={14} />}
        <span className="max-w-[140px] truncate">{activeProject ? activeProject : 'Add Folder'}</span>
        <ChevronDown size={12} />
      </button>

      {open && <div role="menu" className="project-menu">
        <header><strong>Projects</strong>
          <a href="https://code.slatebase.dev" target="_blank" rel="noopener noreferrer" title="Open full OpenCode IDE"><Code2 size={13} aria-hidden="true" />IDE</a></header>
        <div className="project-menu-add">
          <button type="button" onClick={() => folderRef.current?.click()}><FolderUp size={14} aria-hidden="true" />Add folder</button>
          <button type="button" onClick={() => fileRef.current?.click()}><FileUp size={14} aria-hidden="true" />Files or zip</button>
        </div>
        <label><input type="checkbox" checked={includeDeps} onChange={event => setIncludeDeps(event.target.checked)} /><span>Also send packages and build folders, such as node_modules</span></label>
        <form onSubmit={handleCreateProject}>
          <input type="text" aria-label="New project name" value={newName} onChange={event => setNewName(event.target.value)} placeholder="New empty project…" maxLength={60} />
          <button type="submit" aria-label="Create project" title="Create an empty project" disabled={!newName.trim() || creating}><FolderPlus size={14} aria-hidden="true" /></button>
        </form>
        <div className="project-menu-list">
          {projects.length === 0 && <p>No projects yet.</p>}
          {projects.map(project => <div key={project.name} className="project-menu-row" data-chosen={activeProject === project.name || undefined}>
            <button type="button" onClick={() => { selectProject(project.name); setOpen(false) }}>
              {activeProject === project.name ? <Check size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
              <span>{project.name}</span><small className="tabular-nums">{formatBytes(project.bytes)}</small>
            </button>
            <a href={`/api/pixel/workspace/download?project=${encodeURIComponent(project.name)}`} aria-label={`Download ${project.name}`} title={`${Number(project.files).toLocaleString('en-US')} files. Download as a zip`}><Download size={13} aria-hidden="true" /></a>
          </div>)}
        </div>
        {activeProject && <button type="button" className="project-menu-leave" onClick={() => { selectProject(''); setOpen(false) }}>Leave this project</button>}
      </div>}

    </div>
  )
}
