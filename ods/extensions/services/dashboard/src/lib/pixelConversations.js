import { conversationLabels, deleteConversationLabels } from './pixelConversationLabels'
import {parseProjectTasks} from './pixelTaskActivity'
import {draftImageReceipts, messageImageRefs} from './pixelImages'
import {sha256} from '@noble/hashes/sha2.js'

export const CHAT_KEY = 'ods.pixel.chat.v1'
const LIBRARY_KEY = 'ods.pixel.conversations.v1'
export const LIBRARY_EVENT = 'ods:pixel-conversations-changed'
export const SELECT_EVENT = 'ods:pixel-select-conversation'
export const DELETE_EVENT = 'ods:pixel-delete-conversation'
const DELETED_KEY = 'ods.pixel.deleted-conversations.v1'
function storedArray(key) {
  const value = JSON.parse(localStorage.getItem(key) || '[]')
  if (!Array.isArray(value)) throw new Error('Saved chat history could not be read. Existing browser data has been preserved.')
  return value
}
const deletedIds = () => storedArray(DELETED_KEY)
export const isConversationDeleted = chatId => deletedIds().includes(chatId)
const valid = item => item?.schema === 1 && typeof item.chatId === 'string'
  && /^[A-Za-z0-9_-]{1,128}$/.test(item.chatId) && Array.isArray(item.messages)
  && item.messages.every(message => message && ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
  && (item.draft === undefined || typeof item.draft === 'string')

function currentConversation() {
  try {
    return JSON.parse(localStorage.getItem(CHAT_KEY) || 'null')
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

const VALID_CONVERSATION_STATUSES = new Set(['idle', 'running', 'unread'])

export function normalizeConversation(chat) {
  if (!chat || typeof chat !== 'object') return chat
  const next = { ...chat }
  if (typeof chat.machineId === 'string' && chat.machineId.trim()) {
    next.machineId = chat.machineId.trim()
  } else if ('machineId' in next) {
    delete next.machineId
  }
  if (typeof chat.projectId === 'string' && chat.projectId.trim()) {
    next.projectId = chat.projectId.trim()
  } else if ('projectId' in next) {
    delete next.projectId
  }
  if (VALID_CONVERSATION_STATUSES.has(chat.status)) {
    next.status = chat.status
  } else if ('status' in next) {
    delete next.status
  }
  if (Number.isFinite(chat.updatedAt)) {
    next.updatedAt = chat.updatedAt
  }
  return next
}

function loadConversations(preserveInvalid = false) {
  const stored = storedArray(LIBRARY_KEY)
  let entries = preserveInvalid ? stored : stored.filter(valid).map(normalizeConversation)
  const current = currentConversation()
  if (valid(current) && (current.persistenceVersion === 2 || !entries.some(item => valid(item) && item.chatId === current.chatId))) {
    // The active record is committed first. Reconcile a library write that
    // failed afterward, including deletion of an emptied unsent draft.
    entries = entries.filter(item => !valid(item) || item.chatId !== current.chatId)
    if (current.messages.length || current.draft?.trim() || current.draftImages?.length) {
      entries.push(preserveInvalid ? current : normalizeConversation(current))
    }
  }
  const deleted = deletedIds()
  return entries.filter(item => !valid(item) || !deleted.includes(item.chatId))
    .sort((a, b) => (Number.isFinite(b?.updatedAt) ? b.updatedAt : 0) - (Number.isFinite(a?.updatedAt) ? a.updatedAt : 0))
}

export function readConversations() {
  try {
    // Isolate unreadable entries in the view; preserve their raw storage on save.
    return loadConversations()
  } catch { return [] }
}

function conversationSnapshot(chat) {
  if (!chat) return null
  // Save timestamps and the sidebar's status badge (markConversationStatus)
  // alone do not make identical content a conflicting edit.
  return JSON.stringify(Object.fromEntries(Object.entries(chat)
    .filter(([key]) => !['updatedAt', 'persistenceVersion', 'persistenceRevision', 'recoverySource', 'status'].includes(key))
    .sort(([left], [right]) => left.localeCompare(right))))
}

function persistenceRevision() {
  // getRandomValues is also available on HTTP LAN origins, unlike randomUUID.
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

const snapshotHash = snapshot => Array.from(sha256(new TextEncoder().encode(snapshot)), byte => byte.toString(16).padStart(2, '0')).join('')
function recoveryContext(chat, includeWorkspace = false) {
  return conversationSnapshot({...Object.fromEntries(Object.entries(chat)
    .filter(([key]) => !['requestId', 'inFlight', 'interrupted', ...(includeWorkspace ? [] : ['preview', 'workspaceOpen'])].includes(key))),
  messages:chat.messages.slice(0, -1)})
}

const terminalOutcome = message => JSON.stringify({status:message?.status,
  content:message?.content || (message?.status === 'done' ? 'Completed without a text response.' : '')})

const EMPTY_DRAFT_KEYS = new Set(['schema', 'chatId', 'messages', 'draft', 'requestId', 'inFlight',
  'interrupted', 'contextStart', 'compactionRequestId', 'preview', 'workspaceOpen', 'updatedAt', 'persistenceVersion', 'persistenceRevision', 'draftImages',
  'machineId', 'projectId', 'status'])
function omittedEmptyBaseline(chat) {
  // The library omits an empty draft. Moving the shared active pointer does
  // not edit that draft, but pending operations and unknown metadata stay strict.
  return Array.isArray(chat?.messages) && chat.messages.length === 0 && !chat.draft?.trim() && !chat.draftImages?.length
    && !chat.requestId && !chat.inFlight && !chat.interrupted && !chat.compactionRequestId && !chat.preview
    && (chat.contextStart == null || chat.contextStart === 0)
    && Object.keys(chat).every(key => EMPTY_DRAFT_KEYS.has(key))
}

/** Bind a mounted editor to the exact record it read, including legacy data.
 * This is an optimistic stale-editor check; localStorage has no atomic CAS.
 */
export function createConversationWriter(initial = null) {
  let record = initial
  let chatId = initial?.chatId
  let expected = conversationSnapshot(initial)
  let omitted = omittedEmptyBaseline(initial)
  // A recovery receipt names one exact pending revision, never a transcript or
  // a chain of earlier receipts. Only its original writer can finish the handoff.
  let revision = initial?.persistenceRevision
  let requestId = initial?.requestId
  let ownsPending = false
  const committed = value => {
    record = value
    chatId = value.chatId; expected = conversationSnapshot(value); omitted = omittedEmptyBaseline(value)
    revision = value.persistenceRevision; requestId = value.requestId
    ownsPending = value.inFlight === true && Boolean(requestId)
  }
  const recoveryOfExpected = current => Boolean(ownsPending && revision && requestId && current?.chatId === chatId
    && current.recoverySource?.revision === revision && current.recoverySource?.requestId === requestId
    && current.recoverySource?.sourceHash === snapshotHash(expected)
    && current.recoverySource?.resultHash === snapshotHash(conversationSnapshot(current)))
  // opened: the save that follows opening this conversation (Pixel's hydration).
  const write = (chat, opened = false, background = false) => saveConversation(chat, {
    opened,
    background,
    matches: current => {
      if (conversationSnapshot(current) === (chat.chatId === chatId ? expected : null)
        || (chat.chatId === chatId && current === null && omitted)) return true
      if (chat.chatId !== chatId || !recoveryOfExpected(current)) return false
      const pending = chat.inFlight || chat.interrupted || chat.requestId
      // Only response progress may be ignored while this reader drains. A
      // sender-side edit must report a conflict immediately, and must not regain
      // permission to replace the recovery when a later DONE reaches the UI.
      if (chat.messages.at(-1)?.role !== 'assistant'
        || (pending ? recoveryContext(record, true) !== recoveryContext({...record, ...chat}, true)
          : terminalOutcome(current.messages.at(-1)) !== terminalOutcome(chat.messages.at(-1)))) {
        ownsPending = false
        return false
      }
      return true
    },
    // A retained terminal response can arrive before the originating SSE
    // reader drains. Never replace it with that reader's remaining partials.
    skip: current => recoveryOfExpected(current) && (chat.inFlight || chat.interrupted || chat.requestId),
    committed,
  })
  // background: this chat is not the one on screen, so it must not become it.
  write.recover = (chat, { background = false } = {}) => {
    if (!requestId || chat.chatId !== chatId || chat.requestId || chat.inFlight || chat.interrupted
      || record.messages.at(-1)?.role !== 'assistant' || chat.messages.at(-1)?.role !== 'assistant'
      || recoveryContext(record) !== recoveryContext(chat)) throw new Error('Invalid conversation recovery')
    return saveConversation(chat, {
      matches: current => conversationSnapshot(current) === expected,
      recoverySource: revision ? {revision, requestId, sourceHash:snapshotHash(expected)} : null,
      background,
      committed,
    })
  }
  // Selecting an existing conversation may move the shared active pointer,
  // but must not normalize a live request or end a pending recovery handoff.
  write.activate = () => saveConversation(record, {
    matches: current => conversationSnapshot(current) === expected,
    activate: true,
    committed: value => {committed(value); ownsPending = false},
  })
  return write
}

export function saveConversation(chat, checkpoint) {
  if (!valid(chat)) throw new Error('Invalid conversation')
  draftImageReceipts(chat.draftImages)
  chat.messages.forEach(messageImageRefs)
  if (chat.messages.some(message=>message.projectTasks!==undefined
    && (message.role!=='assistant' || !parseProjectTasks(message.projectTasks)))) throw new Error('Invalid project metadata')
  if (deletedIds().includes(chat.chatId)) throw new Error('This conversation was deleted in another tab. Start a new chat.')
  // A read error is not an empty library. Never overwrite unreadable history.
  const entries = loadConversations(true)
  const previous = entries.find(item => valid(item) && item.chatId === chat.chatId)
  const current = currentConversation()
  // Empty drafts are absent from the library but still have an active record.
  const latest = valid(current) && current.chatId === chat.chatId && (current.persistenceVersion === 2 || !previous) ? current : previous
  if (checkpoint && !checkpoint.matches(latest ?? null)) {
    const error = new Error('This conversation changed in another tab. Download a recovery copy of your unsaved text, then reload this page to read the saved version.')
    error.code = 'conversation-changed'
    throw error
  }
  if (checkpoint?.skip?.(latest)) return latest
  // The sidebar orders by updatedAt. Opening a conversation saves it to move
  // the active pointer; that is not an edit, so it keeps its place in the list.
  const keepPlace = checkpoint?.opened && Number.isFinite(latest?.updatedAt)
  const value = checkpoint?.activate
    ? {...latest, persistenceVersion:2, persistenceRevision:latest.persistenceRevision || persistenceRevision()}
    : { ...previous, ...chat, updatedAt: keepPlace ? latest.updatedAt : Date.now(), persistenceVersion: 2, persistenceRevision: persistenceRevision() }
  // A normal edit (even one made by the recovery observer) ends the handoff.
  // Never carry a receipt forward through an object spread from saved data.
  if (!checkpoint?.activate) delete value.recoverySource
  if (checkpoint?.recoverySource) value.recoverySource = {...checkpoint.recoverySource, resultHash:snapshotHash(conversationSnapshot(value))}
  const remaining = entries.filter(item => !valid(item) || item.chatId !== value.chatId)
  const next = value.messages.length || value.draft?.trim() || value.draftImages?.length ? [value, ...remaining] : remaining
  if (valid(current) && current.chatId !== value.chatId) {
    // Do not replace the only durable copy of a previous partial save when
    // switching tasks. Flush its reconciled library before moving the pointer.
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries))
  }
  // Validate/read the library before either write. Commit the reload authority
  // first so a failed second write cannot restore stale text over newer text.
  const keepsPointer = checkpoint?.background && valid(current) && current.chatId !== value.chatId
  if (!keepsPointer) localStorage.setItem(CHAT_KEY, JSON.stringify(value))
  // Advance as soon as the reload authority commits, even if the library
  // write fails afterward. A retry must recognize this editor's partial save.
  checkpoint?.committed(value)
  try {
    // Never silently evict an older conversation when browser storage fills up.
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(next))
  } finally {
    window.dispatchEvent(new Event(LIBRARY_EVENT))
  }
  return value
}

export function conversationTitle(chat) {
  return conversationLabels(chat.chatId).title || chat.messages.find(message => message.role === 'user' && typeof message.content === 'string')?.content.trim().slice(0, 80) || chat.draft?.trim().slice(0, 80) || 'Untitled conversation'
}

export async function purgeConversationImages(chatId) {
  if(typeof chatId!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(chatId) || chatId.length>128)throw new Error('Invalid conversation.')
  const chat=readConversations().find(item=>item.chatId===chatId)
  if(chat?.inFlight || chat?.interrupted || chat?.compactionRequestId)throw new Error('Finish, stop or recover this conversation before deleting it.')
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),30000)
  try {
    const response=await fetch(`/api/pixel/images/${encodeURIComponent(chatId)}`,{method:'DELETE',signal:controller.signal})
    let receipt;try {receipt=await response.json()}catch {throw new Error('Deletion is not confirmed. Your local history is preserved; retry deletion.')}
    if(!response.ok)throw new Error(typeof receipt?.detail==='string' && receipt.detail.length<300?receipt.detail:'Deletion is not confirmed. Your local history is preserved; retry deletion.')
    if(Object.keys(receipt||{}).sort().join()!=='deleted,schemaVersion' || receipt.schemaVersion!==1 || receipt.deleted!==true)throw new Error('Deletion is not confirmed. Your local history is preserved; retry deletion.')
  } catch(error) {
    if(error?.name==='AbortError')throw new Error('Deletion timed out. Your local history is preserved; retry deletion to confirm cleanup.')
    throw error
  } finally {clearTimeout(timer)}
}

