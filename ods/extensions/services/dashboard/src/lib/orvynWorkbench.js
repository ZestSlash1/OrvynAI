// Shared state and pure helpers for the Orvyn coding workbench.
//
// The chat (pages/Pixel.jsx), the composer's project picker
// (components/PortalWorkspaceUpload.jsx) and the workbench panes are separate
// React trees, so they talk through window events. Each publisher also keeps
// the last value, so a pane that mounts later starts from the current state.

export const ACTIVE_PROJECT_KEY = 'orvyn.active-project.v1'
export const WORKBENCH_MODE_KEY = 'orvyn.workbench-mode.v1'
export const ACTIVE_PROJECT_EVENT = 'orvyn:active-project'
export const PROJECTS_CHANGED_EVENT = 'orvyn:projects-changed'
export const WORKBENCH_COMPOSER_INSERT = 'orvyn:composer-insert'
export const AGENT_ACTIVITY_EVENT = 'orvyn:agent-activity'
export const WORKBENCH_RUNTIME_EVENT = 'orvyn:runtime'
export const WORKBENCH_COMMAND_EVENT = 'orvyn:workbench-command'
export const WORKBENCH_FILES_EVENT = 'orvyn:workbench-files'
export const CONVERSATION_CONTEXT_EVENT = 'orvyn:conversation-context'

export const WORKBENCH_MODES = ['split', 'chat', 'code']

function emit(name, detail) {
  globalThis.dispatchEvent?.(new CustomEvent(name, { detail }))
}

// --- Active project -------------------------------------------------------

export function getActiveProject() {
  try { return globalThis.localStorage?.getItem(ACTIVE_PROJECT_KEY) || '' } catch { return '' }
}

export function setActiveProject(name) {
  const value = name || ''
  try {
    if (value) globalThis.localStorage?.setItem(ACTIVE_PROJECT_KEY, value)
    else globalThis.localStorage?.removeItem(ACTIVE_PROJECT_KEY)
  } catch { /* Private windows keep the choice for this page only. */ }
  emit(ACTIVE_PROJECT_EVENT, value)
}

export function announceProjectsChanged() { emit(PROJECTS_CHANGED_EVENT, null) }

// --- Chat bridge ------------------------------------------------------------

let agentActive = false
let runtime = { model: '', context: '', status: 'loading' }
let projectFiles = { project: '', files: [] }

export function publishAgentActivity(active) {
  if (agentActive === active) return
  agentActive = active
  emit(AGENT_ACTIVITY_EVENT, active)
}
export function currentAgentActivity() { return agentActive }

export function publishWorkbenchRuntime(next) {
  runtime = { model: next?.model || '', context: next?.context || '', status: next?.status || 'loading' }
  emit(WORKBENCH_RUNTIME_EVENT, runtime)
}
export function currentWorkbenchRuntime() { return runtime }

// The explorer publishes the active project's file list so the ⌘K palette
// can open files without fetching the tree itself.
export function publishProjectFiles(project, files) {
  projectFiles = { project, files }
  emit(WORKBENCH_FILES_EVENT, projectFiles)
}
export function currentProjectFiles() { return projectFiles }

let conversationContext = { machineId: null, projectId: null }
export function publishConversationContext(next) {
  conversationContext = {
    machineId: next?.machineId || null,
    projectId: next?.projectId || null,
  }
  emit(CONVERSATION_CONTEXT_EVENT, conversationContext)
}
export function currentConversationContext() { return conversationContext }

export function askComposer(text) { emit(WORKBENCH_COMPOSER_INSERT, { text }) }
export function runWorkbenchCommand(command, payload = null) { emit(WORKBENCH_COMMAND_EVENT, { command, payload }) }

// --- Files and languages -----------------------------------------------------

const LANGUAGE_BY_EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json', webmanifest: 'json',
  css: 'css', scss: 'scss', less: 'less',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', vue: 'xml',
  md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  py: 'python', pyi: 'python',
  sh: 'bash', bash: 'bash', zsh: 'bash',
  yml: 'yaml', yaml: 'yaml',
  toml: 'ini', ini: 'ini', cfg: 'ini', conf: 'nginx',
  swift: 'swift', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp',
  php: 'php', rb: 'ruby', sql: 'sql', diff: 'diff', patch: 'diff',
  ps1: 'powershell', lua: 'lua', dart: 'dart', r: 'r',
}
const LANGUAGE_BY_NAME = {
  dockerfile: 'dockerfile', makefile: 'makefile', 'nginx.conf': 'nginx',
  '.env': 'bash', '.bashrc': 'bash', '.zshrc': 'bash', '.gitignore': 'bash',
}

