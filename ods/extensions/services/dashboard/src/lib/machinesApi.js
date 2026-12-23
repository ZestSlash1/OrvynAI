// Fetch wrappers for the multi-machine workspace API (/api/pixel/machines/*).

const BASE = '/api/pixel/machines'

export function isMachineOfflineError(error) {
  return Boolean(error?.offline || (error?.status === 503 && error?.code === 'machine_offline'))
}

async function request(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
  })
  return answer(res)
}

async function answer(res) {
  const text = await res.text()
  let body = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = { detail: text.slice(0, 200) }
    }
  }
  if (!res.ok) {
    const offline = res.status === 503 && body?.error === 'machine_offline'
    const message =
      (typeof body?.detail === 'string' && body.detail) ||
      (offline ? 'Machine is offline' : `Request failed (HTTP ${res.status})`)
    const error = new Error(message)
    error.status = res.status
    error.code = body?.error || null
    error.machineId = body?.machine_id || null
    error.offline = offline
    throw error
  }
  return body
}

export async function listMachines({ signal } = {}) {
  const data = await request(BASE, { signal })
  return Array.isArray(data?.machines) ? data.machines : []
}

export async function listMachineProjects(machineId, { signal } = {}) {
  const data = await request(`${BASE}/${encodeURIComponent(machineId)}/projects`, { signal })
  return Array.isArray(data?.projects) ? data.projects : []
}

export async function createMachineProject(machineId, { name, git_url = null }, { signal } = {}) {
  const payload = { name }
  if (git_url && String(git_url).trim()) {
    payload.git_url = String(git_url).trim()
  }
  const data = await request(`${BASE}/${encodeURIComponent(machineId)}/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  return data?.project ?? data
}

// The API lists a project as flat rows, parents first; the panes draw a tree.
// Two links to one folder resolve to the same path, so a path is kept once.
export function nestEntries(entries) {
  const roots = []
  const folders = new Map()
  const seen = new Set()
  for (const entry of entries) {
    if (seen.has(entry.path)) continue
    seen.add(entry.path)
    const node = entry.type === 'dir' ? { ...entry, children: [] } : entry
    const cut = entry.path.lastIndexOf('/')
    const parent = cut > 0 ? folders.get(entry.path.slice(0, cut)) : null
    ;(parent ? parent.children : roots).push(node)
    if (node.children) folders.set(node.path, node)
  }
  return roots
}

// 12 levels is the most the API serves. Fewer hides real source folders.
export async function getMachineTree(machineId, project, { maxDepth = 12, signal } = {}) {
  const params = new URLSearchParams({ project, max_depth: String(maxDepth) })
  const data = await request(`${BASE}/${encodeURIComponent(machineId)}/tree?${params.toString()}`, { signal })
  return Array.isArray(data?.children) ? data : { ...data, children: nestEntries(data?.entries || []) }
}

export async function readMachineFile(machineId, project, path, { signal } = {}) {
  const params = new URLSearchParams({ project, path })
  return request(`${BASE}/${encodeURIComponent(machineId)}/file?${params.toString()}`, { signal })
}

export async function writeMachineFile(machineId, { project, path, content, base_version = null }, { signal } = {}) {
  return request(`${BASE}/${encodeURIComponent(machineId)}/file`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, path, content, base_version }),
    signal,
  })
}

const PREVIEW_LEAD = 60
const PREVIEW_CHARS = 200

// The API returns the matching line; the search panel needs the part around
// the match and where in it the match starts.
export function searchPreview(match, query) {
  if (typeof match.preview === 'string') return match
  const text = String(match.text ?? '')
  const at = text.toLowerCase().indexOf(query.toLowerCase())
  const start = Math.max(0, at - PREVIEW_LEAD)
  const preview = text.slice(start, start + PREVIEW_CHARS)
  // A match past the end of a shortened line has nothing to highlight.
  return { path: match.path, line: match.line, column: Math.max(1, at + 1), preview, offset: at < 0 ? preview.length : at - start }
}

export async function searchMachineFiles(machineId, project, q, { maxResults = 50, signal } = {}) {
  const params = new URLSearchParams({ project, q, max_results: String(maxResults) })
  const data = await request(`${BASE}/${encodeURIComponent(machineId)}/search?${params.toString()}`, { signal })
  return { ...data, matches: (data?.matches || []).map(match => searchPreview(match, q)) }
}

// Runs a command and hands over its output as it appears. Aborting the signal
// stops the command.
export async function streamMachineCommand(machineId, { project, command }, { signal, onEvent } = {}) {
  const res = await fetch(`${BASE}/${encodeURIComponent(machineId)}/exec/stream`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, command }),
    signal,
  })
  if (!res.ok) { await answer(res); return }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n')
    rest = lines.pop()
    lines.filter(Boolean).forEach(line => onEvent(JSON.parse(line)))
  }
}

export async function getMachineGitDiff(machineId, project, { signal } = {}) {
  const params = new URLSearchParams({ project })
  return request(`${BASE}/${encodeURIComponent(machineId)}/git-diff?${params.toString()}`, { signal })
}
