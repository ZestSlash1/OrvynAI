import { useEffect, useRef } from 'react'
import { followCaret } from '../../lib/caretLight'

/** A soft light under the word you are writing. Goes inside the box that holds the text field; decoration only. */
export default function CaretLight() {
  const light = useRef(null)
  useEffect(() => followCaret(light.current), [])
  return <span ref={light} className="caret-light" aria-hidden="true"><i /></span>
}
