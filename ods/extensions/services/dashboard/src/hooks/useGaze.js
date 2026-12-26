import { useEffect } from 'react'
import { prefersReducedMotion } from '../lib/orvynMotion'

const FAR = 420 // px. From here on the eyes look as far as they can

// Orvyn looks at your pointer. The eyes read --look-x and --look-y, from -1 to 1.
export function useGaze(ref) {
  useEffect(() => {
    const orb = ref.current?.querySelector('.orvyn-orb')
    if (!orb || prefersReducedMotion() || globalThis.matchMedia?.('(pointer: coarse)').matches) return undefined
    let frame = 0
    const look = event => {
      if (frame || event.pointerType === 'touch') return
      frame = requestAnimationFrame(() => {
        frame = 0
        const box = orb.getBoundingClientRect()
        const reach = distance => Math.max(-1, Math.min(1, distance / FAR)).toFixed(3)
        orb.style.setProperty('--look-x', reach(event.clientX - box.left - box.width / 2))
        orb.style.setProperty('--look-y', reach(event.clientY - box.top - box.height / 2))
      })
    }
    window.addEventListener('pointermove', look, { passive: true })
    return () => { window.removeEventListener('pointermove', look); cancelAnimationFrame(frame) }
  }, [ref])
}
