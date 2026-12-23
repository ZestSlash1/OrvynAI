import { useCallback, useEffect, useRef, useState } from 'react'
import { readLineBreaks, writeLineBreaks } from '../../lib/editorChanges'
import { followPlace, startOfFile } from '../../lib/editorPlace'
import { languageForPath, lineDiff } from '../../lib/orvynWorkbench'
import { readMachineFile, writeMachineFile } from '../../lib/machinesApi'
import { dropEdit, hasUnstoredEdits, keepEdit, unsavedEdit } from '../../lib/unsavedEdits'
import { useBeforeUnload } from '../../hooks/useBeforeUnload'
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
  const { machineId, project, versions, pulse, markSaved, clearModified } = workspace
  const machineIdRef = useRef(machineId)
  machineIdRef.current = machineId
  const [tabs, setTabs] = useState([])
  const [active, setActive] = useState('')
  const [jump, setJump] = useState(null)
  const [toast, setToast] = useState(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const projectRef = useRef(project)
  // Which project on which machine: an answer about another one is ignored.
  const source = useCallback(() => `${machineIdRef.current || ''}:${projectRef.current}`, [])
  const fileKey = useCallback(path => `${source()}/${path}`, [source])
  const places = useRef(new Map())
  const placeIn = useCallback(path => {
    const key = fileKey(path)
    if (!places.current.has(key)) places.current.set(key, startOfFile())
    return places.current.get(key)
  }, [fileKey])
  // Someone other than you changed the text: stay on the same line.
  const keepPlace = useCallback((path, content) => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (tab?.content) Object.assign(placeIn(path), followPlace(placeIn(path), tab.content, content))
  }, [placeIn])

  const patch = useCallback((path, change) => {
    setTabs(current => current.map(tab => tab.path === path ? { ...tab, ...(typeof change === 'function' ? change(tab) : change) } : tab))
  }, [])

  const notify = useCallback((text, tone = 'ok') => setToast({ text, tone, at: Date.now() }), [])
  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 2200)
    return () => clearTimeout(timer)
  }, [toast])

  // Your unsaved edits outlive this view: another chat, another project, a reload.
  const [atRisk, setAtRisk] = useState(false)
  useBeforeUnload(atRisk)
  useEffect(() => {
    for (const tab of tabs) {
      if (tab.saved == null || tab.binary) continue
      if (tab.content === tab.saved) dropEdit(fileKey(tab.path))
      else keepEdit(fileKey(tab.path), { content: tab.content, version: tab.version })
    }
    setAtRisk(hasUnstoredEdits())
  }, [tabs, fileKey])

  // Put a file's content from disk into its tab, with your unsaved edits on top.
  // A silent update happens while the file is open, so it marks which lines are new.
  const showDisk = useCallback((path, data, silent) => {
    const { text: content, lineBreak } = readLineBreaks(data.binary ? '' : data.content)
    const kept = silent || data.binary ? null : unsavedEdit(fileKey(path))
    // The same text as on disk: it was saved after all.
    const edit = kept?.content === content ? null : kept
    const now = silent ? Date.now() : null
    keepPlace(path, edit?.content ?? content)
    patch(path, tab => {
      const flash = silent && tab.saved != null && !data.binary
        ? { lines: addedLines(tab.saved, content), nonce: now } : null
      return {
        loading: false, error: '', binary: data.binary, size: data.size, version: edit ? edit.version : data.version,
        content: edit?.content ?? content, saved: content, lineBreak, diskChanged: Boolean(edit && edit.version !== data.version), missing: false, conflict: false,
        flash, updatedByOrvyn: now,
      }
    })
    if (silent) setTimeout(() => patch(path, tab => tab.updatedByOrvyn === now ? { updatedByOrvyn: null } : {}), 6000)
  }, [fileKey, keepPlace, patch])

  const load = useCallback(async (path, { silent = false } = {}) => {
    const name = projectRef.current
    const from = source()
    if (!silent) patch(path, { loading: true, error: '' })
    try {
      const currentMachine = machineIdRef.current
      const data = currentMachine
        ? await readMachineFile(currentMachine, name, path)
        : await workspaceApi(fileUrl(name, path))
      if (source() !== from) return
      showDisk(path, data, silent)
    } catch (error) {
      if (source() !== from) return
      if (error.status !== 404) { patch(path, { loading: false, error: error.message }); return }
      const edit = unsavedEdit(fileKey(path))
      patch(path, { loading: false, missing: true, ...(edit && { content: edit.content, saved: '' }) })
    }
  }, [fileKey, patch, source, showDisk])

  // Each project keeps its own open tabs. After a page reload the project is
  // known before its machine, so the files are read again when that arrives.
  useEffect(() => {
    projectRef.current = project
    const stored = project ? readStoredTabs(project) : null
    const restored = (stored?.paths || []).map(path => ({ path, language: languageForPath(path), content: '', saved: null, loading: true, view: 'code' }))
    setTabs(restored)
    setActive(stored?.active && stored.paths.includes(stored.active) ? stored.active : restored[0]?.path || '')
    restored.forEach(tab => { void load(tab.path) })
  }, [machineId, project, load])

  useEffect(() => { storeTabs(project, tabs, active) }, [project, tabs, active])

  // A machine's file list says nothing about versions, so read the open files
  // themselves. Treating "no version" as "deleted" would let Save overwrite
  // Orvyn's work without asking.
  const followOpenFiles = useCallback(async () => {
    const name = projectRef.current
    const from = source()
    const settled = tab => !tab.loading && !tab.saving && tab.saved != null
    await Promise.all(tabsRef.current.filter(settled).map(async ({ path }) => {
      try {
        const data = await readMachineFile(machineIdRef.current, name, path)
        const tab = tabsRef.current.find(item => item.path === path)
        if (source() !== from || !tab || !settled(tab)) return
        if (data.version === tab.version) { if (tab.missing) patch(path, { missing: false }) }
        else if (tab.content === tab.saved) showDisk(path, data, true)
        else if (!tab.diskChanged) patch(path, { diskChanged: true })
      } catch (error) {
        // Any other failure means the machine cannot be reached right now: keep what is open.
        if (error.status === 404 && source() === from) patch(path, { missing: true })
      }
    }))
  }, [patch, source, showDisk])
  useEffect(() => { if (machineId && pulse) void followOpenFiles() }, [machineId, pulse, followOpenFiles])

  // Follow disk changes reported by the tree poll.
  useEffect(() => {
    if (machineId) return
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
  }, [machineId, versions, load, patch])

  const open = useCallback((path, position = null) => {
    if (!path) return
    clearModified(path)
    if (!tabsRef.current.some(tab => tab.path === path)) {
      setTabs(current => [...current, { path, language: languageForPath(path), content: '', saved: null, loading: true, view: 'code' }])
      void load(path)
    }
    setActive(path)
    // A position without a line only puts the keyboard in the file.
    if (position?.line) patch(path, { view: 'code' })
    if (position) setJump({ ...position, path })
  }, [clearModified, load, patch])

  // Goes to the first line Orvyn wrote and lights all of them again.
  const showUpdate = useCallback(path => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (!tab?.flash?.lines.length) return
    const rows = tab.content.split('\n')
    const line = tab.flash.lines.find(number => rows[number - 1]?.trim()) || tab.flash.lines[0]
    patch(path, { view: 'code', flash: { ...tab.flash, nonce: Date.now() } })
    setJump({ path, line })
  }, [patch])

  const close = useCallback(path => {
    const tab = tabsRef.current.find(item => item.path === path)
    const dirty = tab?.saved != null && tab.content !== tab.saved
    // A file that could not be opened may still have an edit waiting for it.
    if ((dirty || unsavedEdit(fileKey(path))) && !globalThis.confirm?.(`Close ${path} without saving your changes?`)) return
    dropEdit(fileKey(path))
    // Opening it again finds your line, but starts a new history.
    const { start, end } = placeIn(path)
    places.current.set(fileKey(path), { start, end })
    setTabs(current => {
      const index = current.findIndex(item => item.path === path)
      const next = current.filter(item => item.path !== path)
      setActive(value => value !== path ? value : (next[index] || next[index - 1])?.path || '')
      return next
    })
  }, [fileKey, placeIn])

  const edit = useCallback((path, content) => patch(path, { content }), [patch])
  // Unlike a change on disk, this is one you can undo.
  const rewrite = useCallback((path, content) => { keepPlace(path, content); placeIn(path).undoable = content; patch(path, { content }) }, [keepPlace, patch, placeIn])
  const setView = useCallback((path, view) => patch(path, { view }), [patch])

  const save = useCallback(async (path, { force = false } = {}) => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (!tab || tab.binary || tab.saved == null || tab.saving) return
    const name = projectRef.current
    patch(path, { saving: true })
    try {
      const currentMachine = machineIdRef.current
      const content = writeLineBreaks(tab.content, tab.lineBreak)
      const baseVersion = force || tab.missing ? null : tab.version
      const data = currentMachine
        ? await writeMachineFile(currentMachine, { project: name, path, content, base_version: baseVersion })
        : await workspaceApi('/api/pixel/workspace/file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ project: name, path, content, base_version: baseVersion }),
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
    patch(path, { view: 'diff', diskContent: data.binary ? '' : readLineBreaks(data.content).text, diskVersion: data.version })
  }, [patch])

  const reload = useCallback(path => {
    const tab = tabsRef.current.find(item => item.path === path)
    if (tab && tab.content !== tab.saved && !globalThis.confirm?.(`Discard your changes to ${path} and load the version on disk?`)) return
    dropEdit(fileKey(path))
    patch(path, { saved: null, view: 'code', diskContent: undefined })
    void load(path)
  }, [fileKey, load, patch])

  const activeTab = tabs.find(tab => tab.path === active) || null
  return { tabs, active, activeTab, jump, toast, placeIn, open, showUpdate, close, edit, rewrite, save, reload, setActive, setView, compareWithDisk, notify }
}
