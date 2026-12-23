import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { FileSearch } from 'lucide-react'
import RimLight from '../RimLight'
import FileIcon from './FileIcon'
import { findFiles } from '../../lib/fuzzyFiles'
import { recentFiles } from '../../lib/recentFiles'

function Marked({ path, marks }) {
  const cut = path.lastIndexOf('/') + 1
  const letters = (from, to) => {
    const lit = new Set(marks)
    return [...path.slice(from, to)].map((letter, at) => lit.has(from + at) ? <b key={at}>{letter}</b> : letter)
  }
  return <span><strong>{letters(cut, path.length)}</strong>{cut > 0 && <small>{letters(0, cut - 1)}</small>}</span>
}

// Ctrl+P: open a file by typing a few letters of its name. ":42" goes to a line.
// `waiting` says why the list of files is not there yet.
export default function QuickOpen({ project, files, changed, waiting, onOpen, onClose }) {
  const dialog = useRef(null)
  const list = useRef(null)
  const [text, setText] = useState('')
  const [at, setAt] = useState(0)
  // Read before the field below takes the focus.
  const [before] = useState(() => document.activeElement)
  const picked = useRef(false)
  const query = useDeferredValue(text)
  const [, name, line] = /^(.*?)(?::(\d+))?$/.exec(query)
  const first = useMemo(() => [...recentFiles(project), ...changed.map(file => file.path)], [project, changed])
  const found = useMemo(() => findFiles(files, name, { first }), [files, name, first])
  const marks = useMemo(() => new Map(changed.map(file => [file.path, file.status])), [changed])
  const chosen = Math.min(at, found.length - 1)

  useEffect(() => {
    const box = dialog.current
    box.showModal()
    return () => {
      box.close()
      // The chosen file gets the keyboard; otherwise it goes back where it was.
      if (picked.current) document.activeElement?.blur()
      else before?.focus?.({ preventScroll: true })
    }
  }, [before])
  useEffect(() => { list.current?.children[chosen]?.scrollIntoView?.({ block: 'nearest' }) }, [chosen, found])

  const open = item => {
    if (!item) return
    picked.current = true
    onClose()
    onOpen(item.path, { line: Number(line) || undefined })
  }
  return <dialog ref={dialog} className="pixel-command-dialog orvyn-quick-open" aria-label="Open a file" onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <RimLight lit />
    <div className="pixel-command-input"><FileSearch size={17} aria-hidden="true" /><input autoFocus role="combobox" aria-expanded="true" aria-controls="orvyn-quick-open-list" aria-activedescendant={found.length ? `quick-open-${chosen}` : undefined}
      aria-label="File name" placeholder="Type part of a file name" value={text} spellCheck={false} autoComplete="off"
      onChange={event => { setText(event.target.value); setAt(0) }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || !found.length) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setAt((chosen + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length) }
        if (event.key === 'Enter') { event.preventDefault(); open(found[chosen]) }
      }} /></div>
    <div ref={list} id="orvyn-quick-open-list" role="listbox" aria-label="Files" className="pixel-command-results">
      {found.map((item, index) => <button key={item.path} id={`quick-open-${index}`} type="button" role="option" tabIndex={-1} aria-selected={index === chosen} className={index === chosen ? 'is-active' : ''} onClick={() => open(item)}>
        <FileIcon path={item.path} size={15} /><Marked {...item} />{marks.has(item.path) && <span className={`orvyn-git-mark is-git-${marks.get(item.path)}`}>{marks.get(item.path)}</span>}
      </button>)}
      {!found.length && <p role="status">{waiting || `No file in this project matches “${name}”.`}</p>}
    </div>
  </dialog>
}
