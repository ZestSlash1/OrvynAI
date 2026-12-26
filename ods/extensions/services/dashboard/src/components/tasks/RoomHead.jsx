import { useEffect } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Folder, PanelLeft, PanelRight, Trash2 } from 'lucide-react'
import ComfortMenu from '../chat/ComfortControls'
import { useOptionalWorkbench } from '../workbench/WorkbenchContext'
import { setCodingSpace, showNextView, useCodingSpace, VIEWS } from '../../lib/codingSpace'

const SPRING = { type: 'spring', stiffness: 420, damping: 34 }

/** How much the conversation tells. Ctrl+O goes to the next one, as in Claude Code. */
export function ViewSwitch() {
  const { view } = useCodingSpace()
  const workbench = useOptionalWorkbench()
  const isShown = !workbench || workbench.codePane === 'hub' // it stays open behind the chat
  useEffect(() => {
    if (!isShown) return undefined
    const onKey = event => {
      if (event.isComposing || event.defaultPrevented || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.key.toLowerCase() !== 'o') return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault() // it would open the browser's file window
      showNextView()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isShown])
  return <div className="view-switch" role="radiogroup" aria-label="How much to show">
    {VIEWS.map(item => <button key={item.id} type="button" role="radio" aria-checked={view === item.id} title={`${item.hint} (Ctrl+O for the next)`} onClick={() => setCodingSpace({ view: item.id })}>
      {view === item.id && <motion.span layoutId="coding-view" className="view-switch-pill" transition={SPRING} aria-hidden="true" />}<span>{item.label}</span>
    </button>)}
  </div>
}

/** Shows or hides the list of tasks. */
export function ListToggle() {
  const { list } = useCodingSpace()
  const words = list ? 'Hide the list of tasks' : 'Show the list of tasks'
  return <button type="button" className="orvyn-icon-btn list-toggle" aria-label={words} title={words} aria-expanded={list} onClick={() => setCodingSpace({ list: !list })}><PanelLeft size={16} aria-hidden="true" /></button>
}

/** The top of a task: what it is about, and how you want to see it. */
export default function RoomHead({ title, task, bench, canDiscard, onDiscard, onBack }) {
  return <header className="room-head">
    <button type="button" className="orvyn-icon-btn room-back" aria-label="All tasks" onClick={onBack}><ArrowLeft size={17} aria-hidden="true" /></button>
    <ListToggle />
    <div className="room-title"><h2 title={task.asked[0]}>{title}</h2><p><Folder size={12} aria-hidden="true" /><span>{task.projectName}</span><span>{task.modelName}</span></p></div>
    <div className="room-tools">
      <ViewSwitch />
      <ComfortMenu />
      {canDiscard && <button type="button" className="orvyn-icon-btn" aria-label="Delete this task…" title="Delete this task" onClick={onDiscard}><Trash2 size={15} aria-hidden="true" /></button>}
      <button type="button" className="orvyn-icon-btn" aria-label={bench.open ? 'Close the side panel' : 'Open the side panel'} title={bench.open ? 'Close the side panel' : 'Code, changes and checks beside the conversation'} aria-expanded={bench.open} onClick={() => bench.setOpen(!bench.open)}><PanelRight size={16} aria-hidden="true" /></button>
    </div>
  </header>
}
