const SURE_AFTER_MS = 5000

/** How long an upload still takes, once it has run long enough to tell. */
export function timeLeft({ startedAt, doneBytes, totalBytes }, now = Date.now()) {
  const passed = now - startedAt
  if (!startedAt || passed < SURE_AFTER_MS || !doneBytes || doneBytes >= totalBytes) return ''
  const minutes = Math.ceil((totalBytes - doneBytes) / doneBytes * passed / 60000)
  if (minutes < 60) return `about ${minutes} min left`
  const hours = Math.round(minutes / 60)
  return `about ${hours} ${hours === 1 ? 'hour' : 'hours'} left`
}