export function deleteConversation(chatId) {
  const entries = loadConversations(true)
  const chat = entries.find(item => valid(item) && item.chatId === chatId)
  if (!chat) {
    // A previous attempt may have removed the chat before metadata cleanup
    // failed. Retain the tombstone and finish only that explicit deletion.
    if (deletedIds().includes(chatId)) {
      deleteConversationLabels(chatId)
      window.dispatchEvent(new Event(LIBRARY_EVENT))
    }
    return
  }
  if (chat.inFlight || chat.interrupted) throw new Error('Stop or resume this task before deleting its conversation.')
  if (chat.compactionRequestId) throw new Error('Check the pending context compaction before deleting this conversation.')
  // Write the deletion marker first: stale open tabs must never resurrect a deleted chat.
  localStorage.setItem(DELETED_KEY, JSON.stringify([...new Set([...deletedIds(), chatId])]))
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries.filter(item => !valid(item) || item.chatId !== chatId)))
  const current = currentConversation()
  if (current?.chatId === chatId) localStorage.removeItem(CHAT_KEY)
  deleteConversationLabels(chatId)
  window.dispatchEvent(new Event(LIBRARY_EVENT))
}


// --- Orvyn Oracle VPS Conversation Sync ---
const CONVERSATIONS_API = '/api/pixel/user-conversations'
const AUTH_READY_EVENT = 'ods:auth-ready'
let convPushTimer = null
let convSyncListenersAttached = false
let convHydratedFromServer = false
let convSuppressLocalSyncEvent = false
let convSyncInFlight = null

