import { useId, useImperativeHandle, useRef, useState } from 'react'
import { ArrowUp, Folder, Loader2 } from 'lucide-react'
import ModelSelect, { knownModel } from './ModelSelect'
import PanelSelect from '../PanelSelect'
import RimLight from '../RimLight'
import CaretLight from '../motion/CaretLight'
import SlideMark from '../motion/SlideMark'
import { useComposerGlow } from '../../hooks/useComposerGlow'
import { keepDraft, readDraft } from '../../lib/taskDrafts'
import { shouldSendMessage, usePixelSendKey } from '../../lib/usePixelSendKey'

const NEW = 'new' // no project has this id: they all have a slash in it
const WAYS = [
  { planFirst: true, label: 'Plan first', hint: 'You approve a plan, then it is done step by step. Best for anything larger.' },
  { planFirst: false, label: 'Do it now', hint: 'For small changes and questions.' },
]

// They fill the box, for a first task or to see what a task can be.
const EXAMPLES = [
  { text: 'Explain how this project works', planFirst: false },
  { text: 'Find a bug and fix it', planFirst: true },
  { text: 'Add missing tests', planFirst: true },
]

// What the model needs before it can begin.
function beginning(models, id) {
  const colab = models.find(model => model.id === id && model.place === 'colab')
  if (colab?.outOfUnits) return ' Your Colab units are used up, so the model on your home machine does it.'
  return colab && colab.state !== 'ready' ? ' Google Colab starts first, which takes a few minutes.' : ''
}

function Ways({ name, planFirst, onChange }) {
  return <span className="task-ways" role="radiogroup" aria-label="How to work">
    {WAYS.map(way => <label key={way.label} title={way.hint}>
      <input type="radio" name={name} checked={planFirst === way.planFirst} onChange={() => onChange(way.planFirst)} /><span>{way.label}</span>
    </label>)}
    <SlideMark />
  </span>
}

/**
 * Says what a model should do. For a new task it also chooses the project, and whether to plan first.
 * Through `handle`, other parts of the page can put something into the box, or the cursor.
 */
export default function TaskForm({ projects, project, onProject, onNewProject, models, model, onModel, planFirst: usually = true, placeholder, label, submitLabel, draft, onSubmit, onType, handle }) {
  const id = useId()
  const textarea = useRef(null)
  const [prompt, setPrompt] = useState(() => readDraft(draft))
  const [planFirst, setPlanFirst] = useState(usually)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const sendKey = usePixelSendKey()
  const chosenModel = knownModel(models, model)
  const missing = !prompt.trim() ? (projects ? 'Write what should be done first.' : 'Write your message first.')
    : projects && !project ? 'Choose a project first.'
      : !chosenModel ? 'There is no model to work with. Look at Models.' : ''
  const write = text => { setPrompt(text); setError(''); keepDraft(draft, text); onType?.(text) }
  const tryExample = example => { write(example.text); setPlanFirst(example.planFirst); textarea.current.focus() }
  useImperativeHandle(handle, () => ({
    add: text => { write(prompt.trim() ? `${prompt.trimEnd()}\n${text}` : text); textarea.current.focus() },
    focus: () => textarea.current.focus({ preventScroll: true }),
  }))

  const submit = async event => {
    event.preventDefault()
    if (sending) return
    if (missing) { // say so: a button that only looks switched off explains nothing
      setError(missing)
      textarea.current.focus()
      return
    }
    setSending(true)
    setError('')
    try {
      await onSubmit({ prompt: prompt.trim(), project, model: chosenModel, planFirst })
      write('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setSending(false)
    }
  }
  const glow = useComposerGlow()
  const sendWithKeyboard = event => { if (shouldSendMessage(event, sendKey.mode)) void submit(event) }

  return <>
    <form ref={glow} className="orvyn-composer-card portal-glass-composer task-box" data-new={projects ? '' : undefined} onSubmit={submit}>
      <RimLight />
      <CaretLight />
      <label htmlFor={`${id}-prompt`} className="sr-only">{label}</label>
      <textarea ref={textarea} id={`${id}-prompt`} value={prompt} rows={projects ? 3 : 1} placeholder={placeholder} onChange={event => write(event.target.value)} onKeyDown={sendWithKeyboard} />
      <div className="task-box-row">
        {projects && <PanelSelect label="Project" icon={Folder} className="task-pick is-project" value={project} onChange={value => value === NEW ? onNewProject() : onProject(value)}
          options={[...projects.map(item => ({ value: item.id, label: item.name, note: item.place === 'uploads' ? 'Uploaded' : undefined })), { value: NEW, label: 'New project…' }]} />}
        {projects && <Ways name={`${id}-way`} planFirst={planFirst} onChange={setPlanFirst} />}
        <span className="task-box-end">
          <ModelSelect models={models} value={chosenModel} onChange={onModel} />
          <button type="submit" className="task-send" aria-label={submitLabel} title={`${submitLabel} (${sendKey.mode === 'mod-enter' ? 'Ctrl/⌘+Enter' : 'Enter'})`} disabled={sending}>
            {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={17} aria-hidden="true" />}
          </button>
        </span>
      </div>
      {error && <p role="alert" className="task-problem">{error}</p>}
    </form>
    {projects && <>
      <p className="task-way-hint">{WAYS.find(way => way.planFirst === planFirst).hint}{beginning(models, chosenModel)}</p>
      <div className="task-examples" role="group" aria-label="Examples" data-hidden={prompt ? '' : undefined}>
        {EXAMPLES.map(example => <button key={example.text} type="button" onClick={() => tryExample(example)}>{example.text}</button>)}
      </div>
    </>}
  </>
}
