import { useEffect, useRef } from 'react'

// The browser tab says when Orvyn is working and, if you were elsewhere, how it
// ended, so a long task can be left alone.
const NAME = 'Orvyn'
const ENDINGS = { done: 'Done', stopped: 'Stopped', question: 'Has a question' }

export function useWorkTitle(working, ending) {
  const wasWorking = useRef(false)
  useEffect(() => {
    const finished = wasWorking.current && !working
    wasWorking.current = working
    if (working) { document.title = `Working – ${NAME}`; return undefined }
    if (!finished || !document.hidden) { document.title = NAME; return undefined }
    document.title = `${ENDINGS[ending] || 'Needs a look'} – ${NAME}`
    const seen = () => { if (!document.hidden) document.title = NAME }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
    // How it ended is read once, at the moment it ends.
  }, [working])
  useEffect(() => () => { document.title = NAME }, [])
}