function isEmptyActiveDraft(chat) {
  if (!chat) return true
  if (!valid(chat)) return true
  return chat.messages.length === 0 && !chat.draft?.trim() && !(chat.draftImages?.length)
}

function pushConversationsToServer() {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return
  if (!convHydratedFromServer) {
    void syncConversationsFromServer()
    return
  }
  try {
    const conversations = loadConversations()
    const current = currentConversation()
    const deleted = deletedIds()
    void fetch(CONVERSATIONS_API, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({conversations, current, deleted, updatedAt: Date.now()}),
    }).catch(() => {})
  } catch {
    // ignore storage read errors
  }
}

function scheduleConversationSync() {
  if (typeof window === 'undefined' || convSuppressLocalSyncEvent) return
  if (convPushTimer) clearTimeout(convPushTimer)
  convPushTimer = setTimeout(() => {
    convPushTimer = null
    pushConversationsToServer()
  }, 600)
}

export async function syncConversationsFromServer() {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return false
  if (convSyncInFlight) return convSyncInFlight
  convSyncInFlight = (async () => {
    try {
      const res = await fetch(CONVERSATIONS_API, {cache: 'no-store', credentials: 'same-origin'})
      if (!res || !res.ok) return false
      const remote = await res.json()
      convHydratedFromServer = true
      const remoteList = Array.isArray(remote?.conversations) ? remote.conversations.filter(valid) : []
      const remoteDeleted = Array.isArray(remote?.deleted) ? remote.deleted : []
      const localList = loadConversations()
      const localDeleted = deletedIds()

      const mergedDeleted = [...new Set([...localDeleted, ...remoteDeleted])]
      const byId = new Map()
      for (const item of [...remoteList, ...localList]) {
        if (mergedDeleted.includes(item.chatId)) continue
        const prev = byId.get(item.chatId)
        const prevTs = Number.isFinite(prev?.updatedAt) ? prev.updatedAt : 0
        const itemTs = Number.isFinite(item?.updatedAt) ? item.updatedAt : 0
        if (!prev || itemTs >= prevTs) byId.set(item.chatId, item)
      }
      const merged = [...byId.values()].sort((a, b) => (Number.isFinite(b?.updatedAt) ? b.updatedAt : 0) - (Number.isFinite(a?.updatedAt) ? a.updatedAt : 0))

      const remoteAdded = merged.some(item => !localList.some(l => l.chatId === item.chatId && l.updatedAt === item.updatedAt))
      const localAhead = merged.some(item => !remoteList.some(r => r.chatId === item.chatId && r.updatedAt === item.updatedAt)) || mergedDeleted.length > remoteDeleted.length

      const currentLocal = currentConversation()
      let restoredChatId = null
      if (remoteAdded || mergedDeleted.length > localDeleted.length || (isEmptyActiveDraft(currentLocal) && merged.length > 0)) {
        localStorage.setItem(DELETED_KEY, JSON.stringify(mergedDeleted))
        localStorage.setItem(LIBRARY_KEY, JSON.stringify(merged))
        if (isEmptyActiveDraft(currentLocal) && merged.length > 0) {
          const remoteCurrentId = valid(remote?.current) ? remote.current.chatId : null
          const target = (remoteCurrentId && byId.get(remoteCurrentId)) || merged[0]
          if (target) {
            localStorage.setItem(CHAT_KEY, JSON.stringify(target))
            restoredChatId = target.chatId
          }
        }
        convSuppressLocalSyncEvent = true
        try {
          window.dispatchEvent(new Event(LIBRARY_EVENT))
          if (restoredChatId) {
            window.dispatchEvent(new CustomEvent(SELECT_EVENT, {detail: restoredChatId}))
          }
        } finally {
          convSuppressLocalSyncEvent = false
        }
      }
      if (localAhead && (merged.length > 0 || mergedDeleted.length > 0)) {
        pushConversationsToServer()
      }
      return true
    } catch {
      return false
    } finally {
      convSyncInFlight = null
    }
  })()
  return convSyncInFlight
}

