import { useEffect, useState } from 'react'

// Syntax colours load with the first code view, not with the app shell.
// Until then, code shows in one colour.
let loaded = null

export function useHighlighter() {
  const [highlight, setHighlight] = useState(() => loaded)
  useEffect(() => {
    if (loaded) return undefined
    let current = true
    void import('./highlight').then(module => {
      loaded = module.highlightCode
      if (current) setHighlight(() => loaded)
    })
    return () => { current = false }
  }, [])
  return highlight
}
