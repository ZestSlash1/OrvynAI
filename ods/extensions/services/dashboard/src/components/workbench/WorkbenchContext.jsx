import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { useWorkspace } from './useWorkspace'
import { useEditorTabs } from './useEditorTabs'
import { useGitChanges } from './useGitChanges'
import { rememberFile } from '../../lib/recentFiles'
import { mergeDiffFiles } from '../../lib/diffFiles'
import {
  CONVERSATION_CONTEXT_EVENT, currentConversationContext, currentWorkbenchRuntime, setActiveProject,
  storeWorkbenchMode, storedWorkbenchMode, WORKBENCH_COMMAND_EVENT, WORKBENCH_MODES, WORKBENCH_RUNTIME_EVENT,
} from '../../lib/orvynWorkbench'

const WorkbenchContext = createContext(null)
const MOBILE_QUERY = '(max-width: 767px)'

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => Boolean(globalThis.matchMedia?.(query).matches))
  useEffect(() => {
    const list = globalThis.matchMedia?.(query)
    if (!list) return undefined
    const onChange = () => setMatches(list.matches)
    list.addEventListener?.('change', onChange)
    return () => list.removeEventListener?.('change', onChange)
  }, [query])
  return matches
}

function isTypingInComposer(target) {
  return target?.closest?.('.pixel-composer, .pixel-command-dialog') != null
}

