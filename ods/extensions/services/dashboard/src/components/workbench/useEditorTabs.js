import { useCallback, useEffect, useRef, useState } from 'react'
import { languageForPath, lineDiff } from '../../lib/orvynWorkbench'
import { readMachineFile, writeMachineFile } from '../../lib/machinesApi'
import { workspaceApi } from './useWorkspace'

const TABS_KEY = 'orvyn.workbench-tabs.v1'

function readStoredTabs(project) {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(TABS_KEY) || '{}')?.[project]
    return Array.isArray(value?.paths) ? { paths: value.paths.filter(p => typeof p === 'string').slice(0, 20), active: value.active || '' } : null
  } catch { return null }
}

function storeTabs(project, tabs, active) {
  if (!project) return
  try {
    const all = JSON.parse(globalThis.localStorage?.getItem(TABS_KEY) || '{}')
    all[project] = { paths: tabs.map(tab => tab.path), active }
    globalThis.localStorage?.setItem(TABS_KEY, JSON.stringify(all))
  } catch { /* Tabs are restored only when storage is available. */ }
}

function fileUrl(project, path) {
  return `/api/pixel/workspace/file?project=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}`
}

function addedLines(before, after) {
  const rows = lineDiff(before, after)
  return rows ? rows.filter(row => row.type === 'add').map(row => row.right).slice(0, 400) : []
}

// Open files for the active project: load, edit, save with conflict checks,
// and follow edits Orvyn makes on disk.
export function useEditorTabs(workspace) {
  const { machineId, project, versions, markSaved, clearModified } = workspace
  const machineIdRef = useRef(machineId)
  machineIdRef.current = machineId
  const [tabs, setTabs] = useState([])
  const [active, setActive] = useState('')
  const [jump, setJump] = useState(null)
  const [toast, setToast] = useState(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const projectRef = useRef(project)

  const patch = useCallback((path, change) => {
    setTabs(current => current.map(tab => tab.path === path ? { ...tab, ...(typeof change === 'function' ? change(tab) : change) } : tab))
  }, [])

  const notify = useCallback((text, tone = 'ok') => setToast({ text, tone, at: Date.now() }), [])
  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 2200)
    return () => clearTimeout(timer)
  }, [toast])

  const load = useCallback(async (path, { silent = false } = {}) => {
    const name = projectRef.current
    if (!silent) patch(path, { loading: true, error: '' })
    try {
      const currentMachine = machineIdRef.current
      const data = currentMachine
        ? await readMachineFile(currentMachine, name, path)
        : await workspaceApi(fileUrl(name, path))
      if (projectRef.current !== name) return
      patch(path, tab => {
        const content = data.binary ? '' : data.content
        const flash = silent && tab.saved != null && !data.binary
          ? { lines: addedLines(tab.saved, content), nonce: Date.now() } : null
        return {
          loading: false, error: '', binary: data.binary, size: data.size, version: data.version,
          content, saved: content, diskChanged: false, missing: false, conflict: false,
          flash, updatedByOrvyn: silent ? Date.now() : null,
        }
      })
      if (silent) setTimeout(() => patch(path, { updatedByOrvyn: null }), 6000)
    } catch (error) {
      if (projectRef.current !== name) return
      patch(path, error.status === 404 ? { loading: false, missing: true } : { loading: false, error: error.message })
    }
  }, [patch])

  // Each project keeps its own open tabs.
  useEffect(() => {
    projectRef.current = project
    const stored = project ? readStoredTabs(project) : null
    const restored = (stored?.paths || []).map(path => ({ path, language: languageForPath(path), content: '', saved: null, loading: true, view: 'code' }))
    setTabs(restored)
    setActive(stored?.active && stored.paths.includes(stored.active) ? stored.active : restored[0]?.path || '')
    restored.forEach(tab => { void load(tab.path) })
  }, [project, load])

  useEffect(() => { storeTabs(project, tabs, active) }, [project, tabs, active])

  // Follow disk changes reported by the tree poll.
  useEffect(() => {
    for (const tab of tabsRef.current) {
      if (tab.loading || tab.saving || tab.saved == null) continue
      const diskVersion = versions.get(tab.path)
      if (!diskVersion) {
        if (versions.size && !tab.missing) patch(tab.path, { missing: true })
        continue
      }
      if (diskVersion === tab.version) continue
      if (tab.content === tab.saved) void load(tab.path, { silent: true })
      else if (!tab.diskChanged) patch(tab.path, { diskChanged: true })
    }
  }, [versions, load, patch])

  const open = useCallback((path, position = null) => {
    if (!path) return
    clearModified(path)
    if (!tabsRef.current.some(tab => tab.path === path)) {
      setTabs(current => [...current, { path, language: languageForPath(path), content: '', saved: null, loading: true, view: 'code' }])
      void load(path)
    }
    setActive(path)
    if (position?.line) setJump({ ...position, nonce: Date.now() })
  }, [clearModified, load])

  const close = useCallback(path => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (tab && tab.saved != null && tab.content !== tab.saved && !globalThis.confirm?.(`Close ${path} without saving your changes?`)) return
    setTabs(current => {
      const index = current.findIndex(item => item.path === path)
      const next = current.filter(item => item.path !== path)
      setActive(value => value !== path ? value : (next[index] || next[index - 1])?.path || '')
      return next
    })
  }, [])

  const edit = useCallback((path, content) => patch(path, { content }), [patch])
  const setView = useCallback((path, view) => patch(path, { view }), [patch])

  const save = useCallback(async (path, { force = false } = {}) => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (!tab || tab.binary || tab.saved == null || tab.saving) return
    const name = projectRef.current
    patch(path, { saving: true })
    try {
      const currentMachine = machineIdRef.current
      const baseVersion = force || tab.missing ? null : tab.version
      const data = currentMachine
        ? await writeMachineFile(currentMachine, { project: name, path, content: tab.content, base_version: baseVersion })
        : await workspaceApi('/api/pixel/workspace/file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project: name, path, content: tab.content, base_version: baseVersion }),
          })
      if (projectRef.current !== name) return
      patch(path, current => ({ saving: false, saved: tab.content, version: data.version, conflict: false, diskChanged: false, missing: false,
        content: current.content }))
      markSaved(path, data.version)
      notify(`Saved ${path.split('/').pop()}`)
    } catch (error) {
      patch(path, error.status === 409 ? { saving: false, conflict: true, diskChanged: true } : { saving: false })
      notify(error.status === 409 ? 'Orvyn changed this file on disk. Compare before saving.' : error.message, 'error')
    }
  }, [markSaved, notify, patch])

  const compareWithDisk = useCallback(async path => {
    const name = projectRef.current
    const currentMachine = machineIdRef.current
    const data = currentMachine
      ? await readMachineFile(currentMachine, name, path)
      : await workspaceApi(fileUrl(name, path))
    patch(path, { view: 'diff', diskContent: data.binary ? '' : data.content, diskVersion: data.version })
  }, [patch])

  const reload = useCallback(path => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (tab && tab.content !== tab.saved && !globalThis.confirm?.(`Discard your changes to ${path} and load the version on disk?`)) return
    patch(path, { saved: null, view: 'code', diskContent: undefined })
    void load(path)
  }, [load, patch])

  const activeTab = tabs.find(tab => tab.path === active) || null
  return { tabs, active, activeTab, jump, toast, open, close, edit, save, reload, setActive, setView, compareWithDisk, notify }
}
