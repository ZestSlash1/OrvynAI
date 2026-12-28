import { useEffect, useLayoutEffect, useRef } from 'react'

const CHOSEN = '[aria-pressed="true"], input:checked'

function chosenIn(group, which) {
  const found = group.querySelector(which)
  return found?.matches('input') ? found.closest('label') : found
}

// Read from the layout, so an animation that is still scaling the page does not disturb it.
function placeIn(group, element) {
  let x = 0, y = 0
  for (let at = element; at && at !== group; at = at.offsetParent) { x += at.offsetLeft; y += at.offsetTop }
  return { x, y }
}

/**
 * The mark behind the chosen one of a few options. It slides to the next choice instead of jumping.
 * Put it inside the group, as its last child; `of` says how to find the chosen one. Until it has found its place, the group keeps its own marking.
 */
export default function SlideMark({ className = '', of = CHOSEN }) {
  const mark = useRef(null)
  const place = () => {
    const element = mark.current
    const group = element?.parentElement
    const chosen = group && chosenIn(group, of)
    if (!chosen?.offsetWidth) { group?.removeAttribute('data-slide'); element?.removeAttribute('data-ready'); return }
    const { x, y } = placeIn(group, chosen)
    Object.assign(element.style, { translate: `${x}px ${y}px`, width: `${chosen.offsetWidth}px`, height: `${chosen.offsetHeight}px` })
    group.setAttribute('data-slide', '')
    if (!element.hasAttribute('data-ready')) { void element.offsetWidth; element.setAttribute('data-ready', '') }
  }
  useLayoutEffect(place) // whatever made the group draw again may have moved the choice
  useEffect(() => {
    const group = mark.current.parentElement
    group.addEventListener('toggle', place, true)
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    sizes?.observe(group)
    for (const child of group.children) if (child !== mark.current) sizes?.observe(child)
    return () => { group.removeEventListener('toggle', place, true); sizes?.disconnect(); group.removeAttribute('data-slide') }
  }, [])
  return <span ref={mark} className={`slide-mark ${className}`.trim()} aria-hidden="true" />
}
