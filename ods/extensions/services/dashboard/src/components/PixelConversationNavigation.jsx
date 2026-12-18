import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, Folder, Plus, SquarePen } from 'lucide-react'
import { groupProjectConversations } from '../lib/conversationProjects'
import { EXAMPLE_OPEN_EVENT, EXAMPLE_REFRESH_EVENT, exampleProjectRows, readExampleProjects } from '../lib/exampleProjects'
import { CHAT_KEY, LIBRARY_EVENT, SELECT_EVENT, DELETE_EVENT, readConversations, conversationTitle, groupConversationsByProject } from '../lib/pixelConversations'
import { conversationLabels } from '../lib/pixelConversationLabels'
import { useNewTaskBlocked } from '../lib/portalTaskState'
import { listMachines, listMachineProjects } from '../lib/machinesApi'
import PixelConversationRow, { ConversationTitle } from './PixelConversationRow'
import { exportConversation } from '../lib/pixelConversationExport'
import { useOptionalWorkbench } from './workbench/WorkbenchContext'

const HUB_MACHINE_KEY = 'orvyn.hub.machine.v1'

function readStoredMachine() {
  try {
    return globalThis.localStorage?.getItem(HUB_MACHINE_KEY) || ''
  } catch {
    return ''
  }
}

function storeMachine(machineId) {
  try {
    if (machineId) globalThis.localStorage?.setItem(HUB_MACHINE_KEY, machineId)
  } catch {
    // Ignore storage errors in private browsing.
  }
}

function LimitedList({ items, children, label }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      {children(expanded ? items : items.slice(0, 5))}
      {items.length > 5 && (
        <button
          type="button"
          className="rail-show-more"
          aria-label={`${expanded ? 'Show fewer' : 'Show more'} ${label}`}
          aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? 'Show fewer' : `Show more (${items.length - 5})`}
        </button>
      )}
    </>
  )
}

function OrvynNewChatIcon() {
  return <SquarePen size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
}

