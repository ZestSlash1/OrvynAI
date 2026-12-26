import { memo, useMemo } from 'react'
import { AlertCircle, ArrowRightLeft } from 'lucide-react'
import PixelMascot from '../../PixelMascot'
import { tellTurn, turnSeconds, turnsOf } from '../../../lib/taskStory'
import Asked from './Asked'
import Said from './Said'
import Work, { WorkInFull } from './Work'

const WORK = new Set(['work', 'look', 'edit', 'run', 'check', 'think', 'todo'])

function Block({ block, view, fresh, at, seconds }) {
  const [step] = block.steps
  if (WORK.has(block.type)) return view === 'verbose' ? <WorkInFull step={step} at={at} /> : <Work block={block} at={at} seconds={seconds} />
  if (block.type === 'say') return <Said text={step.text} fresh={fresh} />
  if (block.type === 'part') return step.count === 1 ? null : <h3 className="thread-part">{step.number > 0 && <small>Step {step.number} of {step.count}</small>}{step.text}</h3>
  const Icon = block.type === 'problem' ? AlertCircle : ArrowRightLeft
  return <p className="thread-note" data-bad={block.type === 'problem' || undefined}><Icon size={14} aria-hidden="true" /><span>{step.text}</span></p>
}

// Steps are only ever added, so a turn that is as long as before is the same.
const isSame = (before, after) => before.turn.index === after.turn.index && before.turn.steps.length === after.turn.steps.length
  && ['view', 'working', 'at', 'since', 'note'].every(name => before[name] === after[name])

const Turn = memo(function Turn({ turn, view, working, at, since, note }) {
  const blocks = useMemo(() => tellTurn(turn, view), [turn, view])
  const isFresh = block => block.steps.at(-1).index >= since
  return <section className="thread-turn" aria-label={turn.ask ? undefined : 'Before you asked'}>
    {turn.ask && <div className="thread-item" data-step={turn.ask.index} data-fresh={turn.index >= since || undefined}><Asked step={turn.ask} /></div>}
    {note && <p className="thread-note">{note}</p>}
    {(blocks.length > 0 || working) && <div className="thread-answer">
      <PixelMascot state={working ? 'working' : 'idle'} settled={!working} className="thread-orb" />
      <div>
        {blocks.map(block => <div key={`${block.type}-${block.steps[0].index}`} className="thread-item" data-type={block.type} data-step={block.steps[0].index} data-fresh={isFresh(block) || undefined}>
          <Block block={block} view={view} fresh={isFresh(block)} at={at} seconds={turnSeconds(turn)} />
        </div>)}
        {working && !blocks.length && <p className="thread-waiting">{turn.steps.length ? 'Working on it' : 'Getting ready'}</p>}
      </div>
    </div>}
  </section>
}, isSame)

const secrets = files => files.length ? `Not in the copy, because ${files.length === 1 ? 'it holds' : 'they hold'} secrets: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ` and ${files.length - 6} more` : ''}.` : ''

/** The conversation about a task, told as briefly or as fully as you like. Steps from `since` on have just arrived. */
export default function TaskThread({ steps, view, active, at, since, leftOut }) {
  const turns = useMemo(() => turnsOf(steps), [steps])
  const lastOf = turn => turn.steps.at(-1)?.index ?? turn.index
  const holds = turn => at !== undefined && at >= turn.index && at <= lastOf(turn)
  return <div className="thread" data-view={view}>
    {turns.map((turn, index) => <Turn key={turn.index} turn={turn} view={view} working={active && index === turns.length - 1} at={holds(turn) ? at : undefined} since={Math.min(since, lastOf(turn) + 1)} note={index === 0 && view !== 'focus' ? secrets(leftOut) : ''} />)}
  </div>
}
