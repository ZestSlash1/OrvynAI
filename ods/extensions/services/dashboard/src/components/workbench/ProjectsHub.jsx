import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown, ChevronRight, Folder, FolderPlus, Loader2, MessageSquare, Plus, RefreshCw, Search, Send, Server, X,
} from 'lucide-react'
import {
  createMachineProject, isMachineOfflineError, listMachineProjects, listMachines,
} from '../../lib/machinesApi'
import {
  conversationTitle, formatRelativeAge, groupConversationsByProject, LIBRARY_EVENT,
  readConversations, SELECT_EVENT,
} from '../../lib/pixelConversations'
import { useWorkbench } from './WorkbenchContext'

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
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [newProjectGitUrl, setNewProjectGitUrl] = useState('')
  const [creatingProject, setCreatingProject] = useState(false)
  const [createError, setCreateError] = useState('')
  const [targetProject, setTargetProject] = useState('')
  const [prompt, setPrompt] = useState('')
  const imageInputRef = useRef(null)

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

  const handleCreateProject = async (event) => {
    event.preventDefault()
    const trimmed = newProjectName.trim()
    if (!trimmed || creatingProject) return
    setCreatingProject(true)
    setCreateError('')
    try {
      const created = await createMachineProject(activeMachineId, {
        name: trimmed,
        git_url: newProjectGitUrl.trim() || null,
      })
      const createdId = created?.id || created?.name || trimmed
      setModalOpen(false)
      setNewProjectName('')
      setNewProjectGitUrl('')
      await loadProjects(activeMachineId)
      setTargetProject(createdId)
    } catch (error) {
      setCreateError(error.message || 'Could not create project')
    } finally {
      setCreatingProject(false)
    }
  }

  const handleComposerSubmit = (event) => {
    event.preventDefault()
    const trimmed = prompt.trim()
    if (!trimmed) return
    const resolvedProject = targetProject || projects[0]?.id || null
    setPrompt('')
    startProjectConversation(resolvedProject, trimmed)
  }

  return (
    <div className="orvyn-hub flex h-full min-h-0 flex-col bg-[var(--orvyn-bg-surface,#181b22)] text-[var(--orvyn-text-primary,#f4f4f5)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-3 py-2.5 md:px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Server size={14} className="text-[var(--orvyn-text-muted,#8e929b)] shrink-0" aria-hidden="true" />
          <div className="relative flex items-center gap-2">
            <span
              className="inline-block h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: isOffline ? '#f59e0b' : '#22c55e' }}
              aria-hidden="true"
            />
            <select
              aria-label="Select machine"
              value={activeMachineId}
              onChange={event => handleSelectMachine(event.target.value)}
              className="rounded-lg border border-[var(--orvyn-border,rgba(255,255,255,0.1))] bg-[var(--orvyn-bg-elevated,#181a20)] px-2.5 py-1 text-xs font-medium text-[var(--orvyn-text-primary,#f4f4f5)] outline-none focus:border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))]"
            >
              {machines.map(machine => (
                <option key={machine.machine_id} value={machine.machine_id}>
                  {machine.label || machine.machine_id}
                </option>
              ))}
            </select>
            {isOffline && (
              <span
                role="status"
                className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-400"
              >
                {activeMachineLabel} offline
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Filter projects and conversations"
            title="Search projects & chats"
            onClick={() => setSearchOpen(value => !value)}
            className={`rounded-lg p-1.5 text-xs transition hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.06))] ${searchOpen ? 'text-[var(--orvyn-text-primary,#F5F6F8)]' : 'text-[var(--orvyn-text-secondary,#b4b8c2)]'}`}
          >
            <Search size={14} />
          </button>
          <button
            type="button"
            aria-label="Refresh projects"
            title="Refresh"
            onClick={handleRefresh}
            className="rounded-lg p-1.5 text-[var(--orvyn-text-secondary,#b4b8c2)] transition hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.06))]"
          >
            <RefreshCw size={14} className={loadingMachines || loadingProjects ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            aria-label="New project"
            title="New project"
            onClick={() => { setCreateError(''); setModalOpen(true) }}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--orvyn-border,rgba(255,255,255,0.1))] bg-[var(--orvyn-bg-elevated,#181a20)] px-2.5 py-1 text-xs font-medium text-[var(--orvyn-text-primary,#f4f4f5)] transition hover:border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))]"
          >
            <Plus size={13} />
            <span>New Project</span>
          </button>
          {!mobile && <button
            type="button"
            title="Back to the chat (Alt+2)"
            onClick={() => setMode('chat')}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--orvyn-text-secondary,#b4b8c2)] transition hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.06))] hover:text-[var(--orvyn-text-primary,#f4f4f5)]"
          >
            <MessageSquare size={13} />
            <span>Back to chat</span>
          </button>}
        </div>
      </header>

      {searchOpen && (
        <div className="border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-4 py-2">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--orvyn-border,rgba(255,255,255,0.1))] bg-[var(--orvyn-bg-void,#0c0d10)] px-2.5 py-1.5">
            <Search size={13} className="text-[var(--orvyn-text-muted,#8e929b)]" aria-hidden="true" />
            <input
              type="text"
              aria-label="Filter projects"
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              placeholder="Filter projects or conversations…"
              className="w-full bg-transparent text-xs text-[var(--orvyn-text-primary,#f4f4f5)] outline-none placeholder:text-[var(--orvyn-text-muted,#8e929b)]"
            />
            {searchQuery && (
              <button type="button" aria-label="Clear filter" onClick={() => setSearchQuery('')}>
                <X size={12} className="text-[var(--orvyn-text-muted,#8e929b)]" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
        {projectsError && (
          <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {projectsError}
          </p>
        )}

        {projectGroups.length === 0 && !loadingProjects && (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <Folder size={28} className="mb-2 text-[var(--orvyn-text-muted,#8e929b)]" aria-hidden="true" />
            <p className="text-sm font-medium text-[var(--orvyn-text-secondary,#b4b8c2)]">
              {isOffline ? `${activeMachineLabel} is offline` : 'No projects yet'}
            </p>
            <p className="mt-1 text-xs text-[var(--orvyn-text-muted,#8e929b)]">
              {isOffline
                ? 'Cached conversations for this machine will appear here.'
                : 'Create a project or start a prompt below.'}
            </p>
          </div>
        )}

        {projectGroups.map(group => {
          const isCollapsed = collapsed.has(group.id)
          return (
            <section
              key={group.id}
              data-project-group={group.id}
              className="rounded-xl border border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)]/70"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleCollapse(group.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-semibold text-[var(--orvyn-text-primary,#f4f4f5)] hover:text-white"
                >
                  {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  <Folder size={14} className="shrink-0 text-[var(--orvyn-text-primary,#F5F6F8)]" aria-hidden="true" />
                  <span className="truncate">{group.name}</span>
                  <span className="ml-1 text-[11px] font-normal text-[var(--orvyn-text-muted,#8e929b)] tabular-nums">
                    {group.conversations.length}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`New conversation in ${group.name}`}
                  title={`New conversation in ${group.name}`}
                  onClick={() => startProjectConversation(group.id)}
                  className="rounded-md p-1 text-[var(--orvyn-text-secondary,#b4b8c2)] transition hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.08))] hover:text-[var(--orvyn-text-primary,#F5F6F8)]"
                >
                  <Plus size={14} />
                </button>
              </div>

              {!isCollapsed && group.conversations.length > 0 && (
                <ul className="divide-y divide-[var(--orvyn-border,rgba(255,255,255,0.05))] border-t border-[var(--orvyn-border,rgba(255,255,255,0.06))]">
                  {group.conversations.map(chat => {
                    const age = formatRelativeAge(chat.updatedAt)
                    return (
                      <li key={chat.chatId}>
                        <button
                          type="button"
                          onClick={() => openConversation(chat)}
                          className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.05))]"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {chat.status === 'running' && (
                              <Loader2
                                size={12}
                                className="shrink-0 animate-spin text-[var(--orvyn-text-primary,#F5F6F8)]"
                                aria-label="Running"
                              />
                            )}
                            {chat.status === 'unread' && (
                              <span
                                className="inline-block h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: '#f59e0b' }}
                                aria-label="Unread"
                                data-status="unread"
                              />
                            )}
                            <span className="truncate text-[var(--orvyn-text-primary,#e4e4e7)]">
                              {conversationTitle(chat)}
                            </span>
                          </span>
                          {age && (
                            <span className="shrink-0 text-[11px] text-[var(--orvyn-text-muted,#8e929b)] tabular-nums">
                              {age}
                            </span>
                          )}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )
        })}
      </div>

      <form
        onSubmit={handleComposerSubmit}
        className="border-t border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#121318)] px-3 py-2.5 md:p-3"
      >
        <div className="mb-2 flex items-center gap-2">
          <span className="text-[11px] text-[var(--orvyn-text-muted,#8e929b)]">Project:</span>
          <select
            aria-label="Target project"
            value={targetProject}
            onChange={event => setTargetProject(event.target.value)}
            className="rounded-full border border-[var(--orvyn-border,rgba(255,255,255,0.1))] bg-[var(--orvyn-bg-elevated,#181a20)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--orvyn-text-primary,#f4f4f5)] outline-none focus:border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))]"
          >
            {projects.length === 0 && <option value="">General</option>}
            {projects.map(proj => (
              <option key={proj.id} value={proj.id}>{proj.name}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-[var(--orvyn-border-strong,rgba(255,255,255,0.14))] bg-[var(--orvyn-bg-void,#0c0d10)] px-3 py-2 focus-within:border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))]">
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            aria-label="Choose image"
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              const resolvedProject = targetProject || projects[0]?.id || null
              const trimmed = prompt.trim()
              setPrompt('')
              startProjectConversation(resolvedProject, trimmed, file)
            }}
          />
          <button
            type="button"
            aria-label="Attach image"
            title="Attach image"
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--orvyn-border,rgba(255,255,255,0.12))] text-[var(--orvyn-text-secondary,#b4b8c2)] transition hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.08))] hover:text-[var(--orvyn-text-primary,#f4f4f5)]"
          >
            <Plus size={14} />
          </button>
          <input
            type="text"
            value={prompt}
            onChange={event => setPrompt(event.target.value)}
            placeholder="Ask anything, @ to mention, / for actions"
            aria-label="Ask anything, @ to mention, / for actions"
            className="w-full bg-transparent text-xs text-[var(--orvyn-text-primary,#f4f4f5)] outline-none placeholder:text-[var(--orvyn-text-muted,#8e929b)]"
          />
          <button
            type="submit"
            aria-label="Send prompt"
            disabled={!prompt.trim()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--orvyn-action-primary-bg,#F5F6F8)] text-[var(--orvyn-action-primary-fg,#07080A)] transition disabled:opacity-40"
          >
            <Send size={13} />
          </button>
        </div>
      </form>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="New project"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <form
            onSubmit={handleCreateProject}
            className="w-full max-w-sm rounded-2xl border border-[var(--orvyn-border-strong,rgba(255,255,255,0.14))] bg-[var(--orvyn-bg-sidebar,#121318)] p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--orvyn-text-primary,#f4f4f5)]">
                <FolderPlus size={15} className="text-[var(--orvyn-text-primary,#F5F6F8)]" />
                <span>New Project on {activeMachineLabel}</span>
              </h2>
              <button type="button" aria-label="Close modal" onClick={() => setModalOpen(false)}>
                <X size={15} className="text-[var(--orvyn-text-muted,#8e929b)]" />
              </button>
            </div>
            <label className="block text-xs text-[var(--orvyn-text-secondary,#b4b8c2)]">
              Project name
              <input
                type="text"
                required
                value={newProjectName}
                onChange={event => setNewProjectName(event.target.value)}
                placeholder="my-app"
                className="mt-1 w-full rounded-lg border border-[var(--orvyn-border,rgba(255,255,255,0.12))] bg-[var(--orvyn-bg-void,#0c0d10)] px-3 py-1.5 text-xs text-[var(--orvyn-text-primary,#f4f4f5)] outline-none focus:border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))]"
              />
            </label>
            <label className="mt-3 block text-xs text-[var(--orvyn-text-secondary,#b4b8c2)]">
              Git URL (optional)
              <input
                type="url"
                value={newProjectGitUrl}
                onChange={event => setNewProjectGitUrl(event.target.value)}
                placeholder="https://github.com/org/repo.git"
                className="mt-1 w-full rounded-lg border border-[var(--orvyn-border,rgba(255,255,255,0.12))] bg-[var(--orvyn-bg-void,#0c0d10)] px-3 py-1.5 text-xs text-[var(--orvyn-text-primary,#f4f4f5)] outline-none focus:border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))]"
              />
            </label>
            {createError && <p role="alert" className="mt-2 text-xs text-red-400">{createError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs text-[var(--orvyn-text-secondary,#b4b8c2)] hover:bg-[var(--orvyn-bg-hover,rgba(255,255,255,0.06))]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newProjectName.trim() || creatingProject}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--orvyn-action-primary-bg,#F5F6F8)] px-3 py-1.5 text-xs font-semibold text-[var(--orvyn-action-primary-fg,#07080A)] disabled:opacity-40"
              >
                {creatingProject && <Loader2 size={12} className="animate-spin" />}
                <span>Create</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}