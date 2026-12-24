import { useId, useRef, useState } from 'react'
import { ArrowUp, Loader2 } from 'lucide-react'
import ModelSelect, { knownModel } from './ModelSelect'
import { keepDraft, readDraft } from '../../lib/taskDrafts'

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

/** Says what a model should do. For a new task it also chooses the project, and whether to plan first. */
export default function TaskForm({ projects, project, onProject, onNewProject, models, initial, placeholder, label, submitLabel, draft, onSubmit, autoFocus = false }) {
  const id = useId()
  const textarea = useRef(null)
  const [prompt, setPrompt] = useState(() => readDraft(draft))
  const [model, setModel] = useState(initial.model || '')
  const [planFirst, setPlanFirst] = useState(initial.planFirst ?? true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const chosenModel = knownModel(models, model)
  const colab = models.find(item => item.id === chosenModel && item.place === 'colab')
  const start = colab?.outOfUnits ? ' Your Colab units are used up, so the model on your home machine does it.'
    : colab && colab.state !== 'ready' ? ' Google Colab starts first, which takes a few minutes.' : ''
  const missing = !prompt.trim() ? (projects ? 'Write what should be done first.' : 'Write your message first.')
    : projects && !project ? 'Choose a project first.'
      : !chosenModel ? 'There is no model to work with. Look at Models.' : ''
  const write = text => { setPrompt(text); setError(''); keepDraft(draft, text) }
  const tryExample = example => { write(example.text); setPlanFirst(example.planFirst); textarea.current.focus() }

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
  const sendWithKeyboard = event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) void submit(event)
  }

  return <><form className="task-form" onSubmit={submit}>
    <label htmlFor={`${id}-prompt`} className="sr-only">{label}</label>
    <textarea ref={textarea} id={`${id}-prompt`} value={prompt} rows={projects ? 5 : 2} placeholder={placeholder} autoFocus={autoFocus} onChange={event => write(event.target.value)} onKeyDown={sendWithKeyboard} />
    <div className={projects ? 'task-form-row is-new' : 'task-form-row'}>
      {projects && <select aria-label="Project" value={project} onChange={event => event.target.value === NEW ? onNewProject() : onProject(event.target.value)}>
        {projects.map(item => <option key={item.id} value={item.id}>{item.name}{item.place === 'uploads' ? ' · uploaded' : ''}</option>)}
        <option value={NEW}>New project…</option>
      </select>}
      <ModelSelect models={models} value={chosenModel} onChange={setModel} />
      {projects && <span className="task-ways" role="radiogroup" aria-label="How to work">
        {WAYS.map(way => <label key={way.label} title={way.hint}>
          <input type="radio" name={`${id}-way`} checked={planFirst === way.planFirst} onChange={() => setPlanFirst(way.planFirst)} /><span>{way.label}</span>
        </label>)}
      </span>}
      {projects && <p className="task-way-hint">{WAYS.find(way => way.planFirst === planFirst).hint}{start}</p>}
      <button type="submit" className="orvyn-btn-lime" disabled={sending} title="Ctrl/⌘+Enter">
        {sending ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />}{submitLabel}
      </button>
    </div>
    {error && <p role="alert" className="task-problem">{error}</p>}
  </form>
  {projects && <div className="task-examples" role="group" aria-label="Examples" data-hidden={prompt ? '' : undefined}>
    {EXAMPLES.map(example => <button key={example.text} type="button" onClick={() => tryExample(example)}>{example.text}</button>)}
  </div>}</>
}
