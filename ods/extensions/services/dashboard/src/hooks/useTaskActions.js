import { useState } from 'react'
import { actOnTask, askForMore, buildPlan } from '../lib/projectTasks'

const GO_ON = 'Go on where you stopped.'

// What you can do with a task. A refusal is kept to be shown, in the server's own words.
export function useTaskActions({ id, model, onChanged, reload }) {
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState('')

  const attempt = async (request, leaves = false) => {
    setBusy(true)
    setRefusal('')
    try {
      onChanged(id, await request())
      if (!leaves) reload()
      return true
    } catch (failure) {
      setRefusal(failure.message)
      return false
    } finally {
      setBusy(false)
    }
  }
  return {
    busy, refusal,
    act: action => attempt(() => actOnTask(id, action), action === 'discard'),
    build: plan => attempt(() => buildPlan(id, { plan, model })),
    goOn: () => attempt(() => askForMore(id, { prompt: GO_ON, model })),
    // The message box shows its own refusals, so that nothing you wrote is lost.
    ask: async more => {
      onChanged(id, await askForMore(id, more))
      setRefusal('')
      reload()
    },
  }
}
