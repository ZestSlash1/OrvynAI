import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

const hasSelection = () => Boolean(window.getSelection()?.toString())
// A persistent notice (for example the install banner) opts out with
// data-composer-focus-ignore so it cannot disable focus restoration for good.
const hasOverlay = () => Array.from(document.querySelectorAll(
  'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"]',
)).some(element => !element.closest('[hidden], [aria-hidden="true"], [data-composer-focus-ignore]'))
const isPageFocused = () => [document.body, document.documentElement].includes(document.activeElement)
const isHidden = field => !field.isConnected || Boolean(field.closest('[hidden], [aria-hidden="true"], [inert]'))

// Disabled textareas lose browser focus during a turn. Restore only the user's
// composer focus, never focus that has since moved to another control or window.
// `place` changes when the page draws the field somewhere else, such as under the
// working pill: focus and caret move along, so typing continues where it was.
// `quietOnTouch` keeps a phone's keyboard closed when that happens.
export function useComposerFocus({ inputRef, disabled, visible = true, onType, place = null, quietOnTouch = false }) {
  const pending = useRef(true)
  const placeBefore = useRef(place)
  const caret = useRef(null)
  const lastField = useRef(null)
  const initial = useRef(true)
  const pendingCaret = useRef(null)

  useEffect(() => {
    const focused = event => {
      pending.current = event.target === inputRef.current
      if (pending.current) { initial.current = false; lastField.current = event.target }
    }
    const pointer = event => {
      if (event.target !== inputRef.current) pending.current = false
    }
    const blur = () => { pending.current = false }
    const selection = () => {
      const field = inputRef.current
      if (field && document.activeElement === field) caret.current = [field.selectionStart, field.selectionEnd]
    }
    const keydown = event => {
      if (event.key === 'Tab' || event.key === 'Escape') pending.current = false
      if (disabled || !visible || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.ctrlKey || event.metaKey || event.altKey || Array.from(event.key).length !== 1
        || ![document.body, document.documentElement].includes(event.target)
        || !isPageFocused() || hasSelection() || hasOverlay()) return
      const field = inputRef.current
      if (!field || field.disabled || field.readOnly || isHidden(field)) return
      event.preventDefault()
      const start = field.selectionStart ?? field.value.length
      const end = field.selectionEnd ?? start
      pendingCaret.current = start + event.key.length
      // Do not rely on browsers retargeting the original key after focus changes.
      onType(event.key, start, end)
      field.focus({ preventScroll: true })
    }
    document.addEventListener('focusin', focused)
    document.addEventListener('pointerdown', pointer)
    document.addEventListener('keydown', keydown)
    document.addEventListener('selectionchange', selection)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('focusin', focused)
      document.removeEventListener('pointerdown', pointer)
      document.removeEventListener('keydown', keydown)
      document.removeEventListener('selectionchange', selection)
      window.removeEventListener('blur', blur)
    }
  }, [inputRef, disabled, visible, onType])

  // Apply the caret only after React commits the value produced by onType.
  useLayoutEffect(() => {
    const typedAt = pendingCaret.current
    if (typedAt === null) return
    pendingCaret.current = null
    const field = inputRef.current
    if (!field || document.activeElement !== field || field.disabled || field.readOnly || !visible || isHidden(field)) return
    const position = Math.min(typedAt, field.value.length)
    field.setSelectionRange(position, position)
  })

  useEffect(() => {
    const moved = placeBefore.current !== place
    placeBefore.current = place
    if (disabled || !visible || !pending.current) return
    pending.current = false
    const field = inputRef.current
    // Opening the page on touch devices should not summon the software keyboard.
    const touchEntry = (initial.current || (moved && quietOnTouch)) && window.matchMedia?.('(pointer: coarse)').matches
    initial.current = false
    // The field that is being replaced may still hold the focus while it leaves.
    const free = isPageFocused() || [field, lastField.current].includes(document.activeElement)
    if (!touchEntry && field && !field.disabled && !field.readOnly && !isHidden(field)
      && free && !hasSelection() && !hasOverlay()) {
      field.focus({ preventScroll: true })
      if (moved && caret.current) field.setSelectionRange(...caret.current)
    }
  }, [disabled, visible, inputRef, place, quietOnTouch])

  return useCallback(() => {
    pending.current = true
    initial.current = false
    const field = inputRef.current
    if (visible && field && !field.disabled && !field.readOnly && !isHidden(field)) {
      field.focus({ preventScroll: true })
    }
  }, [inputRef, visible])
}
