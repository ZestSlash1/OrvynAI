// Changed files of a project: git's own diff, plus edits Orvyn is making right
// now that git has not reported yet.
import { lineDiff } from './orvynWorkbench'

const HEADER_LINES = ['index ', 'new file mode ', 'deleted file mode ', 'old mode ', 'new mode ', 'similarity index ', 'rename from ', 'rename to ', '--- ', '+++ ']

export function parsePatchLines(patch) {
  if (!patch || typeof patch !== 'string') return []
  const rawLines = patch.replace(/\n$/, '').split('\n')
  const rows = []
  let oldLine = 1
  let newLine = 1
  let inHunk = false

  for (const line of rawLines) {
    if (line.startsWith('\\ No newline')) continue
    if (line.startsWith('diff --git ')) { inHunk = false; continue }
    // Inside a hunk "--- x" is a removed line that reads "-- x", such as a SQL comment.
    if (!inHunk && HEADER_LINES.some(prefix => line.startsWith(prefix))) continue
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
