// Nothing you typed is lost without you saying so.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as machinesApi from '../../../lib/machinesApi'
import { forgetEditsInMemory } from '../../../lib/unsavedEdits'
import { codeEditor } from '../../../test/codeEditor'
import { useEditorTabs } from '../useEditorTabs'
import WorkbenchEditor from '../WorkbenchEditor'

const A = 'src/a.js'
const NO_VERSIONS = new Map()
const noop = () => {}
let disk, editor

function Page({ project = 'tide' }) {
  editor = useEditorTabs({ machineId: 'workshop', project, versions: NO_VERSIONS, pulse: 0, markSaved: noop, clearModified: noop })
  return <WorkbenchEditor project={project} machineId="workshop" editor={editor} mode="split" />
}
const code = () => codeEditor(A)
const text = async () => (await code()).value
async function typeInA() {
  act(() => editor.open(A))
  const file = await code()
  file.replace('one\nmine\n')
  expect(screen.getByText('Unsaved')).toBeVisible()
}

beforeEach(() => {
  localStorage.clear(); forgetEditsInMemory()
  disk = { content: 'one\n', version: 'v1' }
  vi.spyOn(machinesApi, 'readMachineFile').mockImplementation(async (machine, project) => {
    if (project !== 'tide' || !disk) throw Object.assign(new Error('Not found'), { status: 404 })
    return { ...disk, binary: false, size: 9 }
  })
  vi.spyOn(machinesApi, 'writeMachineFile').mockImplementation(async (machine, { content }) => { disk = { content, version: 'v2' }; return { version: 'v2' } })
})
afterEach(() => { vi.restoreAllMocks() })

it('is still there after a look at another project', async () => {
  const { rerender } = render(<Page />)
  await typeInA()
  rerender(<Page project={null} />)
  expect(screen.queryByRole('textbox', { name: `Editing ${A}` })).toBeNull()
  rerender(<Page />)
  expect(await text()).toBe('one\nmine\n')
  expect(screen.getByText('Unsaved')).toBeVisible()
})

it('is still there after a reload, and saves as usual', async () => {
  const { unmount } = render(<Page />)
  await typeInA()
  unmount(); forgetEditsInMemory()
  const again = render(<Page />)
  expect(await text()).toBe('one\nmine\n')
  await act(() => editor.save(A))
  expect(machinesApi.writeMachineFile).toHaveBeenCalledWith('workshop', { project: 'tide', path: A, content: 'one\nmine\n', base_version: 'v1' })
  again.unmount(); forgetEditsInMemory(); disk = { content: 'later\n', version: 'v3' }
  render(<Page />)
  expect(await text()).toBe('later\n')
})

it('lets you choose when Orvyn changed the file in the meantime', async () => {
  const { unmount } = render(<Page />)
  await typeInA()
  unmount(); forgetEditsInMemory(); disk = { content: 'from Orvyn\n', version: 'v2' }
  render(<Page />)
  expect(await text()).toBe('one\nmine\n')
  expect(screen.getByRole('alert')).toHaveTextContent('Orvyn changed this file on disk while you had unsaved edits.')
  vi.stubGlobal('confirm', () => true)
  fireEvent.click(screen.getByRole('button', { name: 'Load disk version' }))
  await waitFor(async () => expect(await text()).toBe('from Orvyn\n'))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  vi.unstubAllGlobals()
})

it('is still there when the file itself was deleted', async () => {
  const { unmount } = render(<Page />)
  await typeInA()
  unmount(); forgetEditsInMemory(); disk = null
  render(<Page />)
  expect(await text()).toBe('one\nmine\n')
  await waitFor(() => expect(screen.getByText('This file is no longer on disk. Save to recreate it.')).toBeVisible())
})

it('is gone when you close the file without saving', async () => {
  render(<Page />)
  await typeInA()
  vi.stubGlobal('confirm', () => true)
  act(() => editor.close(A))
  vi.unstubAllGlobals()
  act(() => editor.open(A))
  expect(await text()).toBe('one\n')
})

it('knows it was saved, also when you left before the save was done', async () => {
  let finish
  machinesApi.writeMachineFile.mockImplementation((machine, { content }) => new Promise(resolve => { finish = () => { disk = { content, version: 'v2' }; resolve({ version: 'v2' }) } }))
  const { rerender } = render(<Page />)
  await typeInA()
  act(() => { void editor.save(A) })
  rerender(<Page project={null} />)
  await act(async () => finish())
  rerender(<Page />)
  expect(await text()).toBe('one\nmine\n')
  expect(screen.getByText('Saved')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('asks before closing a file that cannot be opened right now', async () => {
  const { unmount } = render(<Page />)
  await typeInA()
  unmount(); forgetEditsInMemory()
  machinesApi.readMachineFile.mockRejectedValue(Object.assign(new Error('The machine is offline'), { status: 503 }))
  render(<Page />)
  expect(await screen.findByText('The machine is offline')).toBeVisible()
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  act(() => editor.close(A))
  vi.unstubAllGlobals()
  expect(confirm).toHaveBeenCalledOnce()
  expect(editor.tabs).toHaveLength(1)
})

it('asks before you leave when the browser cannot keep it', async () => {
  render(<Page />)
  const setItem = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (key.startsWith('orvyn.unsaved-edit')) throw new DOMException('full', 'QuotaExceededError')
    setItem.call(this, key, value)
  })
  const leave = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
  expect(leave()).toBe(false)
  await typeInA()
  expect(leave()).toBe(true)
  await act(() => editor.save(A))
  expect(leave()).toBe(false)
})
