import { useEffect, useRef, useState } from 'react'
import { keepDraft, readDraft } from '../lib/taskDrafts'

const GOES_ON = new Set(['review', 'answered']) // the work went well, so your next message can follow

/**
 * What you write while Orvyn works. Queued, it goes out by itself when the work is done. After a plan, a failure or a stop
 * it waits in the message box instead: you may want to say something else then.
 */
export function useNextMessage({ id, active, state, send }) {
  const [text, setText] = useState(() => readDraft(id))
  const [queued, setQueued] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef(send)
  latest.current = send
  const write = value => { setText(value); setError(''); keepDraft(id, value) }

  useEffect(() => {
    if (active) { setText(readDraft(id)); return }
    if (!queued) return
    if (!GOES_ON.has(state)) { setQueued(false); return }
    latest.current(text.trim()).then(() => write(''), failure => setError(failure.message)).finally(() => setQueued(false))
  }, [active])

  return { text, write, queued, setQueued, error, isSending: queued && !active && GOES_ON.has(state) }
}
