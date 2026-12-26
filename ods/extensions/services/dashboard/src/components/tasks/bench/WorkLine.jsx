import { useMemo, useRef, useState } from 'react'
import { describeStep } from '../../../lib/taskStory'

const GAP = 1.6 // the room before a new turn or step of the plan, counted in marks

// Which mark is at this share of the line. Marks are all as wide, with some room where something new begins.
export function markAt(marks, share) {
  const total = marks.reduce((sum, mark) => sum + 1 + (mark.starts ? GAP : 0), 0)
  let passed = 0
  for (let index = 0; index < marks.length; index += 1) {
    passed += 1 + (marks[index].starts ? GAP : 0)
    if (share * total < passed) return index
  }
  return marks.length - 1
}

const words = step => { const { verb, what } = describeStep(step); return `${verb} ${what}`.trim() }

/** All the work on one line, a mark for each step. Point at it to see what is there, and drag to go through it. */
export default function WorkLine({ steps, marks, position, live, onPick }) {
  const line = useRef(null)
  const [pointed, setPointed] = useState(null)
  const drawn = useMemo(() => marks.map(mark => ({ ...mark, room: mark.starts ? GAP : 0 })), [marks])
  const last = marks.length - 1
  const at = event => {
    const { left, width } = line.current.getBoundingClientRect()
    return markAt(marks, Math.min(1, Math.max(0, (event.clientX - left) / (width || 1))))
  }
  const pick = next => { if (next !== position) onPick(next) }
  const move = event => {
    const next = at(event)
    setPointed({ next, x: event.clientX - line.current.getBoundingClientRect().left })
    if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(next)
  }
  const onKeyDown = event => {
    const next = { ArrowLeft: position - 1, ArrowRight: position + 1, Home: 0, End: last }[event.key]
    if (next === undefined) return
    event.preventDefault()
    pick(Math.min(last, Math.max(0, next)))
  }
  return <div ref={line} className="work-line" role="slider" tabIndex={0} aria-label="The work, step by step" aria-valuemin={0} aria-valuemax={marks.length} aria-valuenow={position + 1}
    aria-valuetext={position < 0 ? `${marks.length} steps` : `${position + 1} of ${marks.length}: ${words(steps[marks[position].index])}`} data-live={live || undefined} onKeyDown={onKeyDown}
    onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); pick(at(event)) }}
    onPointerMove={move} onPointerLeave={() => setPointed(null)}>
    {drawn.map((mark, index) => <i key={mark.index} data-type={mark.type} data-bad={mark.bad || undefined} data-past={index < position || undefined} data-on={index === position || undefined}
      style={{ '--h': mark.height, flexGrow: 1 + mark.room, '--room': mark.room / (1 + mark.room) }} />)}
    {pointed && <span className="work-line-tip" style={{ '--x': `${pointed.x}px` }} aria-hidden="true">{words(steps[marks[pointed.next].index])}</span>}
  </div>
}
