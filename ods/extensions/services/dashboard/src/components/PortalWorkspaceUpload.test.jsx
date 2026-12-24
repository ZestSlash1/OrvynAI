import {act, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {getActiveProject, publishConversationContext, setActiveProject} from '../lib/orvynWorkbench'
import PortalWorkspaceUpload from './PortalWorkspaceUpload'
import UploadProgress from './UploadProgress'
import {dismissUpload} from '../lib/chatUpload'
import {uploadWorkspaceFiles} from '../lib/workspaceUploader'

vi.mock('../lib/workspaceUploader', async original => ({...await original(), uploadWorkspaceFiles:vi.fn()}))

const lists = () => fetch.mock.calls.filter(([url]) => url === '/api/pixel/workspace/uploads')
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => ({ok:true, json:async() => ({uploads:[{name:'photos', kind:'folder', files:3, bytes:10}]})})))
})
afterEach(() => { act(() => dismissUpload()); publishConversationContext(null); vi.unstubAllGlobals() })
const settled = async count => { await waitFor(() => expect(lists()).toHaveLength(count)); await new Promise(resolve => setTimeout(resolve)) }

it('keeps the project of a machine chosen, on opening the page and on opening the list', async () => {
  setActiveProject('tide-table')
  publishConversationContext({machineId:'workshop', projectId:'tide-table'})
  render(<PortalWorkspaceUpload onInsert={() => {}}/>)
  await settled(1)
  expect(getActiveProject()).toBe('tide-table')
  fireEvent.click(screen.getByRole('button', {name:/project|tide-table/i}))
  await settled(2)
  expect(getActiveProject()).toBe('tide-table')
})

it('still lets go of an uploaded folder that was deleted', async () => {
  setActiveProject('gone')
  render(<PortalWorkspaceUpload onInsert={() => {}}/>)
  await waitFor(() => expect(getActiveProject()).toBe(''))
})

const file = (path, size) => Object.defineProperties(new File([], path.split('/').pop()), {webkitRelativePath:{value:path}, size:{value:size}})
const GB = 1024 ** 3
const chooseFolder = files => fireEvent.change(screen.getByLabelText('Add project folder'), {target:{files}})
async function openWithDeps(files) {
  uploadWorkspaceFiles.mockReset().mockReturnValue(new Promise(() => {}))
  render(<><UploadProgress/><PortalWorkspaceUpload onInsert={() => {}}/></>)
  await settled(1)
  fireEvent.click(screen.getByRole('button', {name:'Project workspace'}))
  fireEvent.click(screen.getByRole('checkbox', {name:/packages and build folders/}))
  chooseFolder(files)
}

it('asks before it sends gigabytes that can be made again, and sends only the code if you say so', async () => {
  await openWithDeps([file('my-app/src/main.rs', 2000), file('my-app/target/debug/my-app', 13 * GB)])
  expect(uploadWorkspaceFiles).not.toHaveBeenCalled()
  expect(screen.getByRole('group', {name:'Before uploading'})).toHaveTextContent(/13(\.0)? GB of 13(\.0)? GB in my-app are packages and build folders/)
  fireEvent.click(screen.getByRole('button', {name:'Send only the code'}))
  expect(uploadWorkspaceFiles.mock.calls[0][1]).toMatchObject({isFolder:true, includeDeps:false})
})

it('does not ask about a small folder, and shows how far it is with a way to stop', async () => {
  await openWithDeps([file('app/src/a.js', 10), file('app/node_modules/x.js', 5000)])
  const [files, options] = uploadWorkspaceFiles.mock.calls[0]
  expect([files.length, options.includeDeps]).toEqual([2, true])
  act(() => options.onProgress({label:'app', doneFiles:1200, totalFiles:53795, doneBytes:GB, totalBytes:14 * GB, skipped:0}))
  expect(screen.getByRole('status')).toHaveTextContent(/app 1,200 of 53,795 files · 1(\.0)? GB of 14(\.0)? GB/)
  fireEvent.click(screen.getByRole('button', {name:'Cancel upload'}))
  expect(options.signal.aborted).toBe(true)
})

it('goes on while the message box is away, and can still be stopped', async () => {
  let finish
  uploadWorkspaceFiles.mockReset().mockReturnValue(new Promise(resolve => { finish = resolve }))
  const onInsert = vi.fn()
  const box = render(<PortalWorkspaceUpload onInsert={onInsert}/>)
  await settled(1)
  chooseFolder([file('app/src/a.js', 10)])
  act(() => uploadWorkspaceFiles.mock.calls[0][1].onProgress({label:'app', doneFiles:0, totalFiles:1, doneBytes:0, totalBytes:10, skipped:0}))
  box.unmount() // Orvyn replies, and its progress takes the place of the box
  render(<UploadProgress/>)
  expect(screen.getByRole('status')).toHaveTextContent('app 0 of 1 files')
  expect(screen.getByRole('button', {name:'Cancel upload'})).toBeVisible()
  const leave = new Event('beforeunload', {cancelable:true})
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(true)
  await act(async () => finish({selectedName:'app', composerNote:'I added app.'}))
  expect(screen.queryByRole('status')).toBeNull()
  expect(onInsert).toHaveBeenCalledWith('I added app.')
  expect(getActiveProject()).toBe('app')
  const later = new Event('beforeunload', {cancelable:true})
  window.dispatchEvent(later)
  expect(later.defaultPrevented).toBe(false)
})
