import { useCallback, useEffect, useState } from 'react'
import { isActive, readTask, readTaskChanges } from '../lib/projectTasks'

const POLL_MS = 2000

// One task with everything it did so far. New steps are added as they come in.
export function useProjectTask(id) {
  const [state, setState] = useState({ id, task: null, steps: [], error: '' })
  const [changes, setChanges] = useState({ files: [], loading: false, error: '' })
  const [round, setRound] = useState(0)
  const current = state.id === id ? state : { id, task: null, steps: [], error: '' }
  const active = current.task ? isActive(current.task) : true

  useEffect(() => {
    let timer = 0, left = false, next = 0
    const read = async () => {
      let again = true
      try {
        const answer = await readTask(id, next)
        if (left) return
        const from = next
        next = answer.next
        // The same list as long as nothing new was done, so that the conversation is not drawn again for nothing.
        setState(before => ({ id, task: answer.task, steps: from === 0 ? answer.steps : answer.steps.length ? [...before.steps, ...answer.steps] : before.steps, error: '' }))
        again = isActive(answer.task)
      } catch (error) {
        if (left) return
        setState(before => ({ ...(before.id === id ? before : { id, task: null, steps: [] }), error: error.message }))
        again = error.status !== 404
      }
      if (again) timer = setTimeout(read, POLL_MS)
    }
    void read()
    return () => { left = true; clearTimeout(timer) }
  }, [id, round])

  const loadChanges = useCallback(async () => {
    setChanges(before => ({ ...before, loading: true, error: '' }))
    try {
      setChanges({ files: await readTaskChanges(id), loading: false, error: '' })
    } catch (error) {
      setChanges({ files: [], loading: false, error: error.message })
    }
  }, [id])

  useEffect(() => {
    setChanges({ files: [], loading: false, error: '' })
    if (!active) void loadChanges()
  }, [id, active, loadChanges])

  return { ...current, active, changes, loadChanges, reload: useCallback(() => setRound(value => value + 1), []) }
}
