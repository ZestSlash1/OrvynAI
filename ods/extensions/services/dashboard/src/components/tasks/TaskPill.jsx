import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Square } from 'lucide-react'
import PixelMascot from '../PixelMascot'
import RimLight from '../RimLight'
import { clock, noteOf, stateLabel } from '../../lib/projectTasks'

function Clock({ since }) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className="orvyn-pill-clock tabular-nums" aria-hidden="true">{clock(now - since)}</span>
}

const DOT = { done: 'is-done', working: 'is-active' }
const WORDS = { initial: { opacity: 0, y: 4, filter: 'blur(5px)' }, animate: { opacity: 1, y: 0, filter: 'blur(0px)' }, exit: { opacity: 0, y: -4, filter: 'blur(5px)' }, transition: { duration: 0.18 } }

/** What Orvyn is doing now. The message box becomes this pill while it works, as in the chat. */
export default function TaskPill({ task, since, busy, onStop }) {
  const { planSteps, turn } = task
  const words = noteOf(task).replace(/^Step \d+ of \d+: /, '') || stateLabel(task)
  const steps = turn === 'build' && planSteps.length > 1 ? planSteps : []
  const done = steps.filter(step => step.state === 'done').length
  return <div className="orvyn-process-pill task-pill" data-state="working">
    <RimLight shape="pill" lit />
    <PixelMascot size="pill" state="working" />
    <span className="orvyn-pill-body" role="status">
      <AnimatePresence mode="wait" initial={false}><motion.span key={words} className="orvyn-pill-label" title={words} {...WORDS}>{words}</motion.span></AnimatePresence>
    </span>
    {steps.length > 0 && <span className="orvyn-pill-dots" role="img" aria-label={`${done} of ${steps.length} steps done`}>{steps.map((step, index) => <span key={index} className={`orvyn-pill-dot ${DOT[step.state] || ''}`} />)}</span>}
    <Clock since={since} />
    <button type="button" className="orvyn-pill-stop" aria-label="Stop" title="Stop" disabled={busy} onClick={onStop}><Square size={11} fill="currentColor" aria-hidden="true" /></button>
  </div>
}
