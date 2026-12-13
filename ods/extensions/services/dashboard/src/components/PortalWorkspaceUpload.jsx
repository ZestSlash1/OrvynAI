import {useEffect, useRef, useState} from 'react'
import {Check, ChevronDown, Code2, Download, FileUp, Folder, FolderPlus, FolderUp, Loader2, X} from 'lucide-react'

const CHUNK_SIZE = 32 * 1024 * 1024 // 32 MB chunks for huge files
const SMALL_FILE_MAX = 4 * 1024 * 1024 // Files <= 4 MB get bundled into gzipped TAR batches
const BATCH_MAX_BYTES = 24 * 1024 * 1024 // 24 MB uncompressed per TAR batch (~3-5 MB gzipped)
const BATCH_MAX_FILES = 400
const PARALLEL_LARGE = 3

export const ACTIVE_PROJECT_KEY = 'orvyn.active-project.v1'
const IGNORED_SEGMENTS = new Set([
  'node_modules', '.next', 'dist', 'build', 'out', '.turbo', '.cache',
  '__pycache__', '.venv', 'venv', '.git', '.svn', '.hg', '.DS_Store',
  'coverage', '.pytest_cache', '.mypy_cache', 'target', 'bin', 'obj',
])

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx += 1
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`
}

function shouldSkipPath(relPath) {
  const parts = String(relPath || '').replace(/\\/g, '/').split('/')
  return parts.some(p => IGNORED_SEGMENTS.has(p))
}

export function getActiveProject() {
  try { return localStorage.getItem(ACTIVE_PROJECT_KEY) || '' } catch { return '' }
}

// Minimal POSIX ustar TAR builder (supports long paths via PAX/ustar prefix)
function buildTarHeader(name, size) {
  const enc = new TextEncoder()
  const header = new Uint8Array(512)
  const writeStr = (offset, str, maxLen) => {
    const bytes = enc.encode(str)
    header.set(bytes.subarray(0, maxLen), offset)
  }
  let fileName = name
  let prefix = ''
  if (enc.encode(name).length > 100) {
    const slash = name.lastIndexOf('/')
    if (slash > 0 && enc.encode(name.slice(slash + 1)).length <= 100 && enc.encode(name.slice(0, slash)).length <= 155) {
      prefix = name.slice(0, slash)
      fileName = name.slice(slash + 1)
    }
  }
  writeStr(0, fileName, 100)
  writeStr(100, '0000664\0', 8)
  writeStr(108, '0000000\0', 8)
  writeStr(116, '0000000\0', 8)
  writeStr(124, size.toString(8).padStart(11, '0') + '\0', 12)
  writeStr(136, Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 12)
  header.fill(0x20, 148, 156) // checksum spaces
  header[156] = 0x30 // '0' regular file
  writeStr(257, 'ustar\0', 6)
  writeStr(263, '00', 2)
  if (prefix) writeStr(345, prefix, 155)
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  writeStr(148, sum.toString(8).padStart(6, '0') + '\0 ', 8)
  return header
}

async function packTarGz(entries) {
  const parts = []
  const enc = new TextEncoder()
  for (const {file, relPath} of entries) {
    // Skip paths > 255 bytes in ustar by falling back to single-file upload if needed
    const buf = new Uint8Array(await file.arrayBuffer())
    parts.push(buildTarHeader(relPath, buf.byteLength))
    parts.push(buf)
    const pad = (512 - (buf.byteLength % 512)) % 512
    if (pad) parts.push(new Uint8Array(pad))
  }
  parts.push(new Uint8Array(1024)) // EOF blocks
  const tarBlob = new Blob(parts)
  if (typeof CompressionStream === 'function') {
    const compressed = tarBlob.stream().pipeThrough(new CompressionStream('gzip'))
    return await new Response(compressed).blob()
  }
  return tarBlob
}

export default function PortalWorkspaceUpload({disabled, onInsert}) {
  const folderRef = useRef(null)
  const fileRef = useRef(null)
  const menuRef = useRef(null)
  const abortRef = useRef(null)

  const [open, setOpen] = useState(false)
  const [projects, setProjects] = useState([])
  const [activeProject, setActiveProject] = useState(getActiveProject)
  const [includeDeps, setIncludeDeps] = useState(false)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [state, setState] = useState(null)

  const selectProject = (name) => {
    setActiveProject(name)
    try {
      if (name) localStorage.setItem(ACTIVE_PROJECT_KEY, name)
      else localStorage.removeItem(ACTIVE_PROJECT_KEY)
    } catch { /* ignore */ }
  }

  const refreshProjects = async () => {
    try {
      const res = await fetch('/api/pixel/workspace/uploads', {cache: 'no-store'})
      if (!res.ok) return
      const data = await res.json()
      const list = Array.isArray(data?.uploads) ? data.uploads : []
      setProjects(list)
      if (activeProject && !list.some(p => p.name === activeProject)) {
        selectProject('')
      }
    } catch { /* ignore */ }
  }

  useEffect(() => { void refreshProjects() }, [])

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
      setNewName('')
      setOpen(false)
      await refreshProjects()
    } catch (err) {
      setState({error: err?.message || 'Could not create project'})
    } finally {
      setCreating(false)
    }
  }

  const uploadSingleFile = async (file, relPath, signal, onBytes) => {
    const fileSize = file.size || 0
    const totalChunks = Math.max(1, Math.ceil(fileSize / CHUNK_SIZE))
    let lastResp = null
    for (let idx = 0; idx < totalChunks; idx += 1) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      const start = idx * CHUNK_SIZE
      const end = Math.min(fileSize, start + CHUNK_SIZE)
      const slice = fileSize === 0 ? new Blob([]) : file.slice(start, end)
      const isFinal = idx === totalChunks - 1

      const res = await fetch('/api/pixel/workspace/upload', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Upload-Path': encodeURIComponent(relPath),
          'X-Upload-Offset': String(start),
          'X-Upload-Final': isFinal ? '1' : '0',
          'X-Upload-Extract': '1',
        },
        body: slice,
      })
      if (!res.ok) {
        let detail = `Upload failed (HTTP ${res.status})`
        try { const payload = await res.json(); if (payload?.detail) detail = String(payload.detail) } catch { /* ignore */ }
        throw new Error(detail)
      }
      lastResp = await res.json()
      onBytes(end - start)
    }
    return lastResp
  }

  const uploadList = async (fileList, isFolder) => {
    const rawFiles = Array.from(fileList || [])
    if (!rawFiles.length) return
    setOpen(false)

    let skipped = 0
    const files = isFolder && !includeDeps
      ? rawFiles.filter(f => {
          const skip = shouldSkipPath(f.webkitRelativePath || f.name)
          if (skip) skipped += 1
          return !skip
        })
      : rawFiles

    if (!files.length) {
      setState({error: `All ${rawFiles.length} files were in ignored build/dependency folders. Enable "Include node_modules" to upload them.`})
      return
    }

    const controller = new AbortController()
    abortRef.current = controller
    const enc = new TextEncoder()

    const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0)
    let doneBytes = 0
    let doneFiles = 0
    const extractedDirs = []
    let extractedFileTotal = 0
    const rootFolder = isFolder ? (files[0].webkitRelativePath || files[0].name).split('/')[0] : null

    setState({
      doneFiles: 0,
      totalFiles: files.length,
      doneBytes: 0,
      totalBytes,
      skipped,
      phase: 'Packing & uploading',
      label: rootFolder || (files.length === 1 ? files[0].name : `${files.length} files`),
      error: null,
    })

    try {
      const smallEntries = []
      const largeEntries = []
      for (const file of files) {
        let relPath = (isFolder && file.webkitRelativePath) ? file.webkitRelativePath : file.name
        const lower = file.name.toLowerCase()
        const isArchive = ['.zip', '.tar.gz', '.tgz', '.tar.bz2', '.tar.xz', '.tar'].some(s => lower.endsWith(s))
        if (!isFolder && activeProject && !isArchive) {
          relPath = `${activeProject}/${file.name}`
        }
        const slash = relPath.lastIndexOf('/')
        const ustarSafe = enc.encode(relPath).length <= 100 || (slash > 0 && enc.encode(relPath.slice(slash + 1)).length <= 100 && enc.encode(relPath.slice(0, slash)).length <= 155)
        if (!isArchive && (file.size || 0) <= SMALL_FILE_MAX && ustarSafe) {
          smallEntries.push({file, relPath})
        } else {
          largeEntries.push({file, relPath})
        }
      }

      // 1. Upload all small files in compressed TAR.GZ batches (1 HTTP request per ~400 files!)
      let idx = 0
      while (idx < smallEntries.length) {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const batch = []
        let batchBytes = 0
        while (idx < smallEntries.length && batch.length < BATCH_MAX_FILES && (batchBytes === 0 || batchBytes + (smallEntries[idx].file.size || 0) <= BATCH_MAX_BYTES)) {
          batch.push(smallEntries[idx])
          batchBytes += (smallEntries[idx].file.size || 0)
          idx += 1
        }
        const tarGz = await packTarGz(batch)
        const res = await fetch('/api/pixel/workspace/upload-batch', {
          method: 'POST',
          signal: controller.signal,
          headers: {'Content-Type': 'application/gzip'},
          body: tarGz,
        })
        if (!res.ok) {
          let detail = `Batch upload failed (HTTP ${res.status})`
          try { const p = await res.json(); if (p?.detail) detail = String(p.detail) } catch { /* ignore */ }
          throw new Error(detail)
        }
        doneFiles += batch.length
        doneBytes += batchBytes
        setState(prev => prev ? {...prev, doneFiles, doneBytes} : null)
      }

      // 2. Upload large files / archives in parallel 32 MB chunks
      let lCursor = 0
      const largeWorker = async () => {
        while (lCursor < largeEntries.length) {
          if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
          const {file, relPath} = largeEntries[lCursor++]
          const resp = await uploadSingleFile(file, relPath, controller.signal, (delta) => {
            doneBytes += delta
            setState(prev => prev ? {...prev, doneBytes} : null)
          })
          if (resp?.extracted && resp?.extracted_dir) {
            extractedDirs.push(resp.extracted_dir)
            extractedFileTotal += Number(resp.extracted_files || 0)
          }
          doneFiles += 1
          setState(prev => prev ? {...prev, doneFiles, doneBytes} : null)
        }
      }
      if (largeEntries.length > 0) {
        await Promise.all(Array.from({length: Math.min(PARALLEL_LARGE, largeEntries.length)}, () => largeWorker()))
      }

      let selectedName = activeProject
      if (rootFolder) selectedName = rootFolder
      else if (extractedDirs.length > 0) selectedName = extractedDirs[0].replace(/^uploads\//, '').split('/')[0]
      if (selectedName) selectProject(selectedName)
      await refreshProjects()

      if (typeof onInsert === 'function') {
        const skipNote = skipped > 0 ? ` (skipped ${skipped} deps/build files)` : ''
        if (rootFolder) {
          onInsert(`I added the project folder \`uploads/${rootFolder}\` (${doneFiles} files, ${formatBytes(totalBytes)}${skipNote}). Inspect the codebase and let me know when you're ready.`)
        } else if (extractedDirs.length > 0) {
          onInsert(`I uploaded and extracted \`${extractedDirs[0]}\` (${extractedFileTotal} files, ${formatBytes(totalBytes)}). Inspect the codebase and let me know when you're ready.`)
        }
      }
      setState(null)
    } catch (err) {
      if (err?.name === 'AbortError') setState(null)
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
        <div role="menu" className="absolute bottom-full left-0 z-50 mb-2 w-72 rounded-xl border border-white/10 bg-[#141518] p-2 text-xs text-zinc-200 shadow-2xl">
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
