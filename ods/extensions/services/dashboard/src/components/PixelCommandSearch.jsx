import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import RimLight from './RimLight'
import { Search, X, MessageSquare, Plus, Settings, ListChecks, Globe2, Columns2, Code2, FileCode2, FolderUp, TextSearch } from 'lucide-react'
import { readConversations, conversationTitle, SELECT_EVENT, LIBRARY_EVENT } from '../lib/pixelConversations'
import { conversationExcerpt } from '../lib/pixelConversationSearch'
import { useNewTaskBlocked } from '../lib/portalTaskState'
import { currentProjectFiles, runWorkbenchCommand, WORKBENCH_FILES_EVENT } from '../lib/orvynWorkbench'

const MAX_FILE_RESULTS = 12

export const OPEN_PIXEL_SEARCH = 'ods:pixel-search'
export default function PixelCommandSearch({ onInsert, onNewTask }) {
  const navigate = useNavigate()
  const dialog = useRef(null)
  const field = useRef(null)
  const trigger = useRef(null)
  const [query, setQuery] = useState('')
  const [chats, setChats] = useState([])
  const [index, setIndex] = useState(0)
  const [projectFiles, setProjectFiles] = useState(currentProjectFiles)
  useEffect(() => {
    const update = event => setProjectFiles(event.detail)
    window.addEventListener(WORKBENCH_FILES_EVENT, update)
    return () => window.removeEventListener(WORKBENCH_FILES_EVENT, update)
  }, [])
  // Choosing it while Portal works shows the same reason beside the composer.
  const newTaskBlocked = useNewTaskBlocked()
  useEffect(() => {
    const open = () => {
      if (dialog.current.open) return
      trigger.current = document.activeElement
      setQuery(''); setIndex(0); setChats(readConversations())
      if (!dialog.current.open) dialog.current.showModal()
      field.current?.focus()
    }
    const key = event => {
      if (event.isComposing) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); open() }
    }
    const refresh = () => {
      if (!dialog.current?.open) return
      setChats(readConversations()); setIndex(0)
    }
    window.addEventListener(OPEN_PIXEL_SEARCH, open)
    window.addEventListener('keydown', key)
    window.addEventListener(LIBRARY_EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(OPEN_PIXEL_SEARCH, open); window.removeEventListener('keydown', key)
      window.removeEventListener(LIBRARY_EVENT, refresh); window.removeEventListener('storage', refresh)
    }
  }, [])
  const entries = [
    { title: 'New task', detail: newTaskBlocked || 'Start a fresh conversation', icon: Plus, run: onNewTask },
    { title: 'Portal settings', detail: 'Connections, access and sharing', icon: Settings, run: () => navigate('/pixel/settings') },
    { title: 'Plan deep work', detail: 'Draft milestones and completion checks', icon: ListChecks, run: () => onInsert('Build a durable plan for this goal, then show the milestones and exact completion criteria before work begins.') },
    { title: 'Research with evidence', detail: 'Draft a research request with citations', icon: Globe2, run: () => onInsert('Research this question using current sources, inline citations, and explicit evidence-versus-inference labels.') },
    ...chats.map(chat => ({ title: conversationTitle(chat), detail: `${chat.messages.filter(item => item.role === 'user').length} turns · Saved locally`, excerpt:conversationExcerpt(chat, query), icon: MessageSquare, run: () => window.dispatchEvent(new CustomEvent(SELECT_EVENT, { detail: chat.chatId })) })),
    // Workbench commands and the active project's files appear once you type, keeping the default list short.
    ...(query.trim() ? [
    { title: 'Split view', detail: 'Code and chat side by side · Alt+1', icon: Columns2, run: () => runWorkbenchCommand('mode', 'split') },
    { title: 'Focus chat', detail: 'Full-width conversation · Alt+2', icon: MessageSquare, run: () => runWorkbenchCommand('mode', 'chat') },
    { title: 'Focus code', detail: 'Full-width editor · Alt+3', icon: Code2, run: () => runWorkbenchCommand('mode', 'code') },
    { title: 'Find in project', detail: 'Search file names and contents', icon: TextSearch, run: () => runWorkbenchCommand('search') },
    { title: 'Add project folder', detail: 'Upload a folder to your Orvyn server', icon: FolderUp, run: () => runWorkbenchCommand('upload-folder') },
    ] : []),
    ...(query.trim() ? projectFiles.files.filter(path => path.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).slice(0, MAX_FILE_RESULTS)
      .map(path => ({ title: path.split('/').pop(), detail: `${projectFiles.project}/${path}`, icon: FileCode2, run: () => runWorkbenchCommand('open-file', { path }) })) : []),
  ].filter(item => item.excerpt || `${item.title} ${item.detail}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  useEffect(() => {
    if (dialog.current?.open) dialog.current.querySelector('.pixel-command-results .is-active')?.scrollIntoView?.({block:'nearest'})
  }, [index, query, chats])
  function close() { dialog.current.close(); trigger.current?.focus?.() }
  function choose(entry) { if (entry) { close(); entry.run() } }
  return <dialog ref={dialog} className="pixel-command-dialog" aria-label="Search Portal" onClick={event => { if (event.target === event.currentTarget) close() }} onCancel={() => trigger.current?.focus?.()}>
    <RimLight lit />
    <div className="pixel-command-input"><Search size={17}/><input ref={field} aria-label="Search conversations and actions" placeholder="Search conversations and actions…" value={query} onChange={event => { setQuery(event.target.value); setIndex(0) }} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setIndex(value => entries.length ? (value + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length : 0) }
      if (event.key === 'Enter') { event.preventDefault(); choose(entries[index]) }
    }}/><button aria-label="Close search" onClick={close}><X size={16}/></button></div>
    <p className="sr-only" role="status">{entries[index] ? `${index + 1} of ${entries.length}: ${entries[index].title}` : 'No results'}</p>
    <div className="pixel-command-results">{entries.length ? entries.map((entry, at) => <button className={at === index ? 'is-active' : ''} key={`${entry.title}-${at}`} onFocus={() => setIndex(at)} onClick={() => choose(entry)}><entry.icon size={17}/><span><strong>{entry.title}</strong><small>{entry.detail}</small>{entry.excerpt && <small className="break-words whitespace-normal">{entry.excerpt}</small>}</span></button>) : <p>No matching conversations or actions.</p>}</div>
  </dialog>
}
