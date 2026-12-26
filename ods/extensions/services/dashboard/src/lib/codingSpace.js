// How you like the coding space: how much the conversation tells, and what stands beside it. Kept in this browser.
import { useSyncExternalStore } from 'react'

export const CODING_SPACE_KEY = 'orvyn.coding-space.v1'
export const VIEWS = [
  { id: 'focus', label: 'Focus', hint: 'Only what you asked for, and what came of it' },
  { id: 'normal', label: 'Normal', hint: 'What Orvyn says, with its work in a few words' },
  { id: 'verbose', label: 'Verbose', hint: 'Every step, with its thoughts and its output' },
]
const USUAL = { view: 'normal', bench: true, list: true, width: null }

export function cleanCodingSpace(value) {
  return {
    view: VIEWS.some(item => item.id === value?.view) ? value.view : USUAL.view,
    bench: value?.bench !== false,
    list: value?.list !== false,
    width: Number.isFinite(value?.width) ? value.width : USUAL.width, // of the side panel. Until you change it, it follows the window
  }
}

function read() {
  try { return cleanCodingSpace(JSON.parse(localStorage.getItem(CODING_SPACE_KEY) || '{}')) } catch { return USUAL }
}

let current = read()
const listeners = new Set()

export function setCodingSpace(change) {
  current = cleanCodingSpace({ ...current, ...change })
  try { localStorage.setItem(CODING_SPACE_KEY, JSON.stringify(current)) } catch { /* Kept for this visit only. */ }
  listeners.forEach(listener => listener())
}
export const nextView = view => VIEWS[(VIEWS.findIndex(item => item.id === view) + 1) % VIEWS.length].id
export const showNextView = () => setCodingSpace({ view: nextView(current.view) })

const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener) }
const snapshot = () => current
export const useCodingSpace = () => useSyncExternalStore(subscribe, snapshot, snapshot)
