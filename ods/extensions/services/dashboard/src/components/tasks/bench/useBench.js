import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { setCodingSpace, useCodingSpace } from '../../../lib/codingSpace'

// What the conversation can bring up beside it. Null where there is no side panel.
export const BenchContext = createContext(null)
export const useBenchActions = () => useContext(BenchContext)

/**
 * The side panel of one task: whether it is open, its page, and what its screen shows.
 * `subject` is a step, a file or a piece of code that you chose. Without one, the screen follows the work.
 */
export function useBench({ active, hasWork, hasChanges, narrow }) {
  const space = useCodingSpace()
  const [sheet, setSheet] = useState(false) // on a small screen it covers everything, so it only opens when you ask
  // Where nothing was done, such as a plan to read or an answer, the conversation has all the room until you open it.
  const worthIt = active || hasWork
  const [wanted, setWanted] = useState(worthIt)
  useEffect(() => { if (worthIt) setWanted(true) }, [worthIt])
  const [page, setPage] = useState(active || !hasChanges ? 'work' : 'changes')
  const [subject, setSubject] = useState(null)
  const [focus, setFocus] = useState(null)
  const [playing, setPlaying] = useState(false)
  const open = narrow ? sheet : space.bench && wanted

  const setOpen = useCallback(value => {
    if (narrow) { setSheet(value); return }
    setWanted(true)
    setCodingSpace({ bench: value })
  }, [narrow])
  const turnTo = useCallback(next => {
    setOpen(true)
    setPage(next)
    setPlaying(false)
  }, [setOpen])

  // New work begins: watch it. It is done while you follow it: what came of it is next. What you chose to look at stays.
  const following = useRef(null)
  following.current = page === 'work' && !subject
  const before = useRef(active)
  useEffect(() => {
    if (!before.current && active) { setPage('work'); setSubject(null) }
    if (before.current && !active && hasChanges && following.current) setPage('changes')
    before.current = active
  }, [active, hasChanges])

  const actions = useMemo(() => {
    const show = about => { turnTo('work'); setSubject(about) }
    return {
      showStep: index => show({ step: index }),
      showFile: path => show({ path }),
      showCode: (text, language) => show({ text, language }),
      showWork: () => show(null),
      showChanges: path => { turnTo('changes'); setFocus(path ? { path, nonce: Date.now() } : null) },
      showChecks: () => turnTo('checks'),
    }
  }, [turnTo])

  // The step that you chose to look at. The conversation marks it.
  const shown = open && page === 'work' ? subject?.step : undefined
  return { open, setOpen, page, turnTo, subject, setSubject, shown, focus, playing, setPlaying, actions }
}
