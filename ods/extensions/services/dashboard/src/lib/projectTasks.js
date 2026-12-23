// Project tasks: a model works on a copy of a project, and you decide whether its changes are added.
import { requestJson } from './requestJson'

const URL = '/api/project-tasks'

export const listTasks = async () => (await requestJson(URL)).tasks
export const listTaskProjects = async () => (await requestJson(`${URL}/projects`)).projects || []
export const createTask = async ({ project, prompt, model }) => (await requestJson(URL, { project, prompt, model })).task
export const readTask = (id, after = 0) => requestJson(`${URL}/${id}?after=${after}`)
export const readTaskChanges = async id => (await requestJson(`${URL}/${id}/changes`)).files || []
export const askForMore = async (id, { prompt, model }) => (await requestJson(`${URL}/${id}/ask`, { prompt, model })).task
export const actOnTask = async (id, action) => (await requestJson(`${URL}/${id}/${action}`, {})).task

const ACTIVE = new Set(['queued', 'preparing', 'waiting', 'working'])
export const isActive = task => ACTIVE.has(task.state)
// Work that is waiting for you: there are changes to look at.
export const awaitsReview = task => !isActive(task) && task.state !== 'added' && task.files > 0

const STATES = {
  queued: 'Waiting its turn', preparing: 'Getting ready', waiting: 'Getting the model ready', working: 'Working',
  review: 'Ready to look at', answered: 'Answered', failed: 'Did not finish', stopped: 'Stopped', added: 'Added',
}
export const stateLabel = task => STATES[task.state] || task.state

export function taskTitle(task) {
  const first = task.asked[0].split('\n')[0].trim()
  return first.length > 90 ? `${first.slice(0, 88).trimEnd()}…` : first
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`
export const changeSummary = task => `${plural(task.files, 'file', 'files')} changed`

export function age(seconds, now = Date.now() / 1000) {
  const passed = Math.max(0, Math.round(now - seconds))
  if (passed < 60) return 'just now'
  if (passed < 3600) return `${Math.floor(passed / 60)} min ago`
  if (passed < 86400) return plural(Math.floor(passed / 3600), 'hour ago', 'hours ago')
  return plural(Math.floor(passed / 86400), 'day ago', 'days ago')
}

export function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const VERBS = {
  read: 'Read', edit: 'Edited', write: 'Wrote', patch: 'Edited', apply_patch: 'Edited', bash: 'Ran', grep: 'Searched for', glob: 'Looked for',
  list: 'Listed', webfetch: 'Opened', todowrite: 'Plan', task: 'Asked a helper', skill: 'Used',
}
export const stepVerb = step => VERBS[step.tool] || step.tool

// The turn that is going on, from the last thing you asked.
export function currentTurn(steps) {
  const start = steps.findLastIndex(step => step.kind === 'ask')
  return start < 0 ? steps : steps.slice(start)
}
