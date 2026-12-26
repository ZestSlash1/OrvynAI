import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pause, Play, SkipForward } from 'lucide-react'
import PixelMascot from '../../PixelMascot'
import { noteOf, stateLabel } from '../../../lib/projectTasks'
import { duration, stepType, turnSeconds, turnsOf, workMarks } from '../../../lib/taskStory'
import StepView, { SubjectView } from './StepView'
import WorkLine from './WorkLine'

const HOLD_MS = { edit: 1300, run: 1300, check: 700, look: 800 }
const LINE_MS = 26
const CATCH_UP = 4 // steps. When more came at once, the screen goes on near the newest

const isWorthShowing = mark => mark.type !== 'think' && mark.type !== 'todo'
const holdFor = step => (HOLD_MS[stepType(step)] || 500) + Math.min(2200, ((step.additions || 0) + (step.deletions || 0)) * LINE_MS)

// Follows the work. Steps come in groups, so each new one gets its moment on the screen.
function useNewest(steps, marks) {
  const last = marks.length - 1
  const [order, setOrder] = useState(last)
  useEffect(() => {
    if (order >= last) return undefined
    const next = last - order > CATCH_UP ? last - CATCH_UP + 1 : order + 1
    const timer = setTimeout(() => setOrder(next), order < 0 ? 0 : Math.min(1500, holdFor(steps[marks[order].index])))
    return () => clearTimeout(timer)
  }, [order, last, steps, marks])
  return marks[Math.min(order, last)]?.index
}

// Goes through the work by itself, from the step that is shown.
function usePlaying({ steps, marks, at, playing, onStep, onEnd }) {
  useEffect(() => {
    if (!playing) return undefined
    const next = marks.find(mark => mark.index > (at ?? -1))
    const timer = setTimeout(() => { if (next) onStep(next.index); else onEnd() }, at == null ? 0 : holdFor(steps[at]))
    return () => clearTimeout(timer)
  }, [playing, at, marks, steps, onStep, onEnd])
}

function Poster({ steps, count, onPlay }) {
  const seconds = turnsOf(steps).reduce((sum, turn) => sum + turnSeconds(turn), 0)
  return <div className="screen-quiet screen-poster">
    <button type="button" className="screen-play" aria-label="Play" onClick={onPlay}><Play size={20} aria-hidden="true" /></button>
    <strong>Watch how it was made</strong>
    <p>{count} {count === 1 ? 'step' : 'steps'}{seconds >= 60 && ` in ${duration(seconds)}`}</p>
  </div>
}

/** The screen beside the conversation. It follows the work live, plays it again, and holds still once you look into it. */
export default function WorkScreen({ task, steps, active, subject, setSubject, playing, setPlaying, onShowChanges }) {
  const marks = useMemo(() => workMarks(steps), [steps])
  const shown = useMemo(() => marks.filter(isWorthShowing), [marks])
  const newest = useNewest(steps, shown)
  const following = active && !subject
  const at = subject?.step ?? (following ? newest : undefined)
  const step = at === undefined ? null : steps[at]
  const position = marks.findIndex(mark => mark.index === at) // -1 while nothing of it is shown
  const edits = path => steps.filter(item => stepType(item) === 'edit' && item.target === path).length

  const goTo = useCallback(index => setSubject({ step: index }), [setSubject])
  const end = useCallback(() => setPlaying(false), [setPlaying])
  usePlaying({ steps, marks: shown, at: subject?.step, playing, onStep: goTo, onEnd: end })

  // From where you are, or from the beginning again when it is over.
  const play = () => {
    if (!playing && (subject?.step === undefined || subject.step >= shown.at(-1)?.index)) setSubject(null)
    setPlaying(!playing)
  }
  // Whoever reads, scrolls or selects something keeps it: the work goes on without moving it away.
  const holdStill = () => {
    if (following && step) setSubject({ step: at })
    if (playing) setPlaying(false)
  }

  return <div className="screen">
    <div className="screen-view" onPointerDownCapture={holdStill} onWheelCapture={holdStill} onTouchMoveCapture={holdStill}>
      {step ? <StepView key={at} step={step} task={task} version={edits(step.target)} arriving={following || playing} onShowChanges={onShowChanges} />
        : subject ? <SubjectView subject={subject} task={task} version={edits(subject.path)} />
          : active ? <div className="screen-quiet"><PixelMascot size="screen" state="thinking" /><strong>{stateLabel(task)}</strong>{noteOf(task) && <p>{noteOf(task)}</p>}</div>
            : <Poster steps={steps} count={marks.length} onPlay={play} />}
    </div>
    {marks.length > 0 && <footer className="work-bar">
      {!active ? <button type="button" className="orvyn-icon-btn" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play the work again'} onClick={play}>{playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}</button>
        : following ? <span className="work-live"><i aria-hidden="true" />Live</span>
          : <button type="button" className="work-now" title="Follow the work again" onClick={() => setSubject(null)}><SkipForward size={13} aria-hidden="true" />Now</button>}
      <WorkLine steps={steps} marks={marks} position={position} live={following} onPick={next => { end(); goTo(marks[next].index) }} />
      <span className="work-count tabular-nums">{step ? `${position + 1} of ${marks.length}` : marks.length}</span>
    </footer>}
  </div>
}
