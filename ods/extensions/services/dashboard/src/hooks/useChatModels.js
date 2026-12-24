import { useCallback, useEffect, useRef, useState } from 'react'
import { chooseChatModel, isChanging, readChatModels, stopColabModel } from '../lib/chatModels'

const POLL_MS = 3000
const WATCH_MS = 30000

// Which chat models there are and which one answers. It is read once, and then
// only while a model starts or stops, when the menu opens, and now and then while
// `watching`: a project task uses Colab units and can move to the model at home.
export function useChatModels(onActiveChange, watching = false) {
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(undefined)
  const reading = useRef(false)
  const changed = useRef(onActiveChange)
  changed.current = onActiveChange

  const show = useCallback(next => {
    setView(next)
    if (active.current !== undefined && active.current !== next.active) changed.current?.(next.active)
    active.current = next.active
  }, [])

  const refresh = useCallback(async () => {
    if (reading.current) return
    reading.current = true
    try {
      show(await readChatModels())
    } catch {
      // The menu keeps its last answer. Choosing a model reports its own errors.
    } finally {
      reading.current = false
    }
  }, [show])

  useEffect(() => { void refresh() }, [refresh])

  const changing = Boolean(view?.models.some(isChanging))
  useEffect(() => {
    if (!changing && !watching) return undefined
    const timer = setInterval(() => { if (changing || !document.hidden) void refresh() }, changing ? POLL_MS : WATCH_MS)
    return () => clearInterval(timer)
  }, [changing, watching, refresh])
  useEffect(() => { if (watching) void refresh() }, [watching, refresh])

  const act = useCallback(async work => {
    setBusy(true)
    setError('')
    try {
      show(await work())
    } catch (failure) {
      setError(failure.message)
      void refresh()
    } finally {
      setBusy(false)
    }
  }, [show, refresh])

  return {
    view, error, busy, refresh,
    offered: Boolean(view?.models.length),
    choose: useCallback((model, gpu) => act(() => chooseChatModel(model, gpu)), [act]),
    stop: useCallback(() => act(stopColabModel), [act]),
  }
}
