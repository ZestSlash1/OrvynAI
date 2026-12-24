import { act, fireEvent, render, screen, within } from '@testing-library/react'
import SidebarTasks from './SidebarTasks'
import { forgetSelection, useTaskSelection } from '../../lib/taskSelection'

const workbench = vi.hoisted(() => ({ codePane: 'hub' }))
vi.mock('../workbench/WorkbenchContext', () => ({ useOptionalWorkbench: () => workbench }))

const task = (id, project, state, createdAt, more = {}) => ({
  id, project: `server/${project}`, projectName: project, state, createdAt, updatedAt: createdAt, asked: [`Task ${id}`], note: '', files: 0, turn: 'ask', plan: '', planSteps: [], ...more,
})
const Selection = () => { const { id, project } = useTaskSelection(); return <output>{id || project || 'new'}</output> }
let tasks

beforeEach(() => {
  forgetSelection()
  workbench.codePane = 'hub'
  tasks = [task('a', 'shop', 'review', 10, { files: 2 }), task('b', 'blog', 'working', 30, { note: 'Step 2 of 3: Search' }), task('c', 'shop', 'added', 20)]
  vi.stubGlobal('fetch', vi.fn(async url => ({ ok: Boolean(tasks), status: tasks ? 200 : 503, json: async () => url.endsWith('/projects') ? { projects: [] } : { tasks } })))
})
afterEach(() => vi.unstubAllGlobals())

it('lists the tasks below their projects, the project used last on top, with how each one stands', async () => {
  render(<SidebarTasks onOpen={() => {}} />)
  await screen.findByText('shop')
  expect([...document.querySelectorAll('.rail-project > summary > span')].map(item => item.textContent)).toEqual(['blog', 'shop'])
  expect(screen.getByRole('button', { name: /Task b, Step 2 of 3: Search/ })).toBeVisible()
  expect(screen.getByRole('button', { name: /Task a, Ready to look at, 2 files changed/ }).querySelector('.orvyn-status-dot-unread')).not.toBeNull()
  expect(screen.getByRole('button', { name: /Task c, Added/ })).toBeVisible()
})

it('opens a task, or a new one in that project', async () => {
  const onOpen = vi.fn()
  render(<><SidebarTasks onOpen={onOpen} /><Selection /></>)
  fireEvent.click(await screen.findByRole('button', { name: /Task a/ }))
  expect(screen.getByRole('status')).toHaveTextContent('a')
  expect(screen.getByRole('button', { name: /Task a/ })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('button', { name: 'New task in blog' }))
  expect(screen.getByRole('status')).toHaveTextContent('server/blog')
  fireEvent.click(screen.getByRole('button', { name: 'New project task' }))
  expect(screen.getByRole('status')).toHaveTextContent('new')
  expect(onOpen).toHaveBeenCalledTimes(3)
})

it('marks no task as open while you look at something else', async () => {
  workbench.codePane = null
  render(<SidebarTasks onOpen={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: /Task a/ }))
  expect(screen.getByRole('button', { name: /Task a/ })).not.toHaveAttribute('aria-current')
})

it('shows five tasks of a project until you ask for more', async () => {
  tasks = Array.from({ length: 7 }, (_, index) => task(`t${index}`, 'shop', 'answered', index))
  render(<SidebarTasks onOpen={() => {}} />)
  const more = await screen.findByRole('button', { name: 'Show more (2)' })
  expect(screen.getAllByRole('button', { name: /^Task t/ })).toHaveLength(5)
  fireEvent.click(more)
  expect(screen.getAllByRole('button', { name: /^Task t/ })).toHaveLength(7)
})

it('stays away where project tasks are not set up, and explains itself when there are none', async () => {
  tasks = null
  const { container, unmount } = render(<SidebarTasks onOpen={() => {}} />)
  await act(async () => {})
  expect(container).toBeEmptyDOMElement()
  unmount()
  tasks = []
  render(<SidebarTasks onOpen={() => {}} />)
  expect(within(await screen.findByText('Project tasks')).getByRole('button', { name: 'New project task' })).toBeVisible()
  expect(screen.getByText('Hand Orvyn a task in one of your projects.')).toBeVisible()
})
