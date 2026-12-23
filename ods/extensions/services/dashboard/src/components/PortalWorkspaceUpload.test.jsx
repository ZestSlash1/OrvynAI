import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import {getActiveProject, publishConversationContext, setActiveProject} from '../lib/orvynWorkbench'
import PortalWorkspaceUpload from './PortalWorkspaceUpload'

const lists = () => fetch.mock.calls.filter(([url]) => url === '/api/pixel/workspace/uploads')
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => ({ok:true, json:async() => ({uploads:[{name:'photos', kind:'folder', files:3, bytes:10}]})})))
})
afterEach(() => { publishConversationContext(null); vi.unstubAllGlobals() })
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
