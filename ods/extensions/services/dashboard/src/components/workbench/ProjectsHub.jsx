import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, Folder, ImagePlus, Loader2, MessageSquare, Plus, RefreshCw, Search, Server, X } from 'lucide-react'
import PanelSelect from '../PanelSelect'
import PixelMascot from '../PixelMascot'
import RimLight from '../RimLight'
import CaretLight from '../motion/CaretLight'
import { useComposerGlow } from '../../hooks/useComposerGlow'
import {
  createMachineProject, isMachineOfflineError, listMachineProjects, listMachines,
} from '../../lib/machinesApi'
import {
  conversationTitle, formatRelativeAge, groupConversationsByProject, LIBRARY_EVENT,
  readConversations, SELECT_EVENT,
} from '../../lib/pixelConversations'
import { shouldSendMessage, usePixelSendKey } from '../../lib/usePixelSendKey'
import { useWorkbench } from './WorkbenchContext'
import './projects-hub.css'

const HUB_MACHINE_KEY = 'orvyn.hub-machine.v1'
const FALLBACK_MACHINES = [
  { machine_id: 'uploads', label: 'Orvyn Uploads', online: true },
]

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

function ChatRow({ chat, onOpen }) {
  const age = formatRelativeAge(chat.updatedAt)
  return <li><button type="button" className="hub-chat" onClick={() => onOpen(chat)}>
    <span className="hub-mark">
      {chat.status === 'running' ? <span role="img" aria-label="Running"><PixelMascot size="row" state="working" /></span>
        : chat.status === 'unread' ? <i role="img" aria-label="Unread" data-status="unread" /> : <MessageSquare size={13} aria-hidden="true" />}
    </span>
    <span>{conversationTitle(chat)}</span>
    {age && <time className="tabular-nums">{age}</time>}
  </button></li>
}

function ProjectGroup({ group, folded, onFold, onOpen, onNew }) {
  const count = group.conversations.length
  return <section className="hub-project" data-project-group={group.id}>
    <header>
      <button type="button" aria-expanded={!folded} disabled={!count} onClick={onFold}>
        <Folder size={15} aria-hidden="true" /><strong>{group.name}</strong>
        {count > 0 && <><small className="tabular-nums">{count}</small><ChevronRight size={14} className="hub-arrow" aria-hidden="true" /></>}
      </button>
      <button type="button" className="hub-new" aria-label={`New conversation in ${group.name}`} title={`New conversation in ${group.name}`} onClick={onNew}><Plus size={14} aria-hidden="true" /><span>New chat</span></button>
    </header>
    {!folded && count > 0 && <ul>{group.conversations.map(chat => <ChatRow key={chat.chatId} chat={chat} onOpen={onOpen} />)}</ul>}
  </section>
}

// Asks for a new chat in a project. The chat itself opens with what you wrote here.
function HubBox({ projects, project, onProject, onStart }) {
  const [prompt, setPrompt] = useState('')
  const image = useRef(null)
  const sendKey = usePixelSendKey()
  const glow = useComposerGlow()
  const start = (text, file) => { setPrompt(''); onStart(text, file) }
  const submit = event => { event.preventDefault(); if (prompt.trim()) start(prompt.trim()) }
  return <form ref={glow} className="orvyn-composer-card portal-glass-composer task-box hub-box" onSubmit={submit}>
    <RimLight />
    <CaretLight />
    <textarea rows={1} value={prompt} placeholder="Ask about a project, or begin something new…" aria-label="Ask about a project, or begin something new" onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (shouldSendMessage(event, sendKey.mode)) submit(event) }} />
    <input ref={image} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Choose image" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) start(prompt.trim(), file)
    }} />
    <div className="task-box-row">
      <button type="button" className="orvyn-icon-btn" aria-label="Attach image" title="Attach image" onClick={() => image.current?.click()}><ImagePlus size={16} aria-hidden="true" /></button>
      <PanelSelect label="Target project" icon={Folder} className="task-pick is-project" value={project} onChange={onProject} options={projects.length ? projects.map(item => ({ value: item.id, label: item.name })) : [{ value: '', label: 'General' }]} />
      <span className="task-box-end"><button type="submit" className="task-send" aria-label="Send prompt" title="Send" disabled={!prompt.trim()}><ArrowUp size={17} aria-hidden="true" /></button></span>
    </div>
  </form>
}

