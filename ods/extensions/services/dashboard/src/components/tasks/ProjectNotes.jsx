import { useId, useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { describeProject } from '../../lib/projectTasks'

/** What every task in a project should know, and how Orvyn checks the work there. */
export default function ProjectNotes({ project, onSaved }) {
  const id = useId()
  const [notes, setNotes] = useState(project.notes || '')
  const [checks, setChecks] = useState(project.checks || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const changed = notes.trim() !== (project.notes || '') || checks.trim() !== (project.checks || '')

  const save = async event => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      onSaved(project.id, await describeProject({ project: project.id, notes, checks }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setSaving(false)
    }
  }

  return <details className="task-notes">
    <summary><ChevronRight size={13} className="task-step-arrow" aria-hidden="true" />Notes for {project.name}{(project.notes || project.checks) && <small>saved</small>}</summary>
    <form onSubmit={save}>
      <label htmlFor={`${id}-notes`}>What should every task know?</label>
      <textarea id={`${id}-notes`} rows={4} maxLength={8000} value={notes} onChange={event => setNotes(event.target.value)} placeholder="For example: prices are in cents. Text on the page is in German. Never change the files in /legacy." />
      <label htmlFor={`${id}-checks`}>How is the work checked?</label>
      <textarea id={`${id}-checks`} className="is-code" rows={2} maxLength={2000} value={checks} onChange={event => setChecks(event.target.value)} placeholder={'Leave empty to use the project’s own tests, linter and build.\nOr write commands, one on each line.'} />
      <div><button type="submit" className="orvyn-btn-ghost" disabled={!changed || saving}>{saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}{changed || saving ? 'Save notes' : 'Saved'}</button></div>
      {error && <p role="alert" className="task-problem">{error}</p>}
    </form>
  </details>
}