export function _resetConversationSyncForTest() {
  convHydratedFromServer = false
  convSyncInFlight = null
  if (convPushTimer) {
    clearTimeout(convPushTimer)
    convPushTimer = null
  }
}

if (typeof window !== 'undefined' && !convSyncListenersAttached) {
  convSyncListenersAttached = true
  window.addEventListener(LIBRARY_EVENT, scheduleConversationSync)
  window.addEventListener(AUTH_READY_EVENT, () => { void syncConversationsFromServer() })
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && window.__odsAuthReady) {
        void syncConversationsFromServer()
      }
    })
  }
  if (window.__odsAuthReady) {
    setTimeout(() => { void syncConversationsFromServer() }, 100)
  }
}

export function writeConversations(conversations) {
  const entries = (Array.isArray(conversations) ? conversations : [])
    .filter(valid)
    .map(normalizeConversation)
    .sort((a, b) => (Number.isFinite(b?.updatedAt) ? b.updatedAt : 0) - (Number.isFinite(a?.updatedAt) ? a.updatedAt : 0))
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries))
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LIBRARY_EVENT))
  return entries
}

export function upsertConversation(chat) {
  const normalized = normalizeConversation(chat)
  if (!valid(normalized)) throw new Error('Invalid conversation')
  const entries = loadConversations(true)
  const existing = entries.find(item => valid(item) && item.chatId === normalized.chatId)
  const merged = normalizeConversation({
    ...existing,
    ...normalized,
    updatedAt: Number.isFinite(normalized.updatedAt) ? normalized.updatedAt : Date.now(),
  })
  const remaining = entries.filter(item => !valid(item) || item.chatId !== merged.chatId)
  const next = [merged, ...remaining]
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(next))
  const current = currentConversation()
  if (valid(current) && current.chatId === merged.chatId) {
    localStorage.setItem(CHAT_KEY, JSON.stringify(merged))
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LIBRARY_EVENT))
  return merged
}

