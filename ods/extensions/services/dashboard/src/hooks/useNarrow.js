import { useEffect, useState } from 'react'

const NARROW = 860 // px. With less room, the side panel covers the conversation instead of standing beside it

// Whether an element has little room: the sidebar and other panels take some of the window. Give it the returned ref.
export function useNarrow(limit = NARROW) {
  const [element, setElement] = useState(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setNarrow(entry.contentRect.width < limit) }) // 0 while it is hidden
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, limit])
  return [narrow, setElement]
}
