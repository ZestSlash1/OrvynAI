import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishAgentActivity, setActiveProject } from '../../../lib/orvynWorkbench'
import { useWorkspace } from '../useWorkspace'

const row = path => ({ path, name: path.split('/').pop(), type: 'file' })
const reply = (body, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body })
let answers
const treeCalls = () => fetch.mock.calls.filter(([url]) => String(url).includes('/tree')).length

describe('the file list of a project', () => {
  beforeEach(() => {
    localStorage.clear()
    setActiveProject('tide')
    answers = {}
    vi.stubGlobal('fetch', vi.fn(async url => {
      const kind = String(url).includes('/workspace/tree') ? 'uploads' : String(url).includes('/tree') ? 'machine' : ''
      return kind ? answers[kind]() : reply({ uploads: [], projects: [] })
    }))
  })
  afterEach(() => { publishAgentActivity(false); vi.unstubAllGlobals() })

  it('ignores a late answer about the place it looked before', async () => {
    let late
    answers.uploads = () => new Promise(resolve => { late = () => resolve(reply({ detail: 'Project not found' }, 404)) })
    answers.machine = () => reply({ entries: [row('src.js')] })
    const { result, rerender } = renderHook(({ machine }) => useWorkspace(machine), { initialProps: { machine: null } })
    await waitFor(() => expect(late).toBeTruthy())
    rerender({ machine: 'workshop' })
    await waitFor(() => expect(result.current.tree?.children).toHaveLength(1))
    await act(async () => late())
    expect(result.current.treeError).toBe('')
    expect(result.current.tree.children).toHaveLength(1)
    expect(result.current.loading).toBe(false)
  })

  it('reads a machine again only when Orvyn has finished or you come back', async () => {
    answers.machine = () => reply({ entries: [row('src.js')] })
    const { result } = renderHook(() => useWorkspace('workshop'))
    await waitFor(() => expect(result.current.tree).toBeTruthy())
    const before = treeCalls()
    act(() => publishAgentActivity(true))
    await act(async () => {})
    expect(treeCalls()).toBe(before)
    answers.machine = () => reply({ entries: [row('src.js'), row('new.js')] })
    act(() => publishAgentActivity(false))
    await waitFor(() => expect(result.current.tree.children).toHaveLength(2))
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(treeCalls()).toBe(before + 2))
  })
})
