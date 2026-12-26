import { useEffect, useState } from 'react'
import { readTaskFile } from '../lib/projectTasks'

const WAIT_MS = 120 // someone going through the work quickly does not need every file on the way

// A file of a task's copy as it is now. `version` changes when the file may have changed: it is then read again,
// and what was there stays until the new one is.
export function useTaskFile(id, path, version = 0) {
  const wanted = path ? `${id}:${path}` : ''
  const [state, setState] = useState({ wanted: '', file: null, error: '' })
  useEffect(() => {
    if (!wanted) return undefined
    let left = false
    const show = (file, error) => { if (!left) setState({ wanted, file, error }) }
    const timer = setTimeout(() => readTaskFile(id, path).then(file => show(file, ''), error => show(null, error.message)), WAIT_MS)
    return () => { left = true; clearTimeout(timer) }
  }, [wanted, version, id, path])
  return state.wanted === wanted ? { file: state.file, error: state.error, loading: false } : { file: null, error: '', loading: Boolean(wanted) }
}
