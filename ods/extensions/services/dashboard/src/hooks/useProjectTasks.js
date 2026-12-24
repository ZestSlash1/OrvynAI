import { useCallback, useEffect, useRef, useState } from 'react'
import { isActive, listTaskProjects, listTasks } from '../lib/projectTasks'

const BUSY_MS = 3000
const QUIET_MS = 30000
const CHANGED_EVENT = 'orvyn:project-tasks-changed'

// All project tasks, read again while the page is open: often while one is being worked on.
export function useProjectTasks() {
  const [tasks, setTasks] = useState(null)
  const [projects, setProjects] = useState([])
  const [error, setError] = useState('')
  const reading = useRef(false)

  const refresh = useCallback(async () => {
    if (reading.current) return
    reading.current = true
    try {
      setTasks(await listTasks())
      setError('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      reading.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
    listTaskProjects().then(setProjects, () => setProjects([]))
  }, [refresh])

  // The sidebar and the Projects page each have a list. What changes in one shows in the other at once.
  useEffect(() => {
    const onChanged = () => void refresh()
    window.addEventListener(CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(CHANGED_EVENT, onChanged)
  }, [refresh])

  const busy = Boolean(tasks?.some(isActive))
  useEffect(() => {
    if (!tasks) return undefined
    const timer = setInterval(() => { if (!document.hidden) void refresh() }, busy ? BUSY_MS : QUIET_MS)
    return () => clearInterval(timer)
  }, [Boolean(tasks), busy, refresh]) // the tasks themselves change on every poll

  // Shows an answer at once, instead of at the next reading.
  const replace = useCallback((id, task) => {
    setTasks(current => {
      const others = (current || []).filter(other => other.id !== id)
      return task ? [task, ...others].sort((a, b) => b.createdAt - a.createdAt) : others
    })
    window.dispatchEvent(new Event(CHANGED_EVENT))
  }, [])

  const addProject = useCallback(project => setProjects(current => [...current, project].sort((a, b) => a.name.localeCompare(b.name))), [])
  const describe = useCallback((id, words) => setProjects(current => current.map(project => project.id === id ? { ...project, ...words } : project)), [])

  return { tasks: tasks || [], offered: Array.isArray(tasks), known: Array.isArray(tasks) || Boolean(error), projects, error, refresh, replace, describe, addProject }
}
