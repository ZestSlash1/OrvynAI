import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { findInText } from '../../lib/findInText'

// Find in the open file. Reports every match, and which one is current, so the
// editor can light them and bring the current one into view.
export default function FindBar({ text, initialQuery = '', onMatches, onClose }) {
  const [query, setQuery] = useState(initialQuery)
  const [at, setAt] = useState(0)
  const field = useRef(null)
  const starts = useMemo(() => findInText(text, query), [text, query])
  const current = starts.length ? Math.min(at, starts.length - 1) : -1

  useEffect(() => { field.current?.focus(); field.current?.select() }, [])
  useEffect(() => { onMatches({ starts, length: query.length, current }) }, [starts, current, query.length, onMatches])
  useEffect(() => () => onMatches(null), [onMatches])

  const step = by => starts.length && setAt((current + by + starts.length) % starts.length)
  return <div className="orvyn-find" role="search" aria-label="Find in this file">
    <input ref={field} aria-label="Find in this file" placeholder="Find in this file" value={query} spellCheck={false}
      onChange={event => { setQuery(event.target.value); setAt(0) }}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1) }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(current < 0 ? null : { start: starts[current], end: starts[current] + query.length }) }
      }} />
    <span className="tabular-nums" role="status">{query ? (starts.length ? `${current + 1} of ${starts.length}` : 'No matches') : ''}</span>
    <button type="button" className="orvyn-icon-btn" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!starts.length} onClick={() => step(-1)}><ChevronUp size={14} /></button>
    <button type="button" className="orvyn-icon-btn" aria-label="Next match" title="Next (Enter)" disabled={!starts.length} onClick={() => step(1)}><ChevronDown size={14} /></button>
    <button type="button" className="orvyn-icon-btn" aria-label="Close find" title="Close (Esc)" onClick={() => onClose(null)}><X size={14} /></button>
  </div>
}
