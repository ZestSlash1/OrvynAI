import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { useWorkspace } from './useWorkspace'
import { useEditorTabs } from './useEditorTabs'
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
  const [codeView, setCodeView] = useState('hub')
  const [mobilePane, setMobilePane] = useState('chat')
  const [runtime, setRuntime] = useState(currentWorkbenchRuntime)
  const mobile = useMediaQuery(MOBILE_QUERY)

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
    } else {
      setFilesOpen(false)
      setDiffsOpen(false)
      setTerminalOpen(false)
    }
  }, [])

  const openHub = useCallback(() => {
    setCodeView('hub')
    setMode('code')
  }, [setMode])

  const openFile = useCallback((path, position) => {
    editor.open(path, position)
    setCodeView('files')
    setModeState(current => {
      if (current !== 'chat') return current
      storeWorkbenchMode('split')
      return 'split'
    })
    setMobilePane('code')
  }, [editor])

  useEffect(() => {
    const onRuntime = event => setRuntime(event.detail)
    const onConvCtx = event => {
      const rawProject = event.detail?.projectId || null
      const nextProject = rawProject && rawProject !== '__unassigned__' ? rawProject : null
      const next = { machineId: event.detail?.machineId || null, projectId: nextProject }
      setConversationCtx(prev => {
        if (prev.machineId !== next.machineId || prev.projectId !== next.projectId) {
          setStreamedChanges([])
        }
        return next
      })
      if (nextProject) {
        setActiveProject(nextProject)
      } else {
        setFilesOpen(false)
        setDiffsOpen(false)
        setTerminalOpen(false)
      }
    }
    const onCommand = event => {
      const { command, payload } = event.detail || {}
      if (command === 'mode') { setMode(payload); if (payload !== 'code') setMobilePane('chat') }
      if (command === 'open-file') openFile(payload?.path, payload?.position)
      if (command === 'toggle-explorer') setExplorerOpen(value => !value)
      // The file tree lives in the sidebar; App opens the sidebar itself for these.
      if (command === 'show-explorer' || command === 'search' || command === 'upload-folder' || command === 'upload-files') setExplorerOpen(true)
      if (command === 'save' && editor.active) void editor.save(editor.active)
      if (command === 'close-tab' && editor.active) editor.close(editor.active)
    }
    window.addEventListener(WORKBENCH_RUNTIME_EVENT, onRuntime)
    window.addEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
    window.addEventListener(CONVERSATION_CONTEXT_EVENT, onConvCtx)
    return () => {
      window.removeEventListener(WORKBENCH_RUNTIME_EVENT, onRuntime)
      window.removeEventListener(WORKBENCH_COMMAND_EVENT, onCommand)
      window.removeEventListener(CONVERSATION_CONTEXT_EVENT, onConvCtx)
    }
  }, [editor, openFile, setMode])

  // Alt+1/2/3 switch modes; Ctrl/⌘+S saves the active file from anywhere
  // except the chat composer, whose own shortcuts stay untouched.
  useEffect(() => {
    const onKey = event => {
      if (event.isComposing) return
      if (event.altKey && !event.ctrlKey && !event.metaKey && ['1', '2', '3'].includes(event.key)) {
        event.preventDefault()
        setMode(WORKBENCH_MODES[Number(event.key) - 1])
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
  }, [editor, setMode])

  const isProjectBound = Boolean(conversationCtx.projectId && conversationCtx.projectId !== '__unassigned__')

  const value = useMemo(() => ({
    workspace, editor: { ...editor, open: openFile }, mode, setMode, explorerOpen, setExplorerOpen,
    filesOpen, setFilesOpen, diffsOpen, setDiffsOpen, terminalOpen, setTerminalOpen,
    streamedChanges, setStreamedChanges,
    codeView, setCodeView, openHub, isProjectBound,
    activeMachineId: conversationCtx.machineId, activeProjectId: conversationCtx.projectId, bindContext,
    mobile, mobilePane, setMobilePane, runtime,
  }), [workspace, editor, openFile, mode, setMode, explorerOpen, filesOpen, diffsOpen, terminalOpen, streamedChanges, codeView, openHub, isProjectBound, conversationCtx, bindContext, mobile, mobilePane, runtime])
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