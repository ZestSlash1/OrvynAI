import { useId, useState } from 'react'
import { ArrowUp, Loader2 } from 'lucide-react'

// Where each model runs, so that the choice also tells what it takes.
function modelOption(model) {
  if (model.place === 'home') return `${model.name} · ${model.state === 'ready' ? 'your home machine' : 'your home machine, not running'}`
  return `${model.name} · Google Colab${model.state === 'ready' ? ', on' : ', starts when needed'}`
}

/** Says what a model should do. For a new task it also chooses the project. */
export default function TaskForm({ projects, models, initial, placeholder, label, submitLabel, onSubmit, autoFocus = false }) {
  const id = useId()
  const [prompt, setPrompt] = useState(initial.prompt || '')
  const [project, setProject] = useState(initial.project || '')
  const [model, setModel] = useState(initial.model || '')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const chosenProject = projects && (projects.some(item => item.id === project) ? project : projects[0]?.id || '')
  const chosenModel = models.some(item => item.id === model) ? model : models[0]?.id || ''
  const ready = prompt.trim() && chosenModel && (!projects || chosenProject)

  const submit = async event => {
    event.preventDefault()
    if (!ready || sending) return
    setSending(true)
    setError('')
    try {
      await onSubmit({ prompt: prompt.trim(), project: chosenProject, model: chosenModel })
      setPrompt('')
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
    <textarea id={`${id}-prompt`} value={prompt} rows={projects ? 5 : 2} placeholder={placeholder} autoFocus={autoFocus} onChange={event => setPrompt(event.target.value)} onKeyDown={sendWithKeyboard} />
    <div className="task-form-row">
      {projects && <select aria-label="Project" value={chosenProject} onChange={event => setProject(event.target.value)}>
        {projects.map(item => <option key={item.id} value={item.id}>{item.name}{item.place === 'uploads' ? ' · uploaded' : ''}</option>)}
      </select>}
      <select aria-label="Model" value={chosenModel} onChange={event => setModel(event.target.value)}>
        {models.map(item => <option key={item.id} value={item.id}>{modelOption(item)}</option>)}
      </select>
      <button type="submit" className="orvyn-btn-lime" disabled={!ready || sending} title="Ctrl/⌘+Enter">
        {sending ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />}{submitLabel}
      </button>
    </div>
    {error && <p role="alert" className="task-problem">{error}</p>}
  </form>
}
