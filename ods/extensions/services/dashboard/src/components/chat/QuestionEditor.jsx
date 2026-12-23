import { useEffect, useRef, useState } from 'react'

// Edits a question in place. Sending continues in a new chat, because the reply
// that follows here, and the work it did, belong to the question as it was asked.
export default function QuestionEditor({ text, maxLength, onSend, onCancel }) {
  const [draft, setDraft] = useState(text)
  const field = useRef(null)
  const ready = draft.trim() && draft.trim() !== text.trim() && draft.length <= maxLength
  useEffect(() => { field.current.focus(); field.current.setSelectionRange(text.length, text.length) }, [text])
  useEffect(() => { field.current.style.height = 'auto'; field.current.style.height = `${field.current.scrollHeight}px` }, [draft])
  return <form className="orvyn-question-editor" onSubmit={event => { event.preventDefault(); if (ready) onSend(draft.trim()) }}>
    <textarea ref={field} rows={1} aria-label="Edit your question" value={draft} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel() }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.currentTarget.form.requestSubmit() }
      }} />
    <p>Continues in a new chat. This one stays as it is, and so do files Orvyn already changed.</p>
    <div>
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="submit" disabled={!ready}>Send in a new chat</button>
    </div>
  </form>
}
