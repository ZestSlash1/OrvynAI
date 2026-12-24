// What you were writing for a task, kept until it is sent: you may look at another task in between.
const key = name => `orvyn.task-draft.${name}`

export function readDraft(name) {
  try { return (name && globalThis.sessionStorage?.getItem(key(name))) || '' } catch { return '' }
}

export function keepDraft(name, text) {
  if (!name) return
  try {
    if (text) globalThis.sessionStorage?.setItem(key(name), text)
    else globalThis.sessionStorage?.removeItem(key(name))
  } catch { /* Private browsing: the text stays only while the form is open. */ }
}
