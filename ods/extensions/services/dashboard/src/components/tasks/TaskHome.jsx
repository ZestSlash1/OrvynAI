import { useEffect, useRef, useState } from 'react'
import IgniteText from '../IgniteText'
import ComfortMenu from '../chat/ComfortControls'
import PixelMascot from '../PixelMascot'
import NewProject from './NewProject'
import ProjectNotes from './ProjectNotes'
import { ListToggle } from './RoomHead'
import TaskForm from './TaskForm'
import { useOptionalWorkbench } from '../workbench/WorkbenchContext'
import { useGaze } from '../../hooks/useGaze'
import { greeting, news } from '../../lib/greeting'
import { useLocalProfile } from '../../lib/localProfile'
import { openTask } from '../../lib/taskSelection'

// "shop has 3 changed files for you, and gym is on step 2 of 4." Each project leads to its task.
function News({ tasks }) {
  const { items, more } = news(tasks)
  if (!items.length) return <p className="home-news">What should be done today?</p>
  return <p className="home-news">{items.map((item, index) => <span key={item.id}>
    {index > 0 && (index === items.length - 1 && !more ? ', and ' : ', ')}
    <button type="button" onClick={() => openTask(item.id)}>{item.project}</button> {item.text}
  </span>)}{more > 0 && `, and ${more} more ${more === 1 ? 'waits' : 'wait'} in the list`}.</p>
}

/** Where a task begins: a hello, what is going on, and a box to say what should be done. */
export default function TaskHome({ tasks, projects, project, onProject, models, last, defaultModel, onStart, onMade, onDescribe }) {
  const profile = useLocalProfile()
  const page = useRef(null)
  const box = useRef(null)
  const [hello] = useState(() => greeting(profile.name, new Date().getHours()))
  const [making, setMaking] = useState(false)
  const [typing, setTyping] = useState(false)
  const [model, setModel] = useState(last.model || defaultModel)
  useGaze(page)
  // You come here to write, so the box is lit when you arrive. On a phone that would bring up the keyboard.
  const workbench = useOptionalWorkbench()
  const isShown = !workbench || workbench.codePane === 'hub'
  useEffect(() => { if (isShown && !globalThis.matchMedia?.('(pointer: coarse)').matches) box.current?.focus() }, [isShown, Boolean(project)])
  useEffect(() => {
    if (!typing) return undefined
    const timer = setTimeout(() => setTyping(false), 900)
    return () => clearTimeout(timer)
  }, [typing])
  const made = added => { onMade(added); setMaking(false) }

  return <section ref={page} className="task-home" aria-label="New task" data-typing={typing || undefined}>
    <header className="home-tools"><ListToggle /><ComfortMenu /></header>
    <div className="home-middle">
      <PixelMascot size="home" interactive className="home-orb" />
      <h2><IgniteText>{hello}</IgniteText></h2>
      <News tasks={tasks} />
      {project ? <>
        <TaskForm projects={projects} project={project.id} onProject={onProject} onNewProject={() => setMaking(true)} models={models} model={model} onModel={setModel} planFirst={last.planFirst} draft="new" label="What should be done?" submitLabel="Start" handle={box} onSubmit={onStart} onType={() => setTyping(true)}
          placeholder="Write what you want done…" />
        {making ? <NewProject onMade={made} onCancel={() => setMaking(false)} /> : <ProjectNotes key={project.id} project={project} onSaved={onDescribe} />}
      </> : <>
        <p className="home-news">There is no project on this server yet. Make one to begin.</p>
        <NewProject onMade={made} />
      </>}
    </div>
  </section>
}
