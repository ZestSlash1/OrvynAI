import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Folder, Loader2 } from 'lucide-react'
import { getMachineTree } from '../../lib/machinesApi'
import { extensionMentionQuery } from '../PortalExtensionMention'
import FileIcon from '../workbench/FileIcon'
import '../workbench/workbench.css'

const MAX_RESULTS = 40

export function findWorkspaceMention(text, cursor) {
  if (typeof text !== 'string') return null
  const caret = Number.isInteger(cursor) ? Math.max(0, Math.min(cursor, text.length)) : text.length
  const beforeCaret = text.slice(0, caret)
  if (extensionMentionQuery(beforeCaret) !== undefined) return null
  const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCaret)
  if (!match) return null
  const query = match[1]
  const start = beforeCaret.length - query.length - 1
  return { query, start, end: caret }
}

export function flattenWorkspaceTree(tree) {
  const seen = new Map()

  const addNode = (node) => {
    if (!node || typeof node.path !== 'string' || !node.path) return
    const type = node.type === 'dir' || node.type === 'folder' ? 'dir' : 'file'
    const name = typeof node.name === 'string' && node.name ? node.name : node.path.split('/').pop() || node.path
    if (!seen.has(node.path)) {
      seen.set(node.path, { path: node.path, name, type })
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) addNode(child)
    }
  }

  const roots = Array.isArray(tree)
    ? tree
    : Array.isArray(tree?.entries)
      ? tree.entries
      : Array.isArray(tree?.nodes)
        ? tree.nodes
        : Array.isArray(tree?.children)
          ? tree.children
          : Array.isArray(tree?.tree)
            ? tree.tree
            : []

  for (const node of roots) addNode(node)
  return [...seen.values()]
}

function fuzzyScore(path, name, needle) {
  const lowerPath = path.toLowerCase()
  const lowerName = name.toLowerCase()
  if (lowerName === needle || lowerPath === needle) return 1000
  if (lowerName.startsWith(needle)) return 850 - lowerPath.length * 0.1
  if (lowerPath.startsWith(needle)) return 750 - lowerPath.length * 0.1

  const nameIdx = lowerName.indexOf(needle)
  if (nameIdx !== -1) return 650 - nameIdx - lowerPath.length * 0.1

  const pathIdx = lowerPath.indexOf(needle)
  if (pathIdx !== -1) return 520 - pathIdx - lowerPath.length * 0.1

  // Fuzzy subsequence match across path characters
  let qi = 0
  let score = 0
  let consecutive = 0
  for (let pi = 0; pi < lowerPath.length && qi < needle.length; pi += 1) {
    if (lowerPath[pi] === needle[qi]) {
      const prev = pi === 0 ? '/' : lowerPath[pi - 1]
      const atBoundary = prev === '/' || prev === '-' || prev === '_' || prev === '.'
      consecutive += 1
      score += 10 + (atBoundary ? 14 : 0) + consecutive * 4
      qi += 1
    } else {
      consecutive = 0
    }
  }
  if (qi < needle.length) return -1
  return 200 + score - lowerPath.length * 0.2
}

export function filterWorkspacePaths(entries, query, limit = MAX_RESULTS) {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (!needle) {
    return [...entries]
      .sort((a, b) => {
        const depthDiff = a.path.split('/').length - b.path.split('/').length
        if (depthDiff !== 0) return depthDiff
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
        return a.path.localeCompare(b.path)
      })
      .slice(0, limit)
  }

  const scored = []
  for (const entry of entries) {
    const score = fuzzyScore(entry.path, entry.name, needle)
    if (score >= 0) scored.push({ entry, score })
  }
  scored.sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path))
  return scored.slice(0, limit).map(item => item.entry)
}