export function WorkbenchProvider({ children, initialProjectId, initialMachineId, initialStreamedChanges = [] }) {
  const [conversationCtx, setConversationCtx] = useState(() => {
    const current = currentConversationContext()
    return {
      machineId: initialMachineId !== undefined ? initialMachineId : current.machineId,
      projectId: initialProjectId !== undefined ? initialProjectId : current.projectId,
    }
  })
  const workspace = useWorkspace(conversationCtx.machineId)
  const editor = useEditorTabs(workspace)
  const [mode, setModeState] = useState(storedWorkbenchMode)
  // Whether the Files section of the sidebar is unfolded.
  const [explorerOpen, setExplorerOpen] = useState(true)
  const [filesOpen, setFilesOpen] = useState(false)
  const [diffsOpen, setDiffsOpen] = useState(false)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [streamedChanges, setStreamedChanges] = useState(() => (Array.isArray(initialStreamedChanges) ? initialStreamedChanges : []))
  const [focusedChange, setFocusedChange] = useState(null)
  // The terminal reads each request once, so it takes the keyboard when it was
  // asked for but not when it only moves to another pane.
  const [terminalRequest, setTerminalRequest] = useState(null)
  const [codeView, setCodeView] = useState('hub')
  const [mobilePane, setMobilePane] = useState('chat')
  const [runtime, setRuntime] = useState(currentWorkbenchRuntime)
  const mobile = useMediaQuery(MOBILE_QUERY)
  const isProjectBound = Boolean(conversationCtx.projectId && conversationCtx.projectId !== '__unassigned__')
  const git = useGitChanges(isProjectBound ? conversationCtx.machineId : null, isProjectBound ? conversationCtx.projectId : null, workspace.pulse)
  const changedFiles = useMemo(() => mergeDiffFiles(git.files, streamedChanges), [git.files, streamedChanges])
  const hasFiles = editor.tabs.length > 0

  const setMode = useCallback(next => {
    if (!WORKBENCH_MODES.includes(next)) return
    setModeState(next)
    storeWorkbenchMode(next)
    if (next === 'chat') setMobilePane('chat')
    if (next === 'code') setMobilePane('code')
  }, [])

  const bindContext = useCallback(({ machineId = null, projectId = null } = {}) => {
    const nextMachine = machineId || null
    const nextProject = projectId && projectId !== '__unassigned__' ? projectId : null
    setConversationCtx(prev => {
      if (prev.machineId !== nextMachine || prev.projectId !== nextProject) {
        setStreamedChanges([])
      }
      return { machineId: nextMachine, projectId: nextProject }
    })
    if (nextProject) {
      setActiveProject(nextProject)
      setCodeView('files')
    } else {
      setFilesOpen(false)
      setDiffsOpen(false)
      setTerminalOpen(false)
    }
  }, [])

  // The chat says once which project it belongs to, and once how it is doing.
  // These listeners stay for good: an effect that re-registers them loses
  // whatever is said in between, and the project tools never appear. Reading
  // the current values covers a chat that spoke before this mounted.
  useEffect(() => {
    const onContext = event => bindContext(event.detail || {})
    const onRuntime = event => setRuntime(event.detail)
    window.addEventListener(CONVERSATION_CONTEXT_EVENT, onContext)
    window.addEventListener(WORKBENCH_RUNTIME_EVENT, onRuntime)
    const current = currentConversationContext()
    if (initialProjectId === undefined && current.projectId) bindContext(current)
    setRuntime(currentWorkbenchRuntime())
    return () => {
      window.removeEventListener(CONVERSATION_CONTEXT_EVENT, onContext)
      window.removeEventListener(WORKBENCH_RUNTIME_EVENT, onRuntime)
    }
  }, [bindContext, initialProjectId])

  const openHub = useCallback(() => {
    setCodeView('hub')
    setMode('code')
  }, [setMode])

  // Everything about the code lives in one pane beside the chat: it shows the
  // open file or the changes. `null` means the chat has the whole width.
  const codePane = codeView !== 'files' ? (mode === 'code' ? 'hub' : null)
    : mode === 'code' || (mode === 'split' && (hasFiles || filesOpen || diffsOpen)) ? (diffsOpen ? 'changes' : 'files') : null

  const showCodePane = useCallback(view => {
    setCodeView('files')
    setDiffsOpen(view === 'changes')
    setModeState(current => {
      if (current !== 'chat') return current
      storeWorkbenchMode('split')
      return 'split'
    })
  }, [])

  const [quickOpen, setQuickOpen] = useState(false)
  const openFile = useCallback((path, position) => {
    editor.open(path, position)
    if (workspace.project) rememberFile(workspace.project, path)
    showCodePane('files')
    setFilesOpen(false)
    setMobilePane('code')
  }, [editor, workspace.project, showCodePane])

  const openChanges = useCallback(path => {
    setFocusedChange(path ? { path, nonce: Date.now() } : null)
    showCodePane('changes')
  }, [showCodePane])

  const toggleFiles = useCallback(() => {
    if (mobile) { setFilesOpen(value => !value); return }
    if (codePane === 'files') { setFilesOpen(false); setMode('chat'); return }
    setFilesOpen(true)
    showCodePane('files')
  }, [mobile, codePane, setMode, showCodePane])

  const toggleChanges = useCallback(() => {
    if (codePane === 'changes' || (mobile && diffsOpen)) setDiffsOpen(false)
    else openChanges()
  }, [codePane, mobile, diffsOpen, openChanges])

  const toggleTerminal = useCallback(() => {
    if (!terminalOpen) setTerminalRequest({ text: '', handled: false })
    setTerminalOpen(!terminalOpen)
  }, [terminalOpen])

  // Puts a command in the terminal's box. The owner decides whether it runs.
  const prepareCommand = useCallback(text => {
    setTerminalRequest({ text, handled: false })
    setTerminalOpen(true)
  }, [])

  useEffect(() => {
    const onCommand = event => {
      const { command, payload } = event.detail || {}
      if (command === 'mode') { setMode(payload); if (payload !== 'code') setMobilePane('chat') }
      if (command === 'open-file') openFile(payload?.path, payload?.position)
      if (command === 'changes') openChanges(payload?.path)
      if (command === 'terminal') toggleTerminal()
      if (command === 'quick-open') setQuickOpen(true)
      if (command === 'terminal-command') prepareCommand(payload)
      if (command === 'toggle-explorer') setExplorerOpen(value => !value)
      // The file tree lives in the sidebar; App opens the sidebar itself for these.
      if (command === 'show-explorer' || command === 'search' || command === 'upload-folder' || command === 'upload-files') setExplorerOpen(true)
      if (command === 'save' && editor.active) void editor.save(editor.active)
      if (command === 'close-tab' && editor.active) editor.close(editor.active)
    }
    window.addEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
    return () => window.removeEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
  }, [editor, openFile, openChanges, toggleTerminal, prepareCommand, setMode])

  // Alt+1/2/3 switch modes, Alt+4 the changes, Ctrl+` the terminal; Ctrl/⌘+S saves the active file from anywhere
  // except the chat composer, whose own shortcuts stay untouched.
  useEffect(() => {
    const onKey = event => {
      if (event.isComposing) return
      // Option+1 types "¡" on a Mac, so go by the key's place, not its letter.
      const digit = /^(?:Digit)?([1-4])$/.exec(event.code || event.key)?.[1]
      if (event.altKey && !event.ctrlKey && !event.metaKey && digit) {
        event.preventDefault()
        if (digit !== '4') setMode(WORKBENCH_MODES[Number(digit) - 1])
        else if (isProjectBound) toggleChanges()
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p' && workspace.project) {
        event.preventDefault()
        if (!document.querySelector('dialog[open]')) setQuickOpen(true)
        return
      }
      if (event.ctrlKey && !event.altKey && !event.metaKey && event.code === 'Backquote' && isProjectBound) {
        event.preventDefault()
        toggleTerminal()
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's' && !isTypingInComposer(event.target)) {
        if (!editor.active || event.defaultPrevented) return
        event.preventDefault()
        void editor.save(editor.active)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor, setMode, workspace.project, isProjectBound, toggleChanges, toggleTerminal])

  const value = useMemo(() => ({
    workspace, editor: { ...editor, open: openFile, setActive: path => { editor.setActive(path); showCodePane('files') } },
    mode, setMode, explorerOpen, setExplorerOpen,
    filesOpen, setFilesOpen, diffsOpen, setDiffsOpen, terminalOpen, setTerminalOpen, terminalRequest,
    quickOpen, setQuickOpen, codePane, openChanges, toggleFiles, toggleChanges, toggleTerminal, git, changedFiles, focusedChange,
    streamedChanges, setStreamedChanges,
    codeView, setCodeView, openHub, isProjectBound,
    activeMachineId: conversationCtx.machineId, activeProjectId: conversationCtx.projectId, bindContext,
    mobile, mobilePane, setMobilePane, runtime,
  }), [workspace, editor, openFile, showCodePane, mode, setMode, explorerOpen, filesOpen, diffsOpen, terminalOpen, terminalRequest, quickOpen, codePane, openChanges, toggleFiles, toggleChanges, toggleTerminal, git, changedFiles, focusedChange, streamedChanges, codeView, openHub, isProjectBound, conversationCtx, bindContext, mobile, mobilePane, runtime])
  return <MotionConfig reducedMotion="user"><WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider></MotionConfig>
}

export function useWorkbench() {
  const value = useContext(WorkbenchContext)
  if (!value) throw new Error('useWorkbench must be used inside <WorkbenchProvider>')
  return value
}

export function useOptionalWorkbench() {
  return useContext(WorkbenchContext)
}