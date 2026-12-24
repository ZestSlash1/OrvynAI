import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'

const workbench = vi.hoisted(() => ({ openHub: vi.fn(), setMode: vi.fn() }))
vi.mock('./workbench/WorkbenchContext', () => ({ useOptionalWorkbench: () => workbench }))
vi.mock('./tasks/SidebarTasks', () => ({ default: ({ onOpen }) => <button onClick={onOpen}>A task</button> }))
vi.mock('./ODSLogo', () => ({ default: () => null }))
vi.mock('./PixelConversationNavigation', () => ({ default: () => null }))
vi.mock('../plugins/registry', () => ({ getSidebarExternalLinks: () => [], getSidebarNavItems: () => [] }))

const Location = () => <output data-testid="location">{useLocation().pathname}</output>
beforeEach(() => { workbench.openHub.mockClear(); vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] }))) })
afterEach(() => vi.unstubAllGlobals())

it('opens the projects and tasks from the open menu, from any page, and closes the menu on a phone', () => {
  const close = vi.fn()
  render(<MemoryRouter initialEntries={['/models']}><Sidebar status={{}} onMobileClose={close} /><Location /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
  expect(workbench.openHub).toHaveBeenCalledOnce()
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  expect(close).toHaveBeenCalled()
})

it('opens a task from any page', () => {
  render(<MemoryRouter initialEntries={['/models']}><Sidebar status={{}} /><Location /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'A task' }))
  expect(workbench.openHub).toHaveBeenCalledOnce()
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
})
