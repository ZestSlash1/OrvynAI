import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as machinesApi from '../../../lib/machinesApi'
import { forgetEditsInMemory } from '../../../lib/unsavedEdits'
import { useEditorTabs } from '../useEditorTabs'

// A machine's file list has no versions, so open files are followed one by one.
let disk
const missing = () => Object.assign(new Error('Not found'), { status: 404 })
const workspace = pulse => ({ machineId: 'workshop', project: 'tide', versions: new Map(), pulse, markSaved: vi.fn(), clearModified: vi.fn() })

async function setup() {
  disk = { content: 'one\n', version: 'v1', binary: false, size: 4 }
  vi.spyOn(machinesApi, 'readMachineFile').mockImplementation(async () => { if (!disk) throw missing(); return { ...disk } })
  const view = renderHook(({ pulse }) => useEditorTabs(workspace(pulse)), { initialProps: { pulse: 0 } })
  act(() => view.result.current.open('src/a.js'))
  await waitFor(() => expect(view.result.current.activeTab.saved).toBe('one\n'))
  let pulse = 0
  return { ...view, tick: () => view.rerender({ pulse: pulse += 1 }) }
}

describe('open files of a project on a machine', () => {
  beforeEach(() => { localStorage.clear(); forgetEditsInMemory() })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('stay as they are while nothing changed on disk', async () => {
    const { result, tick } = await setup()
    tick()
    await waitFor(() => expect(machinesApi.readMachineFile).toHaveBeenCalledTimes(2))
    expect(result.current.activeTab).toMatchObject({ content: 'one\n', missing: false, diskChanged: false })
  })

  it('take over what Orvyn wrote and mark the new lines', async () => {
    const { result, tick } = await setup()
    disk = { ...disk, content: 'one\ntwo\n', version: 'v2' }
    tick()
    await waitFor(() => expect(result.current.activeTab.content).toBe('one\ntwo\n'))
    expect(result.current.activeTab).toMatchObject({ version: 'v2', diskChanged: false })
    expect(result.current.activeTab.flash.lines).toEqual([2])
  })

  it('never replace unsaved typing, and say that the disk moved on', async () => {
    const { result, tick } = await setup()
    act(() => result.current.edit('src/a.js', 'mine\n'))
    disk = { ...disk, content: 'theirs\n', version: 'v2' }
    tick()
    await waitFor(() => expect(result.current.activeTab.diskChanged).toBe(true))
    expect(result.current.activeTab.content).toBe('mine\n')
  })

  it('say when the file is gone, and recover when it is back', async () => {
    const { result, tick } = await setup()
    const kept = disk
    disk = null
    tick()
    await waitFor(() => expect(result.current.activeTab.missing).toBe(true))
    disk = kept
    tick()
    await waitFor(() => expect(result.current.activeTab.missing).toBe(false))
  })

  it('come back after a page reload, once the page knows which machine they are on', async () => {
    localStorage.setItem('orvyn.workbench-tabs.v1', JSON.stringify({ tide: { paths: ['src/a.js'], active: 'src/a.js' } }))
    disk = { content: 'one\n', version: 'v1', binary: false, size: 4 }
    vi.spyOn(machinesApi, 'readMachineFile').mockImplementation(async () => ({ ...disk }))
    // Until then it looks in the uploads, where this project does not exist.
    let refuse
    const refusal = { ok: false, status: 404, text: async () => '{"detail":"Project not found"}', json: async () => ({ detail: 'Project not found' }) }
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { refuse = () => resolve(refusal) })))
    const { result, rerender } = renderHook(({ machine }) => useEditorTabs({ ...workspace(0), machineId: machine }), { initialProps: { machine: null } })
    await waitFor(() => expect(refuse).toBeTruthy())
    rerender({ machine: 'workshop' })
    await waitFor(() => expect(result.current.activeTab.saved).toBe('one\n'))
    await act(async () => refuse())
    expect(result.current.activeTab).toMatchObject({ path: 'src/a.js', content: 'one\n', missing: false })
  })

  it('stay open when the machine cannot be reached', async () => {
    const { result, tick } = await setup()
    machinesApi.readMachineFile.mockRejectedValue(Object.assign(new Error('Unreachable'), { status: 502 }))
    tick()
    await act(async () => {})
    expect(result.current.activeTab).toMatchObject({ content: 'one\n', missing: false, error: '' })
  })
})
