import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, GitCompareArrows, Loader2, RefreshCw, X } from 'lucide-react'
import { getMachineGitDiff } from '../../lib/machinesApi'
import { lineDiff } from '../../lib/orvynWorkbench'
import FileIcon from './FileIcon'

const STATUS_META = {
  M: { label: 'M', title: 'Modified', className: 'text-[var(--orvyn-syn-type,#F5C77E)]' },
  A: { label: 'A', title: 'Added', className: 'text-emerald-400' },
  D: { label: 'D', title: 'Deleted', className: 'text-[var(--orvyn-spec-error,#F43F5E)]' },
  U: { label: 'U', title: 'Untracked', className: 'text-[var(--orvyn-text-secondary,#98A0B0)]' },
}

export function parsePatchLines(patch) {
  if (!patch || typeof patch !== 'string') return []
  const rawLines = patch.replace(/\n$/, '').split('\n')
  const rows = []
  let oldLine = 1
  let newLine = 1
  let inHunk = false

  for (const line of rawLines) {
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('\\ No newline')
    ) {
      continue
    }
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/)
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1])
      newLine = Number(hunkMatch[2])
      inHunk = true
      rows.push({ type: 'hunk', text: line, oldLine: null, newLine: null })
      continue
    }
    if (!inHunk && line.startsWith('Binary files ')) {
      rows.push({ type: 'hunk', text: line, oldLine: null, newLine: null })
      continue
    }
    if (line.startsWith('+')) {
      rows.push({ type: 'add', text: line.slice(1), oldLine: null, newLine: newLine })
      newLine += 1
    } else if (line.startsWith('-')) {
      rows.push({ type: 'remove', text: line.slice(1), oldLine: oldLine, newLine: null })
      oldLine += 1
    } else {
      const text = line.startsWith(' ') ? line.slice(1) : line
      rows.push({ type: 'context', text, oldLine, newLine })
      oldLine += 1
      newLine += 1
    }
  }
  return rows
}

function buildPatchFromChange(change) {
  if (typeof change?.patch === 'string' && change.patch.length > 0) {
    const rows = parsePatchLines(change.patch)
    return {
      patch: change.patch,
      additions: Number.isFinite(change.additions) ? change.additions : rows.filter(r => r.type === 'add').length,
      deletions: Number.isFinite(change.deletions) ? change.deletions : rows.filter(r => r.type === 'remove').length,
    }
  }
  if (change?.kind === 'patch' && typeof change.after === 'string') {
    const rows = parsePatchLines(change.after)
    return {
      patch: change.after,
      additions: rows.filter(r => r.type === 'add').length,
      deletions: rows.filter(r => r.type === 'remove').length,
    }
  }
  const before = typeof change?.before === 'string' ? change.before : ''
  const after = typeof change?.after === 'string' ? change.after : ''
  const diffRows = lineDiff(before, after)
  if (!diffRows) {
    return { patch: '', additions: 0, deletions: 0 }
  }
  const additions = diffRows.filter(r => r.type === 'add').length
  const deletions = diffRows.filter(r => r.type === 'remove').length
  const oldCount = diffRows.filter(r => r.type !== 'add').length
  const newCount = diffRows.filter(r => r.type !== 'remove').length
  const body = diffRows
    .map(r => `${r.type === 'add' ? '+' : r.type === 'remove' ? '-' : ' '}${r.text}`)
    .join('\n')
  const filePath = change?.path || change?.file || 'file'
  const patch = `--- a/${filePath}\n+++ b/${filePath}\n@@ -1,${Math.max(1, oldCount)} +1,${Math.max(1, newCount)} @@\n${body}`
  return { patch, additions, deletions }
}

export function mergeDiffFiles(gitFiles = [], streamedChanges = []) {
  const byPath = new Map()
  for (const item of gitFiles) {
    if (!item?.path) continue
    byPath.set(item.path, {
      path: item.path,
      status: item.status || 'M',
      additions: Number(item.additions) || 0,
      deletions: Number(item.deletions) || 0,
      patch: typeof item.patch === 'string' ? item.patch : '',
      source: 'git',
    })
  }
  for (const entry of streamedChanges || []) {
    const change = entry?.change ?? entry
    const path = change?.path || change?.file
    if (!path) continue
    const existing = byPath.get(path)
    if (existing && existing.patch) continue
    const built = buildPatchFromChange(change)
    byPath.set(path, {
      path,
      status: existing?.status || (change?.kind === 'write' ? 'A' : 'M'),
      additions: existing ? existing.additions || built.additions : built.additions,
      deletions: existing ? existing.deletions || built.deletions : built.deletions,
      patch: built.patch,
      source: 'stream',
    })
  }
  return Array.from(byPath.values())
}

