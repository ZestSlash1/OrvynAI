import { useId, useMemo } from 'react'
import { PanelRightClose } from 'lucide-react'
import { editedFiles, isChecked } from '../../../lib/taskStory'
import PanelResizeHandle from '../../PanelResizeHandle'
import GitDiffViewer from '../../workbench/GitDiffViewer'
import Sheet from '../../workbench/Sheet'
import { setCodingSpace, useCodingSpace } from '../../../lib/codingSpace'
import Tabs from '../Tabs'
import ChecksPage from './ChecksPage'
import PlanPage from './PlanPage'
import WorkScreen from './WorkScreen'

const FOLDED_FROM = 7 // files. With more of them, a list to choose from says more than the first change
const NARROWEST = 380
const USUAL = 640

const soFar = steps => editedFiles(steps).map(file => ({ path: file.path, status: file.isNew ? 'A' : 'M', additions: file.counted ? file.additions : null, deletions: file.deletions, patch: file.patches.join('\n') }))

function Changes({ files, active, focus, changes, onRefresh, onAsk }) {
  if (active && !files.length) return <div className="screen-quiet"><p>Nothing has changed so far.</p></div>
  return <>
    {active && <p className="screen-note bench-note">So far. What commands changed too shows up when Orvyn is done.</p>}
    <GitDiffViewer files={files} startFolded={files.length >= FOLDED_FROM} focus={focus} loading={!active && changes.loading} error={active ? '' : changes.error} onRefresh={active ? undefined : onRefresh} onAsk={onAsk} without={active ? 'What changed in here shows up when Orvyn is done.' : undefined} />
  </>
}

/** Beside the conversation: the work as it happens, all changes, the checks and the plan. */
export default function TaskBench({ bench, task, steps, active, changes, onRefresh, onAsk, narrow }) {
  const id = useId()
  const { width } = useCodingSpace()
  const { page, turnTo, focus, setOpen } = bench
  const files = useMemo(() => active ? soFar(steps) : changes.files, [active, steps, changes.files])
  const done = task.planSteps.filter(step => step.state === 'done').length
  const tabs = [
    { id: 'work', label: active ? 'Live' : 'Replay' },
    { id: 'changes', label: 'Changes', count: files.length || (active ? 0 : task.files) },
    (task.files > 0 || task.checks.some(check => check.now)) && { id: 'checks', label: 'Checks' },
    task.plan && task.state !== 'planned' && { id: 'plan', label: 'Plan', count: task.planSteps.length > 1 && `${done}/${task.planSteps.length}` },
  ].filter(Boolean)
  const open = tabs.some(tab => tab.id === page) ? page : 'work'

  const inside = <>
    <header className="bench-head">
      <Tabs label="Beside the conversation" tabs={tabs} value={open} onChange={next => turnTo(next)} panelId={`${id}-page`} idOf={tab => `${id}-${tab}`} />
      <button type="button" className="orvyn-icon-btn" aria-label="Close the side panel" title="Close" onClick={() => setOpen(false)}><PanelRightClose size={15} aria-hidden="true" /></button>
    </header>
    <div key={open} className="bench-body" role="tabpanel" id={`${id}-page`} aria-labelledby={`${id}-${open}`}>
      {open === 'work' ? <WorkScreen task={task} steps={steps} active={active} subject={bench.subject} setSubject={bench.setSubject} playing={bench.playing} setPlaying={bench.setPlaying} onShowChanges={bench.actions.showChanges} />
        : open === 'changes' ? <Changes files={files} active={active} focus={focus} changes={changes} onRefresh={onRefresh} onAsk={onAsk} />
          : open === 'checks' ? <ChecksPage checks={task.checks} old={!isChecked(steps) && (active || task.state === 'failed' || task.state === 'stopped')} /> : <PlanPage task={task} active={active} />}
    </div>
  </>
  if (narrow) return <Sheet label="Beside the conversation" onClose={() => setOpen(false)}><div className="bench is-sheet">{inside}</div></Sheet>
  return <aside className="bench" aria-label="Beside the conversation" style={width ? { '--bench-w': `${width}px` } : undefined}>
    <PanelResizeHandle label="Resize the side panel" container=".task-room" minimum={NARROWEST} usual={USUAL} width={width || USUAL} onResize={next => setCodingSpace({ width: next })} />
    {inside}
  </aside>
}
