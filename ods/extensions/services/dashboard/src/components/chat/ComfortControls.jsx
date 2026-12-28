import { useEffect, useRef, useState } from 'react'
import { COMFORT_OPTIONS, setComfort, useComfort } from '../../lib/comfort'
import SlideMark from '../motion/SlideMark'

// The colours of your light are shown, not only named.
function Choice({ name, id, text, checked }) {
  return <label data-colour={name === 'colour' ? id : undefined}>
    <input type="radio" name={`comfort-${name}`} value={id} checked={checked} onChange={() => setComfort({ [name]: id })} />
    {name === 'colour' && <i aria-hidden="true" />}<span>{text}</span>
  </label>
}

// Your light, text size, line width, and how the page behaves while a reply is
// written. Each choice applies at once, so the page behind is the preview.
export function ComfortControls() {
  const comfort = useComfort()
  return <div className="comfort-controls">
    {Object.entries(COMFORT_OPTIONS).map(([name, { label, choices }]) => <div key={name} role="radiogroup" aria-label={label} className="comfort-row">
      <span aria-hidden="true">{label}</span>
      <span className={name === 'colour' ? 'light-choices' : 'comfort-choices'}>
        {choices.map(([id, text]) => <Choice key={id} name={name} id={id} text={text} checked={comfort[name] === id} />)}
        <SlideMark />
      </span>
    </div>)}
  </div>
}

export default function ComfortMenu() {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  const trigger = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
    const escape = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    window.addEventListener('pointerdown', outside)
    // Capture: closing this menu must not also stop a running task.
    window.addEventListener('keydown', escape, true)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape, true) }
  }, [open])
  return <div ref={root} className="comfort-menu">
    <button ref={trigger} type="button" className="chat-head-button" aria-label="Make it yours" title="Your light, text size and line width" aria-expanded={open} onClick={() => setOpen(value => !value)}><span className="comfort-glyph" aria-hidden="true">A<small>a</small></span></button>
    {open && <div className="comfort-panel" role="group" aria-label="Make it yours"><ComfortControls /></div>}
  </div>
}
