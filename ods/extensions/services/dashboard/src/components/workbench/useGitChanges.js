import { useCallback, useEffect, useRef, useState } from 'react'
import { getMachineGitDiff } from '../../lib/machinesApi'

const EMPTY = { loading: false, error: '', isGit: true, files: [] }

// The project's uncommitted changes, read once for every pane that shows them.
// `pulse` ticks while the project is open, faster while Orvyn is working.
export function useGitChanges(machineId, projectId, pulse = 0) {
  const [state, setState] = useState(EMPTY)
  const [request, setRequest] = useState(0)
  const shown = useRef('')
  const refresh = useCallback(() => setRequest(value => value + 1), [])

  useEffect(() => { shown.current = ''; setState(EMPTY) }, [machineId, projectId])

  useEffect(() => {
    if (!machineId || !projectId) return undefined
    const controller = new AbortController()
    setState(current => ({ ...current, loading: true }))
    getMachineGitDiff(machineId, projectId, { signal: controller.signal })
      .then(data => {
        const files = Array.isArray(data?.files) ? data.files : []
        const isGit = data?.is_git !== false
        // Unchanged answers keep the same list, so open diffs do not redraw.
        const next = JSON.stringify([isGit, files])
        const same = next === shown.current
        shown.current = next
        setState(current => ({ loading: false, error: '', isGit, files: same ? current.files : files }))
      })
      .catch(error => {
        if (error.name === 'AbortError') return
        setState(current => ({ ...current, loading: false, error: error.message || 'Could not read the changes' }))
      })
    return () => controller.abort()
  }, [machineId, projectId, pulse, request])

  return { ...state, refresh }
}