export default function WorkspaceMentionPopover({
  machineId,
  projectId,
  query = '',
  open = true,
  onSelect,
  onClose,
  onDismiss,
  keyHandlerRef,
}) {
  const [state, setState] = useState({ loading: false, entries: [], error: '', pairKey: '' })
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef(null)
  const isBound = Boolean(machineId && projectId && projectId !== '__unassigned__')
  const pairKey = isBound ? `${machineId}\0${projectId}` : ''

  const closePopover = useCallback(() => {
    onClose?.()
    onDismiss?.()
  }, [onClose, onDismiss])

  useEffect(() => {
    if (!isBound) {
      setState({ loading: false, entries: [], error: '', pairKey: '' })
      return undefined
    }
    const controller = new AbortController()
    let alive = true
    setState(prev => (prev.pairKey === pairKey ? prev : { loading: true, entries: [], error: '', pairKey }))

    getMachineTree(machineId, projectId, { signal: controller.signal })
      .then(data => {
        if (!alive || controller.signal.aborted) return
        setState({ loading: false, entries: flattenWorkspaceTree(data), error: '', pairKey })
      })
      .catch(error => {
        if (!alive || controller.signal.aborted) return
        setState({
          loading: false,
          entries: [],
          error: error?.message || 'Could not load workspace files.',
          pairKey,
        })
      })

    return () => {
      alive = false
      controller.abort()
    }
  }, [isBound, machineId, projectId, pairKey])

  const filtered = useMemo(
    () => filterWorkspacePaths(state.entries, query),
    [state.entries, query]
  )

  useEffect(() => {
    setActiveIndex(0)
  }, [query, pairKey, open])

  const handleKeyEvent = useCallback((event) => {
    if (!open || !isBound) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      closePopover()
      return true
    }
    if (event.key === 'ArrowDown') {
      if (!filtered.length) return false
      event.preventDefault()
      setActiveIndex(idx => (idx + 1) % filtered.length)
      return true
    }
    if (event.key === 'ArrowUp') {
      if (!filtered.length) return false
      event.preventDefault()
      setActiveIndex(idx => (idx - 1 + filtered.length) % filtered.length)
      return true
    }
    if ((event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) || event.key === 'Tab') {
      const target = filtered[activeIndex] || filtered[0]
      if (!target) return false
      event.preventDefault()
      onSelect?.(target.path)
      return true
    }
    return false
  }, [open, isBound, filtered, activeIndex, onSelect, closePopover])

  useEffect(() => {
    if (!keyHandlerRef) return undefined
    keyHandlerRef.current = open && isBound ? handleKeyEvent : null
    return () => {
      keyHandlerRef.current = null
    }
  }, [keyHandlerRef, open, isBound, handleKeyEvent])

  useEffect(() => {
    if (!open || !isBound) return undefined
    const onWindowKeyDown = (event) => {
      if (event.defaultPrevented) return
      handleKeyEvent(event)
    }
    const onPointerDown = (event) => {
      if (rootRef.current?.contains(event.target)) return
      if (event.target?.tagName === 'TEXTAREA') return
      closePopover()
    }
    window.addEventListener('keydown', onWindowKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, isBound, handleKeyEvent, closePopover])

  if (!open || !isBound) return null

  return (
    <div
      ref={rootRef}
      role="listbox"
      aria-label="Mention workspace file or folder"
      data-testid="workspace-mention-popover"
      onKeyDown={event => {
        if (event.defaultPrevented) return
        handleKeyEvent(event)
      }}
      className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-[min(460px,calc(100vw-48px))] overflow-hidden rounded-xl border border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))] bg-[var(--orvyn-bg-elevated,#181B22)] text-[var(--orvyn-text-primary,#F5F6F8)] shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-sidebar,#0D0E12)] px-3 py-1.5 text-[11px] text-[var(--orvyn-text-secondary,#98A0B0)]">
        <span className="font-medium text-[var(--orvyn-text-primary,#F5F6F8)]">Workspace files</span>
        <span className="orvyn-mention-mono font-mono text-[10px] text-[var(--orvyn-text-muted,#5B6270)]">↑↓ navigate · ↵ insert</span>
      </div>

      {state.loading ? (
        <div role="status" className="flex items-center gap-2 px-3 py-3 text-xs text-[var(--orvyn-text-secondary,#98A0B0)]">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
          <span>Loading project files…</span>
        </div>
      ) : state.error ? (
        <p role="status" className="px-3 py-2.5 text-xs text-[#F43F5E]">{state.error}</p>
      ) : filtered.length === 0 ? (
        <p role="status" className="px-3 py-2.5 text-xs text-[var(--orvyn-text-muted,#5B6270)]">
          No matching files or folders.
        </p>
      ) : (
        <div className="max-h-[240px] overflow-y-auto p-1">
          {filtered.map((entry, idx) => {
            const active = idx === activeIndex
            return (
              <button
                key={entry.path}
                type="button"
                role="option"
                aria-selected={active}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => onSelect?.(entry.path)}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  active
                    ? 'bg-[var(--orvyn-bg-hover,#1E222B)] text-[var(--orvyn-text-primary,#F5F6F8)]'
                    : 'text-[var(--orvyn-text-secondary,#98A0B0)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] hover:text-[var(--orvyn-text-primary,#F5F6F8)]'
                }`}
              >
                {entry.type === 'dir' ? (
                  <Folder size={14} className="shrink-0 text-[var(--orvyn-text-secondary,#98A0B0)]" aria-hidden="true" />
                ) : (
                  <FileIcon path={entry.path} size={14} />
                )}
                <span className="orvyn-mention-mono min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--orvyn-text-primary,#F5F6F8)]">
                  {entry.path}
                </span>
                <span className="orvyn-mention-mono shrink-0 font-mono text-[10px] text-[var(--orvyn-text-muted,#5B6270)]">
                  {entry.type === 'dir' ? 'folder' : 'file'}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
