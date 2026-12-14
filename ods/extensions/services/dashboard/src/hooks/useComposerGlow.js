import { useCallback, useRef } from 'react'

// Keystrokes keep the composer "typing" this long after the last one; the
// stylesheet then lets the glow energy decay slowly back to rest.
export const TYPING_HOLD_MS = 160

// Drives the composer's RGB rim straight on the DOM: React does not re-render
// for keystrokes or pointer moves. The stylesheet reads:
//   data-typing  - present while keys are arriving
//   data-hover   - present while the pointer is over the composer
//   --glow-x/y   - pointer position, for the highlight that rides the rim
export function attachComposerGlow(root) {
  const view = root.ownerDocument.defaultView
  let typingTimer = null
  function onInput() {
    root.setAttribute('data-typing', '')
    view.clearTimeout(typingTimer)
    typingTimer = view.setTimeout(() => root.removeAttribute('data-typing'), TYPING_HOLD_MS)
  }
  function onPointerMove(event) {
    const rect = root.getBoundingClientRect()
    root.style.setProperty('--glow-x', `${Math.round(event.clientX - rect.left)}px`)
    root.style.setProperty('--glow-y', `${Math.round(event.clientY - rect.top)}px`)
  }
  function onPointerEnter(event) {
    onPointerMove(event)
    root.setAttribute('data-hover', '')
  }
  function onPointerLeave() {
    root.removeAttribute('data-hover')
  }
  root.addEventListener('input', onInput)
  root.addEventListener('pointermove', onPointerMove)
  root.addEventListener('pointerenter', onPointerEnter)
  root.addEventListener('pointerleave', onPointerLeave)
  return () => {
    view.clearTimeout(typingTimer)
    root.removeEventListener('input', onInput)
    root.removeEventListener('pointermove', onPointerMove)
    root.removeEventListener('pointerenter', onPointerEnter)
    root.removeEventListener('pointerleave', onPointerLeave)
    root.removeAttribute('data-typing')
    root.removeAttribute('data-hover')
  }
}

// Callback ref, so the glow follows the composer node even if it remounts.
export function useComposerGlow() {
  const detach = useRef(null)
  return useCallback(node => {
    detach.current?.()
    detach.current = node ? attachComposerGlow(node) : null
  }, [])
}

export function composerGlowState({ over, working, available }) {
  if (over) return 'error'
  if (working) return 'working'
  return available ? 'ready' : 'offline'
}
