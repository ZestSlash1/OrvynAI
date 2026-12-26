import { useEffect, useMemo, useRef, useState } from 'react'
import PixelMascot from '../PixelMascot'
import { ProjectFilesContext } from '../chat/projectFiles'
import { knownModel } from './ModelSelect'
import PlanEditor, { planDraft } from './PlanEditor'
import RoomHead from './RoomHead'
import TaskDock from './TaskDock'
import TaskBench from './bench/TaskBench'
import { BenchContext, useBench } from './bench/useBench'
import TaskThread from './thread/TaskThread'
import { useNarrow } from '../../hooks/useNarrow'
import { useProjectTask } from '../../hooks/useProjectTask'
import { useReadingPlace } from '../../hooks/useReadingPlace'
import { useTaskActions } from '../../hooks/useTaskActions'
import { useCodingSpace } from '../../lib/codingSpace'
import { taskTitle } from '../../lib/projectTasks'
import { readDraft } from '../../lib/taskDrafts'
import { stepType } from '../../lib/taskStory'

const NEW_MS = 5000

// Where new steps begin. They are new for some seconds, so that they arrive as light once and not again in another view.
function useNewSteps(length) {
  const [since, setSince] = useState(length)
  useEffect(() => { setTimeout(() => setSince(before => Math.max(before, length)), NEW_MS) }, [length])
  return since
}

// The files that this task read or changed, so that their names in a message can be opened.
function useFileLinks(task, steps, changes, { showFile, showChanges }) {
  const files = useMemo(() => [...new Set([
    ...changes.map(file => file.path), ...steps.filter(step => step.ok && (stepType(step) === 'edit' || step.tool === 'read')).map(step => step.target),
  ])], [steps, changes])
  return useMemo(() => ({
    name: task.projectName, files, open: path => changes.some(file => file.path === path) ? showChanges(path) : showFile(path),
  }), [task.projectName, files, changes, showFile, showChanges])
}

/** One task: the conversation about it, the work beside it, and what you want to do with the result. */
function TaskRoom({ id, task, steps, active, changes, loadChanges, reload, models, onChanged, onBack }) {
  const { view } = useCodingSpace()
  const { state } = task
  const box = useRef(null)
  const [narrow, room] = useNarrow()
  const [discarding, setDiscarding] = useState(false)
  const [editing, setEditing] = useState(() => Boolean(readDraft(planDraft(id))))
  const [picked, setPicked] = useState(task.model)
  const since = useNewSteps(steps.length)
  const model = knownModel(models, picked)
  const actions = useTaskActions({ id, model, onChanged, reload })
  const hasWork = useMemo(() => steps.some(step => ['edit', 'run', 'check'].includes(stepType(step))), [steps])
  const bench = useBench({ active, hasWork, hasChanges: task.files > 0, narrow })
  const links = useFileLinks(task, steps, changes.files, bench.actions)
  const place = useReadingPlace({ active, layout: `${view}/${bench.open}/${narrow}` })
  useEffect(() => setPicked(task.model), [task.model]) // the model at home may have taken over
  useEffect(() => setDiscarding(false), [state])

  const changed = useRef(onChanged)
  changed.current = onChanged
  // Only a new state is news for the list, not every poll of the same task.
  useEffect(() => changed.current(id, task), [id, state])

  const ask = async more => { await actions.ask(more); place.toEnd() }
  const askAbout = file => {
    if (narrow) bench.setOpen(false)
    box.current?.add(`About \`${file.path}\`: `)
  }
  const isEditing = state === 'planned' && editing

  return <BenchContext.Provider value={bench.actions}><ProjectFilesContext.Provider value={links}>
    <article ref={room} className="task-room" aria-label={taskTitle(task)} data-bench={(bench.open && !narrow) || undefined} data-active={active || undefined}>
      <RoomHead title={taskTitle(task)} task={task} bench={bench} canDiscard={state === 'answered' || state === 'added'} onDiscard={() => setDiscarding(true)} onBack={onBack} />
      <section className="task-talk" aria-label="Conversation">
        <div ref={place.ref} className="task-scroll" onScroll={place.onScroll}>
          <TaskThread steps={steps} view={view} active={active} at={bench.shown} since={since} leftOut={task.leftOut} />
          {isEditing && <PlanEditor task={task} busy={actions.busy} onBuild={actions.build} onLeave={() => setEditing(false)} />}
        </div>
        <TaskDock task={task} steps={steps} active={active} actions={actions} models={models} model={model} onModel={setPicked} box={box} away={place.away} onToEnd={place.toEnd} onAsk={ask}
          editing={isEditing} onEditPlan={() => setEditing(true)} discarding={discarding} setDiscarding={setDiscarding} />
      </section>
      {bench.open && <TaskBench bench={bench} task={task} steps={steps} active={active} changes={changes} onRefresh={loadChanges} narrow={narrow} onAsk={active || state === 'added' ? undefined : askAbout} />}
    </article>
  </ProjectFilesContext.Provider></BenchContext.Provider>
}

export default function TaskDetail({ id, ...more }) {
  const { task, error, ...loaded } = useProjectTask(id)
  if (!task) return <div className="task-room is-empty"><PixelMascot size="screen" state={error ? 'error' : 'thinking'} /><p>{error || 'Opening the task…'}</p></div>
  return <TaskRoom id={id} task={task} {...loaded} {...more} />
}
