import { AnimatePresence, motion } from 'framer-motion'
import { AlertCircle, ArrowDown } from 'lucide-react'
import NextMessage from '../chat/NextMessage'
import TaskForm from './TaskForm'
import TaskPill from './TaskPill'
import TaskStrip from './TaskStrip'
import { useNextMessage } from '../../hooks/useNextMessage'
import { isChecked } from '../../lib/taskStory'
import { shouldSendMessage, usePixelSendKey } from '../../lib/usePixelSendKey'

const MORPH = { type: 'spring', stiffness: 380, damping: 32 }

function placeholderFor(task) {
  if (task.state === 'planned') return 'Say what should be different in the plan'
  return task.error ? 'Say what to do differently' : 'Ask for a change, or ask about it'
}

function Next({ next }) {
  const { mode } = usePixelSendKey()
  const queue = () => { if (next.text.trim()) next.setQueued(true) }
  const onKeyDown = event => { if (shouldSendMessage(event, mode)) { event.preventDefault(); queue() } }
  return <><NextMessage text={next.text} queued={next.queued} sendKey={mode} onQueue={queue} onEdit={() => next.setQueued(false)} onRemove={() => { next.write(''); next.setQueued(false) }}>
    <textarea rows={1} aria-label="Next message" placeholder="Write what comes next…" value={next.text} onChange={event => next.write(event.target.value)} onKeyDown={onKeyDown} />
  </NextMessage>
  {next.queued && <p className="next-hint">It is sent when Orvyn is done, while this task is open.</p>}</>
}

/** Below the conversation: what came of the work, and the message box, which becomes a pill while Orvyn works. */
export default function TaskDock({ task, steps, active, actions, models, model, onModel, box, away, onToEnd, onAsk, editing, onEditPlan, discarding, setDiscarding }) {
  const { state, id } = task
  const last = steps.at(-1)
  const started = steps.findLast(step => step.kind === 'ask')?.at || task.updatedAt
  const next = useNextMessage({ id, active, state, send: prompt => onAsk({ prompt, model }) })
  const working = active || next.isSending
  return <div className="task-dock">
    {away && <button type="button" className="task-to-end" onClick={onToEnd}><ArrowDown size={13} aria-hidden="true" />{active ? 'Follow the work' : 'To the end'}</button>}
    {actions.refusal && <p role="alert" className="task-problem"><AlertCircle size={14} aria-hidden="true" />{actions.refusal}</p>}
    {next.error && <p role="alert" className="task-problem"><AlertCircle size={14} aria-hidden="true" />{next.error}</p>}
    {!working && !editing && <TaskStrip task={task} actions={actions} onEditPlan={onEditPlan} discarding={discarding} setDiscarding={setDiscarding} told={last?.kind === 'problem' && last.text === task.error} checked={isChecked(steps)} />}
    <AnimatePresence initial={false} mode="popLayout">
      {working ? <motion.div key="pill" layoutId="task-dock" className="task-dock-pill" transition={MORPH}><TaskPill task={task} since={started} busy={actions.busy} onStop={() => actions.act('stop')} /></motion.div>
        : state !== 'added' && <motion.div key="box" layoutId="task-dock" className="task-dock-box" transition={MORPH}>
          <TaskForm handle={box} models={models} model={model} onModel={onModel} draft={id} label={state === 'planned' ? 'Change the plan' : 'Go on with this task'} submitLabel="Send" onSubmit={onAsk} placeholder={placeholderFor(task)} />
        </motion.div>}
    </AnimatePresence>
    {working && <Next next={next} />}
  </div>
}
