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

export async function getMachineTree(machineId, project, { maxDepth = 4, signal } = {}) {
  const params = new URLSearchParams({ project, max_depth: String(maxDepth) })
  return request(`${BASE}/${encodeURIComponent(machineId)}/tree?${params.toString()}`, { signal })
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

export async function searchMachineFiles(machineId, project, q, { maxResults = 50, signal } = {}) {
  const params = new URLSearchParams({ project, q, max_results: String(maxResults) })
  return request(`${BASE}/${encodeURIComponent(machineId)}/search?${params.toString()}`, { signal })
}

export async function execMachineCommand(machineId, { project, command, timeout_sec = 60 }, { signal } = {}) {
  return request(`${BASE}/${encodeURIComponent(machineId)}/exec`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, command, timeout_sec }),
    signal,
  })
}

export async function getMachineGitDiff(machineId, project, { signal } = {}) {
  const params = new URLSearchParams({ project })
  return request(`${BASE}/${encodeURIComponent(machineId)}/git-diff?${params.toString()}`, { signal })
}
