// Which project task is open. The sidebar and the Projects page share it, and it
// stays while you look at something else.
import { useSyncExternalStore } from 'react'

const NOTHING = { id: null, project: null, opened: 0 }
let selection = NOTHING
const listeners = new Set()

function select(next) {
  // `opened` counts, so that choosing the same thing twice still brings it into view.
  selection = { ...NOTHING, ...next, opened: selection.opened + 1 }
  listeners.forEach(listener => listener())
}

export const openTask = id => select({ id })
/** Shows the form for a new task, in this project if one is given. */
export const startTask = (project = null) => select({ project })
export const forgetSelection = () => { selection = NOTHING }

const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener) }
export const useTaskSelection = () => useSyncExternalStore(subscribe, () => selection)