export default function GitDiffViewer({
  machineId,
  projectId,
  streamedChanges = [],
  onCountChange,
  onClose,
}) {
  const [gitState, setGitState] = useState({ loading: false, error: '', isGit: true, files: [] })
  const [selectedPath, setSelectedPath] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const refresh = useCallback(() => {
    setRefreshTick(t => t + 1)
  }, [])

  useEffect(() => {
    if (!machineId || !projectId) {
      setGitState({ loading: false, error: '', isGit: false, files: [] })
      return undefined
    }
    const controller = new AbortController()
    setGitState(prev => ({ ...prev, loading: true, error: '' }))
    getMachineGitDiff(machineId, projectId, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        setGitState({
          loading: false,
          error: '',
          isGit: data?.is_git !== false,
          files: Array.isArray(data?.files) ? data.files : [],
        })
      })
      .catch(err => {
        if (controller.signal.aborted || err?.name === 'AbortError') return
        setGitState(prev => ({
          ...prev,
          loading: false,
          error: err?.message || 'Failed to load git diff',
        }))
      })
    return () => controller.abort()
  }, [machineId, projectId, refreshTick])

  const files = useMemo(
    () => mergeDiffFiles(gitState.files, streamedChanges),
    [gitState.files, streamedChanges]
  )

  useEffect(() => {
    onCountChange?.(files.length)
  }, [files.length, onCountChange])

  const activeFile = useMemo(
    () => files.find(f => f.path === selectedPath) || files[0] || null,
    [files, selectedPath]
  )

  const activeRows = useMemo(
    () => (activeFile ? parsePatchLines(activeFile.patch) : []),
    [activeFile]
  )

  const totals = useMemo(
    () => files.reduce((acc, f) => ({
      additions: acc.additions + (Number(f.additions) || 0),
      deletions: acc.deletions + (Number(f.deletions) || 0),
    }), { additions: 0, deletions: 0 }),
    [files]
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--orvyn-bg-sidebar,#0D0E12)] text-[var(--orvyn-text-primary,#F5F6F8)]">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <GitCompareArrows size={13} className="shrink-0 text-[var(--orvyn-text-secondary,#98A0B0)]" />
          <span className="truncate font-medium">Diffs</span>
          {files.length > 0 && (
            <span className="tabular-nums text-[11px] text-[var(--orvyn-text-secondary,#98A0B0)]">
              {files.length} {files.length === 1 ? 'file' : 'files'}
              {' Â· '}
              <span className="text-emerald-400">+{totals.additions}</span>
              {' '}
              <span className="text-[var(--orvyn-spec-error,#F43F5E)]">âˆ’{totals.deletions}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Refresh diffs"
            onClick={refresh}
            disabled={gitState.loading}
            className="rounded p-1 text-[var(--orvyn-text-secondary,#98A0B0)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] hover:text-[var(--orvyn-text-primary,#F5F6F8)] disabled:opacity-40"
          >
            <RefreshCw size={12} className={gitState.loading ? 'animate-spin' : ''} />
          </button>
          {onClose && (
            <button
              type="button"
              aria-label="Close diffs"
              onClick={onClose}
              className="rounded p-1 text-[var(--orvyn-text-secondary,#98A0B0)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] hover:text-[var(--orvyn-text-primary,#F5F6F8)]"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {gitState.loading && files.length === 0 ? (
        <div className="flex flex-1 items-center justify-center gap-2 p-6 text-xs text-[var(--orvyn-text-secondary,#98A0B0)]">
          <Loader2 size={14} className="animate-spin" />
          <span>Loading changesâ€¦</span>
        </div>
      ) : gitState.error && files.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[var(--orvyn-text-secondary,#98A0B0)]">
          <AlertCircle size={16} className="text-[var(--orvyn-spec-error,#F43F5E)]" />
          <p>{gitState.error}</p>
          <button
            type="button"
            onClick={refresh}
            className="rounded-md border border-[var(--orvyn-border-strong,rgba(255,255,255,0.16))] bg-[var(--orvyn-bg-elevated,#181B22)] px-2.5 py-1 text-[11px] font-medium text-[var(--orvyn-text-primary,#F5F6F8)] hover:bg-[var(--orvyn-bg-hover,#1E222B)]"
          >
            Retry
          </button>
        </div>
      ) : files.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-6 text-center text-xs text-[var(--orvyn-text-secondary,#98A0B0)]">
          <GitCompareArrows size={18} className="text-[var(--orvyn-text-muted,#5B6270)]" />
          <p className="font-medium text-[var(--orvyn-text-primary,#F5F6F8)]">
            {gitState.isGit ? 'No uncommitted changes' : 'Not a git repository'}
          </p>
          <p className="text-[11px] text-[var(--orvyn-text-muted,#5B6270)]">
            {gitState.isGit ? 'Working tree is clean.' : 'Initialize git or attach a repository to view diffs.'}
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ul
            aria-label="Changed files"
            className="max-h-[42%] shrink-0 overflow-y-auto border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] p-1.5"
          >
            {files.map(file => {
              const selected = activeFile?.path === file.path
              const meta = STATUS_META[file.status] || STATUS_META.M
              return (
                <li key={file.path}>
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => setSelectedPath(file.path)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition ${
                    selected
                      ? 'bg-[var(--orvyn-bg-elevated,#181B22)] text-[var(--orvyn-text-primary,#F5F6F8)]'
                      : 'text-[var(--orvyn-text-secondary,#98A0B0)] hover:bg-[var(--orvyn-bg-hover,#1E222B)] hover:text-[var(--orvyn-text-primary,#F5F6F8)]'
                  }`}
                >
                  <span
                    title={meta.title}
                    className={`w-3 shrink-0 font-mono text-[10px] font-semibold ${meta.className}`}
                  >
                    {meta.label}
                  </span>
                  <FileIcon path={file.path} size={13} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{file.path}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums">
                    <span className="text-emerald-400">+{file.additions}</span>
                    {' '}
                    <span className="text-[var(--orvyn-spec-error,#F43F5E)]">âˆ’{file.deletions}</span>
                  </span>
                </button>
                </li>
              )
            })}
          </ul>

          {activeFile && (
            <div className="flex min-h-0 flex-1 flex-col bg-[var(--orvyn-bg-surface,#12141A)]">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--orvyn-border,rgba(255,255,255,0.08))] px-3 py-1.5 text-[11px]">
                <span className="truncate font-mono text-[var(--orvyn-text-primary,#F5F6F8)]">{activeFile.path}</span>
                <span className="shrink-0 font-mono tabular-nums text-[var(--orvyn-text-secondary,#98A0B0)]">
                  <span className="text-emerald-400">+{activeFile.additions}</span>
                  {' '}
                  <span className="text-[var(--orvyn-spec-error,#F43F5E)]">âˆ’{activeFile.deletions}</span>
                </span>
              </div>
              <div className="orvyn-diff-rows min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[1.55]">
                {activeRows.length === 0 ? (
                  <p className="p-4 text-xs text-[var(--orvyn-text-muted,#5B6270)]">
                    No patch preview available for this file.
                  </p>
                ) : (
                  activeRows.map((row, idx) => {
                    if (row.type === 'hunk') {
                      return (
                        <div
                          key={idx}
                          className="border-y border-[var(--orvyn-border,rgba(255,255,255,0.08))] bg-[var(--orvyn-bg-elevated,#181B22)] px-3 py-0.5 font-mono text-[11px] tabular-nums text-[var(--orvyn-text-muted,#5B6270)]"
                        >
                          {row.text}
                        </div>
                      )
                    }
                    const rowClass = row.type === 'add'
                      ? 'orvyn-diff-row is-add'
                      : row.type === 'remove'
                        ? 'orvyn-diff-row is-remove'
                        : 'orvyn-diff-row'
                    return (
                      <div key={idx} className={rowClass}>
                        <span className="tabular-nums">{row.oldLine ?? ''}</span>
                        <span className="tabular-nums">{row.newLine ?? ''}</span>
                        <span aria-hidden="true">{row.type === 'add' ? '+' : row.type === 'remove' ? 'âˆ’' : ' '}</span>
                        <code>{row.text || ' '}</code>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
