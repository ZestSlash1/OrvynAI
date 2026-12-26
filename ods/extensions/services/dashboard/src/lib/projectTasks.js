// Project tasks: a model works on a copy of a project, and you decide whether its changes are added.
import { requestJson } from './requestJson'

const URL = '/api/project-tasks'

export const listTasks = async () => (await requestJson(URL)).tasks
export const listTaskProjects = async () => (await requestJson(`${URL}/projects`)).projects || []
export const createProject = async ({ name, address }) => (await requestJson(`${URL}/projects/new`, { name, address })).project
export const describeProject = async ({ project, notes, checks }) => (await requestJson(`${URL}/projects`, { project, notes, checks })).project
export const createTask = async ({ project, prompt, model, planFirst }) => (await requestJson(URL, { project, prompt, model, planFirst })).task
export const readTask = (id, after = 0) => requestJson(`${URL}/${id}?after=${after}`)
export const readTaskChanges = async id => (await requestJson(`${URL}/${id}/changes`)).files || []
export const readTaskFile = (id, path) => requestJson(`${URL}/${id}/file?path=${encodeURIComponent(path)}`)
export const askForMore = async (id, { prompt, model }) => (await requestJson(`${URL}/${id}/ask`, { prompt, model })).task
export const buildPlan = async (id, { plan, model }) => (await requestJson(`${URL}/${id}/build`, { plan, model })).task
export const actOnTask = async (id, action) => (await requestJson(`${URL}/${id}/${action}`, {})).task

const ACTIVE = new Set(['queued', 'preparing', 'waiting', 'working'])
export const isActive = task => ACTIVE.has(task.state)
// Work that is waiting for you: a plan to approve, or changes to look at.
export const awaitsReview = task => !isActive(task) && task.state !== 'added' && (task.files > 0 || task.state === 'planned')

// A plan that was started and has something left to do: a step, or the last look.
export const isPlanUnfinished = task => Boolean(task.plan) && task.state !== 'planned' && task.state !== 'added' && !isActive(task)
  && (task.planSteps.some(step => step.state !== 'done') || (task.turn === 'build' && (task.state === 'failed' || task.state === 'stopped')))

const STEP = /^(\s{0,3}(?:[-*]|\d+[.)])\s+\[[ xX]?\]\s+)(.+?)\s*$/

// A plan to read: each step's title on a line of its own, with how to do it below.
export function readablePlan(plan) {
  const lines = plan.split('\n')
  return lines.map((line, index) => {
    const [, mark, title] = line.match(STEP) || []
    if (!title) return line
    const saysHow = /^\s+[^\s*-]/.test(lines[index + 1] || '')
    return `${mark}${title.includes('**') ? title : `**${title}**`}${saysHow ? '\\' : ''}`
  }).join('\n')
}

// A plan in parts: what it is for, its steps with how to do each one, and what else it says.
export function planParts(plan) {
  const before = [], steps = [], after = []
  for (const line of plan.split('\n')) {
    const title = line.match(STEP)?.[2]
    if (title) steps.push({ title: title.replace(/\*\*|__|`/g, '').replace(/[:.]+$/, ''), how: [] })
    else if (!steps.length) before.push(line)
    else if (after.length || /^\S/.test(line)) after.push(line)
    else steps.at(-1).how.push(line.trim())
  }
  const text = lines => lines.join('\n').trim()
  return { before: text(before).replace(/\**Steps:?\**$/, '').trim(), steps: steps.map(step => ({ ...step, how: text(step.how) })), after: text(after) }
}

// The checks that a task broke, and what to say about all of them in a few words.
export const isBroken = check => check.now === 'failed' && check.before !== 'failed'
export function checksSummary(checks) {
  const ran = checks.filter(check => check.now)
  if (!ran.length) return null
  const broken = ran.filter(isBroken)
  if (broken.length) return { ok: false, text: `${names(broken)} failed`, short: `${names(broken)} failed` }
  const old = ran.filter(check => check.now === 'failed')
  if (old.length) return { ok: true, text: `Nothing new is broken. ${names(old)} failed before this task too`, short: 'Nothing new broken' }
  return { ok: true, text: `${names(ran)} passed`, short: 'Checks passed' }
}
function names(checks) {
  const all = checks.map(check => check.name)
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}

const STATES = {
  queued: 'Waiting its turn', preparing: 'Getting ready', waiting: 'Getting the model ready', working: 'Working', planned: 'Plan ready',
  review: 'Ready to look at', answered: 'Answered', failed: 'Did not finish', stopped: 'Stopped', added: 'Added',
}
export const stateLabel = task => task.state === 'working' && task.turn === 'plan' ? 'Making a plan' : STATES[task.state] || task.state
// What a task that is worked on does now. A plan of one step has nothing to count.
export const noteOf = task => task.note.startsWith('Step 1 of 1: ') ? '' : task.note
// What a task is doing or waiting for, in a few words.
export function taskStatus(task) {
  if (isActive(task)) return noteOf(task) || stateLabel(task)
  return awaitsReview(task) && task.files > 0 ? `${stateLabel(task)}, ${changeSummary(task)}` : stateLabel(task)
}

export function taskTitle(task) {
  const first = task.asked[0].split('\n')[0].trim()
  return first.length > 90 ? `${first.slice(0, 88).trimEnd()}…` : first
}

// Tasks below their projects, the project you used last on top.
export function groupByProject(tasks) {
  const groups = new Map()
  for (const task of tasks) {
    const group = groups.get(task.project) || { id: task.project, name: task.projectName, tasks: [], latest: 0 }
    group.tasks.push(task)
    group.latest = Math.max(group.latest, task.createdAt)
    groups.set(task.project, group)
  }
  return [...groups.values()].sort((a, b) => b.latest - a.latest)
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