export function fileExtension(path) {
  const name = String(path || '').split('/').pop() || ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function languageForPath(path) {
  const name = (String(path || '').split('/').pop() || '').toLowerCase()
  if (LANGUAGE_BY_NAME[name]) return LANGUAGE_BY_NAME[name]
  if (name.startsWith('dockerfile')) return 'dockerfile'
  if (name.startsWith('.env')) return 'bash'
  return LANGUAGE_BY_EXT[fileExtension(name)] || ''
}

export const LANGUAGE_LABELS = {
  javascript: 'JavaScript', typescript: 'TypeScript', json: 'JSON', css: 'CSS', scss: 'SCSS', less: 'Less',
  xml: 'HTML / XML', markdown: 'Markdown', python: 'Python', bash: 'Shell', yaml: 'YAML', ini: 'TOML / INI',
  nginx: 'Nginx', swift: 'Swift', go: 'Go', rust: 'Rust', java: 'Java', kotlin: 'Kotlin', c: 'C', cpp: 'C++',
  csharp: 'C#', php: 'PHP', ruby: 'Ruby', sql: 'SQL', diff: 'Diff', powershell: 'PowerShell', lua: 'Lua',
  dart: 'Dart', r: 'R', dockerfile: 'Dockerfile', makefile: 'Makefile',
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

// --- Tree helpers ------------------------------------------------------------

export function flattenTree(nodes, out = []) {
  for (const node of nodes || []) {
    if (node.type === 'dir') flattenTree(node.children, out)
    else out.push(node)
  }
  return out
}

export function versionMap(nodes) {
  return new Map(flattenTree(nodes).map(node => [node.path, node.version]))
}

// Paths that are new or changed between two snapshots of one project.
export function changedPaths(previous, next) {
  const changed = []
  for (const [path, version] of next) {
    if (previous.get(path) !== version) changed.push(path)
  }
  return changed
}

export function parentFolders(path) {
  const parts = String(path || '').split('/')
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

export function filterTree(nodes, query) {
  const needle = query.trim().toLowerCase()
  if (!needle) return nodes
  const walk = list => list.flatMap(node => {
    if (node.type === 'dir') {
      const children = walk(node.children || [])
      return children.length || node.name.toLowerCase().includes(needle) ? [{ ...node, children }] : []
    }
    return node.path.toLowerCase().includes(needle) ? [node] : []
  })
  return walk(nodes || [])
}

// --- Formatting and diff -------------------------------------------------------

// A dependency-free "Format": JSON is pretty-printed; other text has
// trailing whitespace trimmed and ends with exactly one newline.
export function formatDocument(content, path) {
  if (languageForPath(path) === 'json') {
    return `${JSON.stringify(JSON.parse(content), null, 2)}\n`
  }
  const trimmed = content.split('\n').map(line => line.replace(/[ \t]+$/, '')).join('\n')
  return `${trimmed.replace(/\n+$/, '')}\n`
}

export const DIFF_LINE_LIMIT = 4000

// Line diff by longest common subsequence. Returns null for inputs too large
// to diff in the browser; callers show a size note instead.
export function lineDiff(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  if (a.length > DIFF_LINE_LIMIT || b.length > DIFF_LINE_LIMIT) return null
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1 }
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const rows = midA.length + 1
  const cols = midB.length + 1
  const table = new Uint32Array(rows * cols)
  for (let i = midA.length - 1; i >= 0; i -= 1) {
    for (let j = midB.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] = midA[i] === midB[j]
        ? table[(i + 1) * cols + j + 1] + 1
        : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1])
    }
  }
  const out = []
  for (let k = 0; k < start; k += 1) out.push({ type: 'same', text: a[k], left: k + 1, right: k + 1 })
  let i = 0
  let j = 0
  while (i < midA.length || j < midB.length) {
    if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
      out.push({ type: 'same', text: midA[i], left: start + i + 1, right: start + j + 1 }); i += 1; j += 1
    } else if (j < midB.length && (i >= midA.length || table[i * cols + j + 1] >= table[(i + 1) * cols + j])) {
      out.push({ type: 'add', text: midB[j], left: null, right: start + j + 1 }); j += 1
    } else {
      out.push({ type: 'remove', text: midA[i], left: start + i + 1, right: null }); i += 1
    }
  }
  for (let k = endA; k < a.length; k += 1) out.push({ type: 'same', text: a[k], left: k + 1, right: endB + (k - endA) + 1 })
  return out
}

export function diffStats(rows) {
  return (rows || []).reduce((acc, row) => {
    if (row.type === 'add') acc.added += 1
    if (row.type === 'remove') acc.removed += 1
    return acc
  }, { added: 0, removed: 0 })
}

export function storedWorkbenchMode() {
  try {
    const value = globalThis.localStorage?.getItem(WORKBENCH_MODE_KEY)
    // Code-only is never restored: the app always opens with the chat next to the code.
    return value === 'chat' ? value : 'split'
  } catch { return 'split' }
}

export function storeWorkbenchMode(mode) {
  try { globalThis.localStorage?.setItem(WORKBENCH_MODE_KEY, mode) } catch { /* Session-only preference. */ }
}