export default function PixelConversationNavigation({ collapsed }) {
  const workbench = useOptionalWorkbench()
  const [chats, setChats] = useState(readConversations)
  const [active, setActive] = useState('')
  const [pending, setPending] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [examples, setExamples] = useState([])
  const [machines, setMachines] = useState([])
  const [selectedMachineId, setSelectedMachineId] = useState(readStoredMachine)
  const [machineProjects, setMachineProjects] = useState([])
  // While Portal finishes a task, New task is disabled and says why.
  const newTaskBlocked = useNewTaskBlocked()
  const archiveToggle = useRef(null)

  const dialog = useRef(null)
  const trigger = useRef(null)
  const newTask = useRef(null)
  const deletionAttempt = useRef(null)

  useEffect(() => () => {
    if (deletionAttempt.current) clearTimeout(deletionAttempt.current.timer)
    deletionAttempt.current = null
  }, [])

  useEffect(() => {
    if (pending) dialog.current?.showModal()
    else if (trigger.current) {
      // Restore after React removes the deleted row. Focusing its opener
      // before that commit would leave keyboard users on the document body.
      const target = trigger.current.isConnected ? trigger.current : newTask.current
      trigger.current = null
      target?.focus()
    }
  }, [pending])

  function closeDelete() {
    if (deleting) return
    dialog.current?.close()
    setPending(null)
    setDeleteError('')
  }

  function confirmDelete() {
    if (deletionAttempt.current) return
    setDeleting(true)
    const attempt = { chatId: pending.chatId, timer: null }
    deletionAttempt.current = attempt
    attempt.timer = setTimeout(() => {
      if (deletionAttempt.current !== attempt) return
      deletionAttempt.current = null
      setDeleting(false)
      setDeleteError('Deletion was not confirmed. Your history has not been hidden. Open this conversation and retry deletion.')
    }, 35000)
    window.dispatchEvent(new CustomEvent(DELETE_EVENT, {
      detail: {
        chatId: pending.chatId,
        complete: error => {
          if (deletionAttempt.current !== attempt) return
          clearTimeout(attempt.timer)
          deletionAttempt.current = null
          setDeleting(false)
          if (error) setDeleteError(error)
          else { dialog.current?.close(); setPending(null); setDeleteError('') }
        },
      },
    }))
  }

  useEffect(() => {
    const refresh = () => {
      setChats(readConversations())
      try { setActive(JSON.parse(localStorage.getItem(CHAT_KEY) || 'null')?.chatId || '') } catch { setActive('') }
    }
    refresh()
    window.addEventListener(LIBRARY_EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(LIBRARY_EVENT, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])

  useEffect(() => {
    let controller = null
    const load = () => {
      controller?.abort()
      const current = controller = new AbortController()
      readExampleProjects(current.signal)
        .then(names => { if (!current.signal.aborted) setExamples(names) })
        .catch(() => { /* Portal is not answering yet; a later check decides. */ })
    }
    load()
    window.addEventListener('focus', load)
    window.addEventListener(EXAMPLE_REFRESH_EVENT, load)
    return () => {
      controller?.abort()
      window.removeEventListener('focus', load)
      window.removeEventListener(EXAMPLE_REFRESH_EVENT, load)
    }
  }, [])

  useEffect(() => {
    let activeLoad = true
    if (typeof globalThis.fetch !== 'function') return undefined
    listMachines()
      .then(list => {
        if (!activeLoad || !Array.isArray(list) || list.length === 0) return
        setMachines(list)
        setSelectedMachineId(current => {
          if (current && list.some(m => m.machine_id === current)) return current
          const preferred = workbench?.activeMachineId && list.some(m => m.machine_id === workbench.activeMachineId)
            ? workbench.activeMachineId
            : (list.find(m => m.online !== false) || list[0]).machine_id
          storeMachine(preferred)
          return preferred
        })
      })
      .catch(() => { /* Machine registry optional in standalone/test renders. */ })
    return () => { activeLoad = false }
  }, [workbench?.activeMachineId])

  useEffect(() => {
    let activeLoad = true
    if (!selectedMachineId || typeof globalThis.fetch !== 'function') {
      setMachineProjects([])
      return undefined
    }
    listMachineProjects(selectedMachineId)
      .then(list => {
        if (!activeLoad || !Array.isArray(list)) return
        setMachineProjects(list.map(item => (typeof item === 'string'
          ? { id: item, name: item }
          : { ...item, id: item.id || item.name, name: item.name || item.id })))
      })
      .catch(() => {
        if (activeLoad) setMachineProjects([])
      })
    return () => { activeLoad = false }
  }, [selectedMachineId])

  const startStandaloneChat = () => {
    workbench?.bindContext({ machineId: null, projectId: null })
    workbench?.setMode('chat')
    workbench?.setMobilePane('chat')
    window.dispatchEvent(new CustomEvent('ods:pixel-new-task', { detail: { machineId: null, projectId: null } }))
  }

  const startProjectThread = (projectId) => {
    const resolvedMachine = selectedMachineId || workbench?.activeMachineId || null
    workbench?.bindContext({ machineId: resolvedMachine, projectId })
    workbench?.setMode('chat')
    workbench?.setMobilePane('chat')
    window.dispatchEvent(new CustomEvent('ods:pixel-new-task', { detail: { machineId: resolvedMachine, projectId } }))
  }

  const selectConversation = (chat) => {
    const resolvedProject = chat?.projectId && chat.projectId !== '__unassigned__' ? chat.projectId : null
    const resolvedMachine = resolvedProject ? (chat?.machineId || selectedMachineId || null) : null
    workbench?.bindContext({ machineId: resolvedMachine, projectId: resolvedProject })
    workbench?.setMode('chat')
    workbench?.setMobilePane('chat')
    window.dispatchEvent(new CustomEvent(SELECT_EVENT, { detail: chat.chatId }))
  }

  const labeled = chats.map(chat => ({ chat, labels: conversationLabels(chat.chatId) }))
  const visible = labeled.filter(item => item.labels.archived === showArchived)
  const pinned = visible.filter(item => item.labels.pinned).map(item => item.chat)
  const regular = visible.filter(item => !item.labels.pinned).map(item => item.chat)

  const standaloneRegular = regular.filter(chat => !chat.projectId || chat.projectId === '__unassigned__')
  const { projects, recent } = groupProjectConversations(standaloneRegular)
  const shipped = showArchived ? [] : exampleProjectRows(examples, projects)
  const playground = [...projects.filter(project => project.root === 'Playground'), ...shipped]
  const legacy = projects.filter(project => !project.root)

  const groupedMachineChats = useMemo(
    () => groupConversationsByProject(regular, selectedMachineId || null),
    [regular, selectedMachineId],
  )

  const machineProjectRows = useMemo(() => {
    const map = new Map()
    for (const proj of machineProjects) {
      map.set(proj.id, { ...proj, chats: groupedMachineChats[proj.id] || [] })
    }
    for (const [projId, projChats] of Object.entries(groupedMachineChats)) {
      if (projId === '__unassigned__') continue
      if (!map.has(projId)) map.set(projId, { id: projId, name: projId, chats: projChats })
    }
    return [...map.values()]
  }, [machineProjects, groupedMachineChats])

  // aria-disabled, not disabled: a click or tap still reaches Portal, which
  // shows the reason beside the composer instead of doing nothing.
  if (collapsed) {
    return (
      <button
        ref={newTask}
        className="pixel-nav-item rail-new-task"
        aria-label="New task"
        title={newTaskBlocked || 'New Chat'}
        aria-disabled={newTaskBlocked ? 'true' : undefined}
        onClick={startStandaloneChat}
      >
        <OrvynNewChatIcon />
      </button>
    )
  }

  const selectedMachine = machines.find(m => m.machine_id === selectedMachineId) || machines[0]
  const hasProjectsSection = machineProjectRows.length > 0 || projects.length + shipped.length > 0 || machines.length > 0
  const chevron = <svg className="rail-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m5 6 3 3 3-3" /></svg>

  function rows(items, empty) {
    return (
      <div className="rail-conversations">
        {items.length ? items.map(chat => (
          <PixelConversationRow
            key={chat.chatId}
            chat={chat}
            title={conversationTitle(chat)}
            onSaved={() => archiveToggle.current?.focus()}
            onDelete={event => { trigger.current = event.currentTarget; setDeleteError(''); setPending(chat) }}
            onExport={() => {
              try { exportConversation(chat.chatId); setExportError('') }
              catch { setExportError('This conversation could not be exported. Your saved history is unchanged.') }
            }}
          >
            <button
              className={`conversation-link ${chat.chatId === active ? 'active' : ''}`}
              title={conversationTitle(chat)}
              aria-current={chat.chatId === active ? 'page' : undefined}
              onClick={() => selectConversation(chat)}
            >
              <ConversationTitle title={conversationTitle(chat)} />
              {chat.inFlight && <span className="rail-task-running" role="status" aria-label="Working" />}
              {!chat.inFlight && chat.status === 'unread' && <span className="orvyn-status-dot-unread" aria-label="Unread reply" />}
            </button>
          </PixelConversationRow>
        )) : <span className="rail-empty">{empty}</span>}
      </div>
    )
  }

  function projectRows(items) {
    return items.map(project => project.example ? (
      <details className="rail-project" key={project.path}>
        <summary
          role="button"
          title={project.path}
          onClick={event => { event.preventDefault(); window.dispatchEvent(new CustomEvent(EXAMPLE_OPEN_EVENT, { detail: { name: project.name } })) }}
        >
          <Folder size={15} /><span>{project.name}</span>{chevron}
        </summary>
      </details>
    ) : (
      <details className="rail-project" key={project.path} open={project.chats.some(chat => chat.chatId === active) || undefined}>
        <summary title={project.path}><Folder size={15} /><span>{project.name}</span>{chevron}</summary>
        <LimitedList items={project.chats} label={`conversations in ${project.path}`}>{list => rows(list, '')}</LimitedList>
      </details>
    ))
  }

  return (
    <div className="pixel-conversation-navigation">
      {exportError && <p role="alert">{exportError}</p>}
      <dialog ref={dialog} className="chat-delete-dialog" aria-labelledby="delete-chat-title" onCancel={event => { event.preventDefault(); closeDelete() }}>
        <h3 id="delete-chat-title">Delete this chat?</h3>
        <p>{pending && conversationTitle(pending)}</p>
        <p>This removes this browser&apos;s conversation and its private Portal image copies, including registered native transcripts. Workspace files, published previews and external backups are kept. This cannot be undone.</p>
        {deleteError && <p role="alert">{deleteError}</p>}
        <footer>
          <button autoFocus disabled={deleting} onClick={closeDelete}>Cancel</button>
          <button disabled={deleting} onClick={confirmDelete}>{deleting ? 'Deleting…' : 'Delete chat'}</button>
        </footer>
      </dialog>
      <button
        ref={newTask}
        className="pixel-nav-item rail-new-task"
        aria-label="New task"
        title={newTaskBlocked || 'New Chat'}
        aria-disabled={newTaskBlocked ? 'true' : undefined}
        aria-describedby={newTaskBlocked ? 'pixel-new-task-reason' : undefined}
        onClick={startStandaloneChat}
      >
        <OrvynNewChatIcon />
        <span>New Chat</span>
      </button>
      {/* Described, not announced: the header already announces that Portal is working. */}
      {newTaskBlocked && <p id="pixel-new-task-reason" className="rail-new-task-reason">{newTaskBlocked}</p>}
      <div className="pixel-original-sections">
        {pinned.length > 0 && <details className="rail-section" open><summary>Pinned{chevron}</summary>{rows(pinned, '')}</details>}
        <details className="rail-section" open>
          <summary>{showArchived ? 'Archived conversations' : 'Recent'}{chevron}</summary>
          {rows(recent, showArchived ? 'No archived conversations' : 'No conversations yet')}
        </details>
        {hasProjectsSection && (
          <details className="rail-section orvyn-sidebar-projects" open>
            <summary>Projects{chevron}</summary>
            {machines.length > 0 && (
              <div className="orvyn-sidebar-machine">
                <span
                  className="orvyn-machine-dot"
                  style={{ backgroundColor: selectedMachine?.online === false ? '#f59e0b' : '#22c55e' }}
                  aria-hidden="true"
                />
                <select
                  aria-label="Sidebar machine"
                  value={selectedMachineId}
                  onChange={event => {
                    setSelectedMachineId(event.target.value)
                    storeMachine(event.target.value)
                  }}
                >
                  {machines.map(machine => (
                    <option key={machine.machine_id} value={machine.machine_id}>
                      {machine.label || machine.machine_id}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {machineProjectRows.map(proj => {
              const hasRunning = proj.chats.some(c => c.inFlight)
              const hasUnread = proj.chats.some(c => !c.inFlight && c.status === 'unread')
              const isOpen = proj.chats.some(c => c.chatId === active) || workbench?.activeProjectId === proj.id
              return (
                <details className="rail-project" key={proj.id} open={isOpen || undefined}>
                  <summary title={proj.name}>
                    <Folder size={15} />
                    <span className="truncate">{proj.name}</span>
                    {hasRunning && <span className="rail-task-running" role="status" aria-label="Working" />}
                    {!hasRunning && hasUnread && <span className="orvyn-status-dot-unread" aria-label="Unread activity" />}
                    <button
                      type="button"
                      className="orvyn-project-add-btn"
                      aria-label={`New thread in ${proj.name}`}
                      title={`New thread in ${proj.name}`}
                      onClick={event => {
                        event.preventDefault()
                        event.stopPropagation()
                        startProjectThread(proj.id)
                      }}
                    >
                      <Plus size={12} />
                    </button>
                    {chevron}
                  </summary>
                  <LimitedList items={proj.chats} label={`threads in ${proj.name}`}>
                    {list => rows(list, 'No threads yet')}
                  </LimitedList>
                </details>
              )
            })}
            {playground.length > 0 && (
              <details className="rail-project rail-playground" open>
                <summary><Folder size={15} /><span>Playground</span>{chevron}</summary>
                <LimitedList items={playground} label="Playground projects">{projectRows}</LimitedList>
              </details>
            )}
            {legacy.length > 0 && <LimitedList items={legacy} label="projects">{projectRows}</LimitedList>}
          </details>
        )}
      </div>
      <button
        ref={archiveToggle}
        className="pixel-nav-item rail-archive-toggle"
        type="button"
        aria-pressed={showArchived}
        onClick={() => setShowArchived(value => !value)}
      >
        <Archive size={16} />
        <span>{showArchived ? 'Show active conversations' : `Archived (${labeled.filter(item => item.labels.archived).length})`}</span>
      </button>
    </div>
  )
}