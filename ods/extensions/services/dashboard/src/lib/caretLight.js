// A small lamp that stays under the word you are writing.
// The browser does not say where the cursor of a text field is, so the text is
// laid out once more in a hidden copy with the same type, and measured there.
const COPIED = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantNumeric', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']
// Laying out a very long draft on every key would make typing slow.
export const LONGEST_MEASURED = 6000

let mirror = null
function mirrorIn(doc) {
  if (mirror?.ownerDocument !== doc || !mirror.isConnected) {
    mirror = doc.createElement('div')
    mirror.setAttribute('aria-hidden', 'true')
    mirror.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:break-word;contain:layout style'
    doc.body.append(mirror)
  }
  return mirror
}

/** Where the cursor stands, measured from the top left of the field: its x, and the foot of its line. */
export function caretPoint(field) {
  const doc = field.ownerDocument
  const type = doc.defaultView.getComputedStyle(field)
  const copy = mirrorIn(doc)
  for (const name of COPIED) copy.style[name] = type[name]
  copy.style.width = `${field.clientWidth}px`
  const at = field.selectionEnd
  const mark = doc.createElement('span')
  mark.textContent = '\u200b'
  // The rest of the word decides whether it still fits on this line.
  copy.replaceChildren(field.value.slice(0, at), mark, field.value.slice(at).match(/^\S*/)[0])
  const point = { x: mark.offsetLeft - field.scrollLeft, foot: mark.offsetTop + mark.offsetHeight - field.scrollTop }
  copy.replaceChildren() // nobody's words stay behind in the page
  return point
}

/** Keeps `light` at the cursor of whichever text field in the same box is being written in. Returns the way to stop. */
export function followCaret(light) {
  const box = light.parentElement
  const doc = light.ownerDocument
  const view = doc.defaultView
  let frame = 0

  function place() {
    frame = 0
    const field = doc.activeElement
    const isWriting = field?.matches?.('textarea') && box.contains(field) && field.value.length <= LONGEST_MEASURED
    if (!isWriting) { light.removeAttribute('data-on'); return }
    const { x, foot } = caretPoint(field)
    const inner = field.getBoundingClientRect()
    const outer = box.getBoundingClientRect()
    const isOutside = foot < 0 || foot > field.clientHeight + 2
    if (isOutside) { light.removeAttribute('data-on'); return }
    // It appears where the cursor is, and glides only from there on.
    if (!light.hasAttribute('data-on')) light.setAttribute('data-jump', '')
    light.style.setProperty('--caret-x', `${Math.round(inner.left - outer.left + x)}px`)
    light.style.setProperty('--caret-y', `${Math.round(inner.top - outer.top + foot)}px`)
    if (light.hasAttribute('data-jump')) { void light.offsetWidth; light.removeAttribute('data-jump') }
    light.setAttribute('data-on', '')
  }
  const later = () => { frame ||= view.requestAnimationFrame(place) }

  const events = ['input', 'focusin', 'focusout', 'keyup', 'pointerup', 'transitionend']
  events.forEach(name => box.addEventListener(name, later))
  box.addEventListener('scroll', later, true)
  doc.addEventListener('selectionchange', later)
  const sizes = view.ResizeObserver ? new view.ResizeObserver(later) : null
  sizes?.observe(box)
  later()
  return () => {
    view.cancelAnimationFrame(frame)
    events.forEach(name => box.removeEventListener(name, later))
    box.removeEventListener('scroll', later, true)
    doc.removeEventListener('selectionchange', later)
    sizes?.disconnect()
  }
}
