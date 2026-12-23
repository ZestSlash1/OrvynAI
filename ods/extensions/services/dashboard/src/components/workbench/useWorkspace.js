import { getMachineTree, listMachineProjects } from '../../lib/machinesApi'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ACTIVE_PROJECT_EVENT, AGENT_ACTIVITY_EVENT, PROJECTS_CHANGED_EVENT,
  changedPaths, currentAgentActivity, flattenTree, getActiveProject, publishProjectFiles,
  setActiveProject, versionMap,
} from '../../lib/orvynWorkbench'

const ACTIVE_POLL_MS = 3000
const IDLE_POLL_MS = 15000

export async function workspaceApi(path, options = {}) {
  const res = await fetch(path, { cache: 'no-store', ...options })
  const text = await res.text()
  let body = null
  if (text) {
    try { body = JSON.parse(text) } catch { body = { detail: text.slice(0, 200) } }
  }
  if (!res.ok) {
    const error = new Error(typeof body?.detail === 'string' ? body.detail : `Request failed (HTTP ${res.status})`)
    error.status = res.status
    throw error
  }
  return body
}

// Projects, the active project's tree, and which files changed while open.
export function useWorkspace(machineId = null) {
  const machineIdRef = useRef(machineId)
  machineIdRef.current = machineId
  const [projects, setProjects] = useState([])
  const [project, setProject] = useState(getActiveProject)
  const [tree, setTree] = useState(null)
  const [treeError, setTreeError] = useState('')
  const [loading, setLoading] = useState(false)
  const [versions, setVersions] = useState(() => new Map())
  const [modified, setModified] = useState(() => new Map())
  const [agentActive, setAgentActive] = useState(currentAgentActivity)
  const baseline = useRef({ project: '', versions: null })
  const ownSaves = useRef(new Map())
  const projectRef = useRef(project)
  projectRef.current = project

  const refreshProjects = useCallback(async () => {
    const currentMachine = machineIdRef.current
    if (currentMachine) {
      const items = await listMachineProjects(currentMachine)
      const list = items.map(item => (typeof item === 'string'
        ? { name: item, id: item, kind: 'folder', files: 0, bytes: 0 }
        : { ...item, name: item.name || item.id, id: item.id || item.name, kind: 'folder' }))
      setProjects(list)
      return list
    }
    try {
      const data = await workspaceApi('/api/pixel/workspace/uploads')
      const list = (Array.isArray(data?.uploads) ? data.uploads : []).filter(item => item.kind === 'folder')
      setProjects(list)
      return list
    } catch {
      setProjects([])
      return []
    }
  }, [])

  const refreshTree = useCallback(async ({ quiet = false } = {}) => {
    const name = projectRef.current
    if (!name) { setTree(null); setVersions(new Map()); return }
    if (!quiet) setLoading(true)
    const currentMachine = machineIdRef.current
    // An answer that arrives after you moved on must not replace the newer one.
    const outdated = () => projectRef.current !== name || machineIdRef.current !== currentMachine
    try {
      const data = currentMachine
        ? await getMachineTree(currentMachine, name)
        : await workspaceApi(`/api/pixel/workspace/tree?project=${encodeURIComponent(name)}`)
      if (outdated()) return
      const next = versionMap(data.children)
      const previous = baseline.current.project === name ? baseline.current.versions : null
      if (previous) {
        const changed = changedPaths(previous, next).filter(path => ownSaves.current.get(path) !== next.get(path))
        if (changed.length) {
          setModified(current => {
            const map = new Map(current)
            const at = Date.now()
            for (const path of changed) map.set(path, { by: 'orvyn', at, isNew: !previous.has(path) })
            return map
          })
        }
      }
      baseline.current = { project: name, versions: next }
      setTree(data)
      setVersions(next)
      setTreeError('')
      publishProjectFiles(name, flattenTree(data.children).map(node => node.path))
    } catch (error) {
      if (!outdated()) setTreeError(error.message)
    } finally {
      if (!quiet && !outdated()) setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshProjects().catch(error => setTreeError(error.message))
    const onProject = event => setProject(event.detail || '')
    const onChanged = () => { refreshProjects().catch(error => setTreeError(error.message)); void refreshTree({ quiet: true }) }
    const onActivity = event => setAgentActive(Boolean(event.detail))
    window.addEventListener(ACTIVE_PROJECT_EVENT, onProject)
    window.addEventListener(PROJECTS_CHANGED_EVENT, onChanged)
    window.addEventListener(AGENT_ACTIVITY_EVENT, onActivity)
    return () => {
      window.removeEventListener(ACTIVE_PROJECT_EVENT, onProject)
      window.removeEventListener(PROJECTS_CHANGED_EVENT, onChanged)
      window.removeEventListener(AGENT_ACTIVITY_EVENT, onActivity)
    }
  }, [refreshProjects, refreshTree])

  useEffect(() => {
    refreshProjects().catch(error => setTreeError(error.message))
  }, [machineId, refreshProjects])

  useEffect(() => {
    setTree(null)
    setModified(new Map())
    ownSaves.current = new Map()
    publishProjectFiles(project, [])
    void refreshTree()
  }, [machineId, project, refreshTree])

  // Follow Orvyn while it works; settle once more when its turn ends.
  // A machine's whole file list takes about a second to build, so it is read
  // again only when a turn ends or the owner comes back to the page. Open files
  // and changes follow `pulse`, which ticks every time.
  const [pulse, setPulse] = useState(0)
  const wasActive = useRef(agentActive)
  useEffect(() => {
    if (!project) return undefined
    const follow = everything => {
      setPulse(value => value + 1)
      if (everything || !machineIdRef.current) void refreshTree({ quiet: true })
    }
    if (wasActive.current && !agentActive) follow(true)
    wasActive.current = agentActive
    const timer = setInterval(() => { if (!document.hidden) follow(false) }, agentActive ? ACTIVE_POLL_MS : IDLE_POLL_MS)
    const onVisible = () => { if (!document.hidden) follow(true) }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [agentActive, project, refreshTree])

  const selectProject = useCallback(name => setActiveProject(name), [])

  const markSaved = useCallback((path, version) => {
    ownSaves.current.set(path, version)
    setModified(current => new Map(current).set(path, { by: 'you', at: Date.now(), isNew: false }))
    setVersions(current => new Map(current).set(path, version))
    setPulse(value => value + 1)
  }, [])

  const clearModified = useCallback(path => {
    setModified(current => {
      if (!current.has(path)) return current
      const map = new Map(current)
      map.delete(path)
      return map
    })
  }, [])

  return {
    machineId, projects, project, tree, treeError, loading, versions, modified, agentActive, pulse,
    refreshProjects, refreshTree, selectProject, markSaved, clearModified,
  }
}
