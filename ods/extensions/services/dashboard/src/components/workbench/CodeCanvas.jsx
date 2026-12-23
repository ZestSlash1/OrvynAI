import { useEffect, useLayoutEffect, useRef } from 'react'
import { EditorView } from '@codemirror/view'
import { lineStartOffset } from '../../lib/editorPlace'
import { describe, loadLanguage, openState, showFlash, showMatches, showText } from './editorState'

// A file that opens late must not take the keyboard from what you are typing.
const isTypingElsewhere = area => document.activeElement !== area && Boolean(document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))
const isTouch = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches)

// Shows one file. `place` is the file's own record: where you are, and once it
// was shown, its undo history. It outlives this view.
export default function CodeCanvas({ value, onChange, path, language, onSave, readOnly = false, place, jumpTo = null, flashLines = null, matches = null, onCaret, label }) {
  const host = useRef(null)
  const editor = useRef(null)
  const shown = useRef(null)
  place.on = { change: text => { shown.current = text; onChange?.(text) }, save: onSave, caret: onCaret }

  useLayoutEffect(() => {
    const view = new EditorView({ state: openState(place, { value, label, readOnly }), scrollTo: place.scroll, parent: host.current })
    editor.current = place.view = view
    shown.current = view.state.doc.toString()
    onCaret?.(describe(view.state))
    loadLanguage(view, place, path, language).catch(error => console.warn(`No colours for ${path}`, error))
    return () => {
      place.state = view.state
      place.scroll = view.scrollSnapshot()
      if (place.view === view) place.view = null
      view.destroy()
    }
  }, [place])

  // You stay on your line when Orvyn or Format changes the text.
  useLayoutEffect(() => {
    if (shown.current === value) return
    shown.current = value
    showText(editor.current, place, value)
  }, [value, place])

  // Find takes a row above the code. The text stays where it was on the screen,
  // except at the very top, where it makes room.
  const finding = Boolean(matches)
  const edge = useRef(null)
  useLayoutEffect(() => {
    const now = host.current.offsetTop
    const moved = edge.current === null ? 0 : now - edge.current
    edge.current = now
    const { scrollDOM } = editor.current
    if (moved && scrollDOM.scrollTop) scrollDOM.scrollTop += moved
  }, [finding, place])

  // Goes to a line once; coming back to the file later keeps your place.
  useEffect(() => {
    if (!jumpTo || jumpTo.done) return
    jumpTo.done = true
    const view = editor.current
    if (jumpTo.line) {
      const anchor = Math.min(value.length, lineStartOffset(value, jumpTo.line) + Math.max(0, (jumpTo.column || 1) - 1))
      const head = Math.min(value.length, anchor + (jumpTo.length || 0))
      const { scrollTop, clientHeight } = view.scrollDOM
      const line = view.lineBlockAt(anchor)
      // A line that is already in view stays where it is.
      const inView = line.top >= scrollTop && line.bottom <= scrollTop + clientHeight - 40
      view.dispatch({ selection: { anchor, head }, effects: inView ? [] : EditorView.scrollIntoView(anchor, { y: 'start', yMargin: clientHeight / 3 }) })
    }
    if (!isTouch() && !isTypingElsewhere(view.contentDOM)) view.focus()
  }, [jumpTo])

  // New lines light up once, also when you look at another file in between.
  useEffect(() => {
    if (!flashLines || place.flashed === flashLines.nonce) return
    place.flashed = flashLines.nonce
    place.turn = place.turn === 'a' ? 'b' : 'a'
    showFlash(editor.current, { lines: flashLines.lines, turn: place.turn })
  }, [flashLines, place])
  useEffect(() => { showMatches(editor.current, matches) }, [matches, place])

  return <div ref={host} className="orvyn-code" data-language={language || 'plain'} />
}
