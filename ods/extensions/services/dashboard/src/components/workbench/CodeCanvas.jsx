import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { highlightCode, HIGHLIGHT_LIMIT } from './highlight'

const INDENT = '  '
const OPENERS = /[{[(:]\s*$/

function lineAt(text, offset) {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

function lineStartOffset(text, line) {
  let offset = 0
  for (let current = 1; current < line; current += 1) {
    const next = text.indexOf('\n', offset)
    if (next < 0) return text.length
    offset = next + 1
  }
  return offset
}

// Insert through the browser's editing pipeline so native undo/redo keeps working.
function insertText(textarea, text) {
  textarea.focus()
  if (globalThis.document?.execCommand?.('insertText', false, text)) return
  textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end')
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
}

// A textarea layered over syntax-highlighted text: native editing, selection,
// IME and undo, with highlight.js colouring underneath.
export default function CodeCanvas({ value, onChange, language, onSave, readOnly = false, jumpTo = null, flashLines = null, onCaret, label }) {
  const scrollRef = useRef(null)
  const areaRef = useRef(null)
  const releaseTab = useRef(false)
  const [caretLine, setCaretLine] = useState(1)
  const deferred = useDeferredValue(value)
  const html = useMemo(() => highlightCode(deferred, language), [deferred, language])
  const lineCount = useMemo(() => {
    let count = 1
    for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) === 10) count += 1
    return count
  }, [value])
  const gutter = useMemo(() => Array.from({ length: lineCount }, (_, i) => i + 1).join('\n'), [lineCount])

  useEffect(() => {
    if (!jumpTo?.line || !areaRef.current) return
    const area = areaRef.current
    const start = lineStartOffset(value, jumpTo.line)
    const column = Math.max(0, (jumpTo.column || 1) - 1)
    const end = jumpTo.length ? start + column + jumpTo.length : start + column
    area.focus({ preventScroll: true })
    area.setSelectionRange(start + column, end)
    setCaretLine(jumpTo.line)
    const lineHeight = parseFloat(window.getComputedStyle(area).lineHeight) || 22
    const scroller = scrollRef.current
    if (scroller) scroller.scrollTop = Math.max(0, (jumpTo.line - 1) * lineHeight - scroller.clientHeight / 3)
    // value is read once per jump on purpose: re-running on edits would steal the caret.
  }, [jumpTo])

  function reportCaret(area) {
    const line = lineAt(area.value, area.selectionStart)
    setCaretLine(line)
    onCaret?.({
      line,
      endLine: lineAt(area.value, area.selectionEnd),
      column: area.selectionStart - lineStartOffset(area.value, line) + 1,
      selection: area.value.slice(area.selectionStart, area.selectionEnd),
    })
  }

  function onKeyDown(event) {
    const area = event.currentTarget
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      onSave?.()
      return
    }
    if (readOnly) return
    if (event.key === 'Escape') { releaseTab.current = true; return }
    if (event.key === 'Tab' && !releaseTab.current && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      const { selectionStart: start, selectionEnd: end } = area
      const text = area.value
      if (start === end && !event.shiftKey) { insertText(area, INDENT); return }
      const blockStart = text.lastIndexOf('\n', start - 1) + 1
      const blockEnd = end > start && text[end - 1] === '\n' ? end - 1 : end
      const lines = text.slice(blockStart, blockEnd).split('\n')
      const next = lines.map(line => event.shiftKey ? line.replace(/^( {1,2}|\t)/, '') : INDENT + line).join('\n')
      area.setSelectionRange(blockStart, blockEnd)
      insertText(area, next)
      area.setSelectionRange(blockStart, blockStart + next.length)
      return
    }
    releaseTab.current = false
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
      const { selectionStart: start } = area
      const text = area.value
      const lineStart = text.lastIndexOf('\n', start - 1) + 1
      const before = text.slice(lineStart, start)
      const indent = before.match(/^[ \t]*/)[0]
      const extra = OPENERS.test(before) ? INDENT : ''
      event.preventDefault()
      insertText(area, `\n${indent}${extra}`)
    }
  }

  const tooLarge = value.length > HIGHLIGHT_LIMIT
  return <div className="orvyn-code" data-language={language || 'plain'}>
    <div ref={scrollRef} className="orvyn-code-scroll">
      <div className="orvyn-code-body">
        <pre className="orvyn-code-gutter" aria-hidden="true">{gutter}</pre>
        <div className="orvyn-code-layer">
          <div className="orvyn-code-active-line" aria-hidden="true" style={{ '--orvyn-line': caretLine - 1 }} />
          {flashLines?.lines?.map(line => <div key={`${flashLines.nonce}-${line}`} className="orvyn-code-flash" aria-hidden="true" style={{ '--orvyn-line': line - 1 }} />)}
          <pre className="orvyn-code-highlight hljs" aria-hidden="true"><code dangerouslySetInnerHTML={{ __html: `${html}${deferred.endsWith('\n') || !deferred ? ' ' : ''}` }} /></pre>
          <textarea
            ref={areaRef}
            className="orvyn-code-input"
            aria-label={label}
            value={value}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            onChange={event => onChange?.(event.target.value)}
            onKeyDown={onKeyDown}
            onSelect={event => reportCaret(event.currentTarget)}
            onClick={event => reportCaret(event.currentTarget)}
          />
        </div>
      </div>
    </div>
    {tooLarge && <p className="orvyn-code-note" role="status">Large file: syntax colouring is paused to keep typing fast.</p>}
  </div>
}
