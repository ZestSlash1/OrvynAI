import { useId, useState } from 'react'
import { ArrowUp, Loader2 } from 'lucide-react'
import ModelSelect, { knownModel } from './ModelSelect'
import { keepDraft, readDraft } from '../../lib/taskDrafts'

const NEW = 'new' // no project has this id: they all have a slash in it
const WAYS = [
  { planFirst: true, label: 'Plan first', hint: 'You approve a plan, then it is done step by step. Best for anything larger.' },
  { planFirst: false, label: 'Do it now', hint: 'For small changes and questions.' },
]

/** Says what a model should do. For a new task it also chooses the project, and whether to plan first. */
export default function TaskForm({ projects, project, onProject, onNewProject, models, initial, placeholder, label, submitLabel, draft, onSubmit, autoFocus = false }) {
  const id = useId()
  const [prompt, setPrompt] = useState(() => readDraft(draft))
  const [model, setModel] = useState(initial.model || '')
  const [planFirst, setPlanFirst] = useState(initial.planFirst ?? true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const chosenModel = knownModel(models, model)
  const ready = prompt.trim() && chosenModel && (!projects || project)
  const write = text => { setPrompt(text); keepDraft(draft, text) }

  const submit = async event => {
    event.preventDefault()
    if (!ready || sending) return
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

  return <form className="task-form" onSubmit={submit}>
    <label htmlFor={`${id}-prompt`} className="sr-only">{label}</label>
    <textarea id={`${id}-prompt`} value={prompt} rows={projects ? 5 : 2} placeholder={placeholder} autoFocus={autoFocus} onChange={event => write(event.target.value)} onKeyDown={sendWithKeyboard} />
    <div className="task-form-row">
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
      {projects && <p className="task-way-hint">{WAYS.find(way => way.planFirst === planFirst).hint}</p>}
      <button type="submit" className="orvyn-btn-lime" disabled={!ready || sending} title="Ctrl/⌘+Enter">
        {sending ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />}{submitLabel}
      </button>
    </div>
    {error && <p role="alert" className="task-problem">{error}</p>}
  </form>
}
