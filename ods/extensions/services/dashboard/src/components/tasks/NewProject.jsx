import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { createProject } from '../../lib/projectTasks'

// The last part of a repository's address is what people call it.
const nameFrom = address => address.trim().replace(/\/+$/, '').replace(/\.git$/, '').split('/').slice(4).pop() || ''

/** Makes a project to work in: an empty one, or a copy of a repository. */
export default function NewProject({ onMade, onCancel }) {
  const id = useId()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [making, setMaking] = useState(false)
  const [error, setError] = useState('')
  const chosenName = name.trim() || nameFrom(address)

  const make = async event => {
    event.preventDefault()
    if (!chosenName || making) return
    setMaking(true)
    setError('')
    try {
      onMade(await createProject({ name: chosenName, address: address.trim() }))
    } catch (failure) {
      setError(failure.message)
      setMaking(false)
    }
  }

  return <form className="task-new-project" aria-label="New project" onSubmit={make}>
    <label htmlFor={`${id}-name`}>Name</label>
    <input id={`${id}-name`} type="text" autoFocus autoComplete="off" maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder={nameFrom(address) || 'my-shop'} />
    <label htmlFor={`${id}-address`}>Copy it from GitHub or another git server <small>optional</small></label>
    <input id={`${id}-address`} type="url" autoComplete="off" maxLength={500} value={address} onChange={event => setAddress(event.target.value)} placeholder="https://github.com/name/project" />
    <div>
      <button type="submit" className="orvyn-btn-ghost" disabled={!chosenName || making}>{making && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}{address.trim() ? 'Copy the project' : 'Make an empty project'}</button>
      {onCancel && <button type="button" className="orvyn-btn-ghost" disabled={making} onClick={onCancel}>Cancel</button>}
    </div>
    {error && <p role="alert" className="task-problem">{error}</p>}
  </form>
}
