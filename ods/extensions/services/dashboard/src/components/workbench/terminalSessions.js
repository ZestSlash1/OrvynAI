import { useCallback, useSyncExternalStore } from 'react'
import { streamMachineCommand } from '../../lib/machinesApi'

// One session per project, kept while this page is open. Closing the panel or
// moving it to another pane never loses output or a command that is running.
const EMPTY = { entries: [], history: [], running: false, stop: null, folder: '', root: '' }
const sessions = new Map()
const listeners = new Set()
let counter = 0
// A command can print forever: keep the end of it, and draw a few times a second.
const KEPT_CHARS = 200_000
const DRAW_MS = 60

function update(key, change) {
  const current = sessions.get(key) || EMPTY
  sessions.set(key, { ...current, ...change(current) })
  listeners.forEach(listener => listener())
}
function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function forgetTerminalSessions() { sessions.clear() }

const quote = value => `'${value.replaceAll("'", `'\\''`)}'`
const CHANGE_FOLDER = /^cd(?:\s+([^;&|<>]+))?$/

// The server starts every command in the project folder, so remember where
// "cd" went and go there first.
function planCommand(command, folder) {
  const enter = folder ? `cd ${quote(folder)} && ` : ''
  const change = CHANGE_FOLDER.exec(command)
  if (!change) return { run: enter + command, change: false }
  return { run: change[1] ? `pwd && ${enter}cd ${change[1].trim()} && pwd` : 'pwd && pwd', change: true }
}

// Output in the order it arrived, as runs of the same stream.
export function addOutput({ output, cut }, stream, text) {
  const last = output.at(-1)
  const next = last?.stream === stream ? [...output.slice(0, -1), { stream, text: last.text + text }] : [...output, { stream, text }]
  let extra = next.reduce((total, part) => total + part.text.length, 0) - KEPT_CHARS
  if (extra <= 0) return { output: next, cut }
  while (extra >= next[0].text.length) extra -= next.shift().text.length
  next[0] = { ...next[0], text: next[0].text.slice(extra) }
  return { output: next, cut: true }
}

async function run(key, machineId, projectId, command) {
  counter += 1
  const id = `term-${counter}`
  const startedAt = Date.now()
  const plan = planCommand(command, (sessions.get(key) || EMPTY).folder)
  const controller = new AbortController()
  let shown = { output: [], cut: false }
  let exitCode = null
  let drawing = null
  update(key, session => ({
    running: true,
    history: session.history.at(-1) === command ? session.history : [...session.history, command],
    entries: [...session.entries, { id, command, pending: true, ...shown, exitCode: null, error: '', seconds: null }],
  }))
  // Clearing the log while a command runs also drops its later output.
  const show = change => update(key, session => ({ entries: session.entries.map(entry => entry.id === id ? { ...entry, ...shown, ...change } : entry) }))
  const finish = result => {
    clearTimeout(drawing)
    show({ pending: false, seconds: (Date.now() - startedAt) / 1000, ...result })
    update(key, () => ({ running: false, stop: null }))
  }
  const onEvent = event => {
    if (event.type === 'start' && event.stoppable) update(key, () => ({ stop: () => controller.abort() }))
    if (event.type === 'exit') exitCode = event.exit_code
    if (event.type === 'error') throw new Error(event.detail)
    if (event.type !== 'output') return
    shown = addOutput(shown, event.stream, event.text)
    if (!plan.change) drawing ??= setTimeout(() => { drawing = null; show() }, DRAW_MS)
  }
  try {
    await streamMachineCommand(machineId, { project: projectId, command: plan.run }, { signal: controller.signal, onEvent })
    if (exitCode === null) throw new Error('The connection closed before the command finished.')
    if (plan.change) {
      const stdout = shown.output.filter(part => part.stream === 'stdout').map(part => part.text).join('')
      if (exitCode === 0) {
        const [root, folder] = stdout.trim().split('\n')
        update(key, () => ({ root, folder: folder === root ? '' : folder }))
      }
      shown = { ...shown, output: shown.output.filter(part => part.stream === 'stderr') }
    }
    finish({ exitCode })
  } catch (error) {
    if (controller.signal.aborted) { finish({ stopped: true }); return }
    finish({ exitCode: Number.isInteger(error?.status) && error.status > 0 ? error.status : 1, error: error?.message || 'The command could not be run' })
  }
}

export function useTerminalSession(machineId, projectId) {
  const key = `${machineId || ''}:${projectId || ''}`
  const read = useCallback(() => sessions.get(key) || EMPTY, [key])
  const session = useSyncExternalStore(subscribe, read, read)
  const inside = session.folder.startsWith(`${session.root}/`)
  return {
    ...session,
    place: inside ? session.folder.slice(session.root.length + 1) : session.folder,
    run: useCallback(command => run(key, machineId, projectId, command), [key, machineId, projectId]),
    clear: useCallback(() => update(key, () => ({ entries: [] })), [key]),
  }
}
