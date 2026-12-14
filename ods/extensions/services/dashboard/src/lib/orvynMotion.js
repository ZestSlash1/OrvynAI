// Orvyn motion: every press on a control answers with a spring scale and a
// ripple, and panels can play an exit before the route removes them.
//
// Ripples live in a fixed layer appended to <body> (or the open dialog), never
// inside React-owned nodes, so components and their tests see unchanged DOM.

const PRESSABLE = 'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="radio"], [role="treeitem"], [role="option"], [role="switch"]'
// Text fields keep native caret behaviour; resize handles must not jitter.
const NOT_PRESSABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="separator"], [data-no-press]'
const RIPPLE_LIFETIME_MS = 700
const SPRING = 'cubic-bezier(.34,1.56,.64,1)'

export function prefersReducedMotion(view = globalThis) {
  return Boolean(view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

export function pressTarget(target) {
  if (!target?.closest) return null
  if (target.closest(NOT_PRESSABLE)) return null
  const element = target.closest(PRESSABLE)
  if (!element || element.matches(':disabled, [aria-disabled="true"]')) return null
  return element
}

// Bigger surfaces shrink less, so every press moves an edge by a few pixels.
export function pressScale(width, height) {
  const size = Math.max(width, height, 1)
  return 1 - Math.min(0.05, 5 / size)
}

// A light control (the Send button) gets a dark ripple; everything else a light one.
export function rippleTone(backgroundColor) {
  const channels = String(backgroundColor).match(/[\d.]+/g)?.map(Number) || []
  if (channels.length < 3) return 'light'
  const [red, green, blue, alpha = 1] = channels
  if (alpha < 0.5) return 'light'
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255
  return luminance > 0.6 ? 'dark' : 'light'
}

export function spawnRipple(element, clientX, clientY) {
  const doc = element.ownerDocument
  const rect = element.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const style = doc.defaultView.getComputedStyle(element)
  const x = clientX - rect.left
  const y = clientY - rect.top
  const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y))
  const layer = doc.createElement('span')
  layer.className = 'orvyn-ripple-layer'
  layer.dataset.tone = rippleTone(style.backgroundColor)
  layer.setAttribute('aria-hidden', 'true')
  Object.assign(layer.style, {
    left: `${rect.left}px`, top: `${rect.top}px`,
    width: `${rect.width}px`, height: `${rect.height}px`,
    borderRadius: style.borderRadius,
  })
  const wave = doc.createElement('span')
  wave.className = 'orvyn-ripple-wave'
  Object.assign(wave.style, {
    left: `${x - radius}px`, top: `${y - radius}px`,
    width: `${radius * 2}px`, height: `${radius * 2}px`,
  })
  layer.append(wave)
  ;(element.closest('dialog[open]') || doc.body).append(layer)
  doc.defaultView.setTimeout(() => layer.remove(), RIPPLE_LIFETIME_MS)
  return layer
}

export function installPressFeedback(doc = document) {
  const view = doc.defaultView
  const pressed = new Map()

  function pressDown(element) {
    if (typeof element.animate !== 'function' || pressed.has(element)) return
    const { width, height } = element.getBoundingClientRect()
    const scale = pressScale(width, height)
    const animation = element.animate([{ scale: '1' }, { scale: String(scale) }], { duration: 120, easing: 'cubic-bezier(.2,0,0,1)', fill: 'forwards' })
    pressed.set(element, { animation, scale })
  }

  function releaseAll() {
    for (const [element, { animation, scale }] of pressed) {
      animation.cancel()
      element.animate([{ scale: String(scale) }, { scale: '1.025', offset: 0.45 }, { scale: '1' }], { duration: 460, easing: SPRING })
    }
    pressed.clear()
  }

  function onPointerDown(event) {
    if (event.button !== 0 || prefersReducedMotion(view)) return
    const element = pressTarget(event.target)
    if (!element) return
    pressDown(element)
    spawnRipple(element, event.clientX, event.clientY)
  }

  function onKeyDown(event) {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ') || prefersReducedMotion(view)) return
    const element = pressTarget(event.target)
    if (!element) return
    pressDown(element)
    const rect = element.getBoundingClientRect()
    spawnRipple(element, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  doc.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
  doc.addEventListener('pointerup', releaseAll, { capture: true, passive: true })
  doc.addEventListener('pointercancel', releaseAll, { capture: true, passive: true })
  doc.addEventListener('keydown', onKeyDown, { capture: true })
  doc.addEventListener('keyup', releaseAll, { capture: true })
  view.addEventListener('blur', releaseAll)
  return () => {
    doc.removeEventListener('pointerdown', onPointerDown, { capture: true })
    doc.removeEventListener('pointerup', releaseAll, { capture: true })
    doc.removeEventListener('pointercancel', releaseAll, { capture: true })
    doc.removeEventListener('keydown', onKeyDown, { capture: true })
    doc.removeEventListener('keyup', releaseAll, { capture: true })
    view.removeEventListener('blur', releaseAll)
    releaseAll()
  }
}

export const PANEL_EXIT = {
  keyframes: [
    { opacity: 1, translate: '0 0', filter: 'blur(0)' },
    { opacity: 0, translate: '36px 0', filter: 'blur(6px)' },
  ],
  timing: { duration: 240, easing: 'cubic-bezier(.4,0,1,1)' },
}

// Returns the running exit, or null when the element cannot animate (tests,
// older browsers) or the person asked for reduced motion: callers then close
// immediately, exactly as before.
export function playExit(element, { keyframes, timing }) {
  if (typeof element?.animate !== 'function') return null
  if (prefersReducedMotion(element.ownerDocument.defaultView)) return null
  return element.animate(keyframes, { ...timing, fill: 'forwards' })
}
