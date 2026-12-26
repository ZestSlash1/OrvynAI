import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

const AT_END = 60 // px. This near to the end counts as being there
const AWAY = 260
const SETTLES_MS = 4000 // after the work ends, its last words still arrive
const HOLD_MS = 400
const TOP = 22 // px. Above what is brought into view, where the page fades out

const itemsIn = box => [...box.querySelectorAll('[data-step]')]
const leftBelow = box => box.scrollHeight - box.scrollTop - box.clientHeight

// The step at the top of what you are reading, and how far it is from the edge.
function placeIn(box) {
  const edge = box.getBoundingClientRect().top
  const item = itemsIn(box).find(element => element.getBoundingClientRect().bottom > edge + 8)
  return item ? { step: Number(item.dataset.step), top: item.getBoundingClientRect().top - edge } : null
}

// Scrolls only the conversation. The browser's own way to bring something into view moves the page around it too.
const bringTo = (box, item, top) => { box.scrollTop += item.getBoundingClientRect().top - box.getBoundingClientRect().top - top }

function returnTo(box, place) {
  const item = itemsIn(box).filter(element => Number(element.dataset.step) <= place.step).at(-1)
  if (item) bringTo(box, item, place.top)
}

/**
 * Keeps your place in a conversation. While you are at its end, it follows the work. When its `layout` changes, what you
 * were reading stays where it was on the screen.
 */
export function useReadingPlace({ active, layout }) {
  const ref = useRef(null)
  const following = useRef(true)
  const place = useRef(null)
  const holdUntil = useRef(0)
  const endedAt = useRef(0)
  const frame = useRef(0)
  const [away, setAway] = useState(false)

  const look = useCallback(() => {
    frame.current = 0
    if (!ref.current) return
    const left = leftBelow(ref.current)
    following.current = left < AT_END
    setAway(left > AWAY)
    place.current = placeIn(ref.current)
  }, [])
  const onScroll = useCallback(() => { frame.current ||= requestAnimationFrame(look) }, [look])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const toEnd = useCallback(() => {
    following.current = true
    setAway(false)
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [])

  // A finished task opens where its last answer begins, and one that is worked on at its end.
  useLayoutEffect(() => {
    toEnd()
    const last = ref.current.querySelector('.thread-turn:last-child')
    if (!active && last) bringTo(ref.current, last, TOP)
    look()
  }, [])

  useEffect(() => { if (!active) endedAt.current = Date.now() }, [active])

  // What arrives makes the conversation longer, and it follows. For everything else that changes its size, such as a wider
  // panel, larger text or something you unfold, what you were reading stays in its place.
  useEffect(() => {
    const box = ref.current
    const hold = event => { if (event.target.closest?.('[aria-expanded]')) holdUntil.current = Date.now() + HOLD_MS }
    const grown = () => {
      const isLive = active || Date.now() - endedAt.current < SETTLES_MS
      if (following.current && isLive && Date.now() > holdUntil.current) { box.scrollTop = box.scrollHeight; return }
      if (place.current) returnTo(box, place.current)
      look()
    }
    box.addEventListener('click', hold, true)
    if (typeof ResizeObserver === 'undefined') return () => box.removeEventListener('click', hold, true)
    const observer = new ResizeObserver(grown)
    observer.observe(box.firstElementChild)
    observer.observe(box)
    return () => { box.removeEventListener('click', hold, true); observer.disconnect() }
  }, [active, look])

  useLayoutEffect(() => {
    if (following.current) ref.current.scrollTop = ref.current.scrollHeight
    else if (place.current) returnTo(ref.current, place.current)
  }, [layout])

  return { ref, onScroll, away, toEnd }
}