function NewProjectDialog({ machine, busy, error, onCreate, onClose }) {
  const dialog = useRef(null)
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  useEffect(() => {
    const box = dialog.current
    box.showModal()
    return () => box.close()
  }, [])
  return <dialog ref={dialog} aria-label="New project" className="hub-dialog" onCancel={event => { event.preventDefault(); onClose() }}>
    <form className="task-new-project" onSubmit={event => { event.preventDefault(); onCreate(name.trim(), address.trim()) }}>
      <h2>New project on {machine}</h2>
      <label htmlFor="hub-project-name">Project name</label>
      <input id="hub-project-name" type="text" autoFocus required value={name} onChange={event => setName(event.target.value)} placeholder="my-app" />
      <label htmlFor="hub-project-address">Git URL (optional)</label>
      <input id="hub-project-address" type="url" value={address} onChange={event => setAddress(event.target.value)} placeholder="https://github.com/org/repo.git" />
      {error && <p role="alert" className="task-problem">{error}</p>}
      <div>
        <button type="button" className="orvyn-btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" className="orvyn-btn-lime" disabled={!name.trim() || busy}>{busy && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}Create</button>
      </div>
    </form>
  </dialog>
}

/** Your chats, below the projects that they are about. */
export default function ProjectsHub() {
  const { setMode, setMobilePane, bindContext, mobile } = useWorkbench()
  const [machines, setMachines] = useState(FALLBACK_MACHINES)
  const [selectedMachineId, setSelectedMachineId] = useState(readStoredMachine)
  const [projects, setProjects] = useState([])
  const [conversations, setConversations] = useState(() => readConversations())
  const [loadingMachines, setLoadingMachines] = useState(true)
  const [loadingProjects, setLoadingProjects] = useState(false)
  const [machineOffline, setMachineOffline] = useState(false)
  const [projectsError, setProjectsError] = useState('')
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [creatingProject, setCreatingProject] = useState(false)
  const [createError, setCreateError] = useState('')
  const [targetProject, setTargetProject] = useState('')

  const selectedMachine = useMemo(
    () => machines.find(m => m.machine_id === selectedMachineId) || machines[0] || FALLBACK_MACHINES[0],
    [machines, selectedMachineId],
  )
  const activeMachineId = selectedMachine.machine_id
  const activeMachineLabel = selectedMachine.label || activeMachineId
  const isOffline = selectedMachine.online === false || machineOffline

  const refreshConversations = useCallback(() => {
    setConversations(readConversations())
  }, [])

  useEffect(() => {
    window.addEventListener(LIBRARY_EVENT, refreshConversations)
    return () => window.removeEventListener(LIBRARY_EVENT, refreshConversations)
  }, [refreshConversations])

  const loadMachines = useCallback(async () => {
    setLoadingMachines(true)
    try {
      const list = await listMachines()
      if (Array.isArray(list) && list.length > 0) {
        setMachines(list)
        setSelectedMachineId(current => {
          if (current && list.some(m => m.machine_id === current)) return current
          const firstOnline = list.find(m => m.online !== false) || list[0]
          storeMachine(firstOnline.machine_id)
          return firstOnline.machine_id
        })
      }
    } catch {
      // Keep fallback or existing machine list on transient fetch errors.
    } finally {
      setLoadingMachines(false)
    }
  }, [])

  const loadProjects = useCallback(async (machineId) => {
    if (!machineId) return
    setLoadingProjects(true)
    setProjectsError('')
    setMachineOffline(false)
    try {
      const list = await listMachineProjects(machineId)
      const normalized = list.map(item => (typeof item === 'string'
        ? { id: item, name: item }
        : { ...item, id: item.id || item.name, name: item.name || item.id }))
      setProjects(normalized)
      setTargetProject(current => (current && normalized.some(p => p.id === current) ? current : normalized[0]?.id || ''))
    } catch (error) {
      if (isMachineOfflineError(error)) {
        setMachineOffline(true)
      } else {
        setProjectsError(error.message || 'Could not load projects')
      }
      setProjects([])
    } finally {
      setLoadingProjects(false)
    }
  }, [])

  useEffect(() => {
    void loadMachines()
  }, [loadMachines])

  useEffect(() => {
    if (activeMachineId) void loadProjects(activeMachineId)
  }, [activeMachineId, loadProjects])

  const handleSelectMachine = (nextId) => {
    setSelectedMachineId(nextId)
    storeMachine(nextId)
    setTargetProject('')
  }

  const handleRefresh = () => {
    refreshConversations()
    void loadMachines()
    if (activeMachineId) void loadProjects(activeMachineId)
  }

  const groupedConversations = useMemo(
    () => groupConversationsByProject(conversations, activeMachineId),
    [conversations, activeMachineId],
  )

  const projectGroups = useMemo(() => {
    const map = new Map()
    for (const proj of projects) {
      map.set(proj.id, { id: proj.id, name: proj.name, conversations: groupedConversations[proj.id] || [] })
    }
    for (const [projKey, items] of Object.entries(groupedConversations)) {
      if (!map.has(projKey)) {
        map.set(projKey, {
          id: projKey,
          name: projKey === '__unassigned__' ? 'General' : projKey,
          conversations: items,
        })
      }
    }
    const q = searchQuery.trim().toLowerCase()
    const all = [...map.values()]
    if (!q) return all
    return all
      .map(group => {
        const nameMatches = group.name.toLowerCase().includes(q)
        const matchingChats = group.conversations.filter(chat => conversationTitle(chat).toLowerCase().includes(q))
        if (nameMatches) return group
        if (matchingChats.length > 0) return { ...group, conversations: matchingChats }
        return null
      })
      .filter(Boolean)
  }, [projects, groupedConversations, searchQuery])

  const toggleCollapse = (projId) => {
    setCollapsed(current => {
      const next = new Set(current)
      if (next.has(projId)) next.delete(projId)
      else next.add(projId)
      return next
    })
  }

  const openConversation = (chat) => {
    const projectId = chat.projectId || null
    bindContext({ machineId: chat.machineId || activeMachineId, projectId })
    window.dispatchEvent(new CustomEvent(SELECT_EVENT, { detail: chat.chatId }))
    setMode('chat')
    setMobilePane('chat')
  }

  const startProjectConversation = (projectId, initialPrompt = '', initialImageFile = null) => {
    const resolvedProject = projectId === '__unassigned__' ? null : projectId || null
    bindContext({ machineId: activeMachineId, projectId: resolvedProject })
    window.dispatchEvent(new CustomEvent('ods:pixel-new-task', {
      detail: {
        machineId: activeMachineId,
        projectId: resolvedProject,
        ...(initialPrompt ? { initialPrompt } : {}),
        ...(initialImageFile ? { initialImageFile } : {}),
      },
    }))
    setMode('chat')
    setMobilePane('chat')
  }

  const handleCreateProject = async (name, address) => {
    if (!name || creatingProject) return
    setCreatingProject(true)
    setCreateError('')
    try {
      const created = await createMachineProject(activeMachineId, {
        name,
        git_url: address || null,
      })
      const createdId = created?.id || created?.name || name
      setModalOpen(false)
      await loadProjects(activeMachineId)
      setTargetProject(createdId)
    } catch (error) {
      setCreateError(error.message || 'Could not create project')
    } finally {
      setCreatingProject(false)
    }
  }

  const loading = loadingMachines || loadingProjects
  return <div className="hub">
    <header className="hub-head">
      <label className="hub-search"><Search size={14} aria-hidden="true" />
        <input type="search" aria-label="Filter projects" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Find a project or a chat" />
        {searchQuery && <button type="button" aria-label="Clear filter" onClick={() => setSearchQuery('')}><X size={13} aria-hidden="true" /></button>}
      </label>
      <PanelSelect label="Select machine" icon={Server} className="task-pick hub-machine" value={activeMachineId} onChange={handleSelectMachine} options={machines.map(machine => ({ value: machine.machine_id, label: machine.label || machine.machine_id, note: machine.online === false ? 'Offline' : undefined }))} />
      {isOffline && <span role="status" className="hub-offline">{activeMachineLabel} offline</span>}
      <span className="hub-tools">
        <button type="button" className="orvyn-icon-btn" aria-label="Refresh projects" title="Refresh" onClick={handleRefresh}><RefreshCw size={14} className={loading ? 'orvyn-spin-slow' : ''} aria-hidden="true" /></button>
        {!mobile && <button type="button" className="orvyn-icon-btn" aria-label="Back to the chat" title="Back to the chat (Alt+2)" onClick={() => setMode('chat')}><MessageSquare size={15} aria-hidden="true" /></button>}
        <button type="button" className="orvyn-btn-ghost" aria-label="New project" title="New project" onClick={() => { setCreateError(''); setModalOpen(true) }}><Plus size={13} aria-hidden="true" />New project</button>
      </span>
    </header>

    <div className="hub-list">
      {projectsError && <p role="alert" className="task-problem">{projectsError}</p>}
      {projectGroups.length === 0 && !loadingProjects && <div className="hub-empty">
        <PixelMascot size="screen" state={isOffline ? 'sleeping' : 'idle'} />
        <strong>{isOffline ? `${activeMachineLabel} is offline` : searchQuery ? 'Nothing found' : 'No projects yet'}</strong>
        <p>{isOffline ? 'Chats about its projects show up here once you had some.' : searchQuery ? 'Try another word.' : 'Make a project, or ask something below.'}</p>
      </div>}
      {projectGroups.map(group => <ProjectGroup key={group.id} group={group} folded={collapsed.has(group.id)} onFold={() => toggleCollapse(group.id)} onOpen={openConversation} onNew={() => startProjectConversation(group.id)} />)}
    </div>

    <div className="hub-dock"><HubBox projects={projects} project={targetProject} onProject={setTargetProject} onStart={(text, file) => startProjectConversation(targetProject || projects[0]?.id || null, text, file)} /></div>
    {modalOpen && <NewProjectDialog machine={activeMachineLabel} busy={creatingProject} error={createError} onCreate={handleCreateProject} onClose={() => setModalOpen(false)} />}
  </div>
}
