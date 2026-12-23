// What you typed in a file and have not saved yet: { content, version }, where
// version is the one on disk you started from. Kept when you look at another
// chat or project, and when the page reloads.
const PREFIX = 'orvyn.unsaved-edit.v1:'
// Also in memory, for when the browser's storage is full or switched off.
const edits = new Map()

function store(file, edit) {
  try {
    globalThis.localStorage.setItem(PREFIX + file, JSON.stringify(edit))
    return true
  } catch { return false /* Full or switched off: hasUnstoredEdits() then warns before leaving. */ }
}

export function keepEdit(file, { content, version }) {
  const before = edits.get(file)
  if (before?.content === content && before.version === version) return
  edits.set(file, { content, version, stored: store(file, { content, version }) })
}

export function dropEdit(file) {
  edits.delete(file)
  try { globalThis.localStorage.removeItem(PREFIX + file) } catch { /* Nothing was stored. */ }
}

export function unsavedEdit(file) {
  if (edits.has(file)) return edits.get(file)
  try {
    const edit = JSON.parse(globalThis.localStorage.getItem(PREFIX + file))
    return typeof edit?.content === 'string' ? edit : null
  } catch { return null /* Unreadable or switched off: the file opens as it is on disk. */ }
}

export const hasUnstoredEdits = () => [...edits.values()].some(edit => !edit.stored)
// For tests: a reload keeps only what the browser stored.
export const forgetEditsInMemory = () => edits.clear()