export function markConversationStatus(chatId, status) {
  if (typeof chatId !== 'string' || !VALID_CONVERSATION_STATUSES.has(status)) return null
  const entries = loadConversations(true)
  const index = entries.findIndex(item => valid(item) && item.chatId === chatId)
  let updated = null
  if (index >= 0) {
    updated = normalizeConversation({ ...entries[index], status })
    entries[index] = updated
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries))
  }
  const current = currentConversation()
  if (valid(current) && current.chatId === chatId) {
    updated = normalizeConversation({ ...current, status })
    localStorage.setItem(CHAT_KEY, JSON.stringify(updated))
  }
  if (updated && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(LIBRARY_EVENT))
  }
  return updated
}

export function groupConversationsByProject(conversations, machineId = null) {
  const grouped = {}
  const list = Array.isArray(conversations) ? conversations : []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (machineId != null && item.machineId !== machineId) continue
    const key = (typeof item.projectId === 'string' && item.projectId.trim()) ? item.projectId.trim() : '__unassigned__'
    if (!grouped[key]) grouped[key] = []
    grouped[key].push(item)
  }
  for (const key of Object.keys(grouped)) {
    grouped[key].sort((a, b) => (Number.isFinite(b?.updatedAt) ? b.updatedAt : 0) - (Number.isFinite(a?.updatedAt) ? a.updatedAt : 0))
  }
  return grouped
}

export function formatRelativeAge(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 30) return `${diffDay}d`
  const diffMo = Math.floor(diffDay / 30)
  if (diffMo < 12) return `${diffMo}mo`
  const diffYr = Math.floor(diffDay / 365)
  return `${diffYr}y`
}
