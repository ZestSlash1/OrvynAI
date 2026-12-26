// The first line of the coding space, and what is going on in your projects.
import { awaitsReview, isActive, noteOf } from './projectTasks'

const HOURS = [[5, 'Up late'], [12, 'Good morning'], [17, 'Good afternoon'], [23, 'Good evening'], [24, 'Up late']]
const SHOWN = 3

export function greeting(name, hour) {
  const words = HOURS.find(([until]) => hour < until)[1]
  const first = name.trim().split(/\s+/)[0]
  return `${words}${first ? `, ${first}` : ''}${words === 'Up late' ? '?' : ''}`
}

function newsOf(task) {
  const [, number, count] = /^Step (\d+) of (\d+)/.exec(noteOf(task)) || []
  if (isActive(task)) return number ? `is on step ${number} of ${count}` : 'is being worked on'
  if (task.state === 'planned') return 'has a plan for you to read'
  return `has ${task.files} changed ${task.files === 1 ? 'file' : 'files'} for you`
}

// What waits for you or is being worked on, the most urgent first: a project, and what is new there.
export function news(tasks) {
  const now = [...tasks.filter(isActive), ...tasks.filter(awaitsReview)]
  return { items: now.slice(0, SHOWN).map(task => ({ id: task.id, project: task.projectName, text: newsOf(task) })), more: Math.max(0, now.length - SHOWN) }
}
