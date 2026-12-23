import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ProjectsHome from './ProjectsHome'

vi.mock('../workbench/ProjectsHub', () => ({ default: () => <p>Chats and files of your projects</p> }))

const MODELS = {
  active: 'qwen', chosen: 'qwen',
  models: [{ id: 'qwen', name: 'Qwen4 35B', place: 'home', state: 'ready' }, { id: 'glimmer', name: 'Muse Glimmer', place: 'colab', state: 'off' }],
}
const TASK = {
  id: '20261223-0123abcd', project: 'server/shop', projectName: 'shop', model: 'qwen', modelName: 'Qwen4 35B', asked: ['Add a discount\nwith tests'], state: 'review', note: '', error: '',
  summary: 'I added **a discount**.', leftOut: ['.env'], files: 1, additions: 2, deletions: 1, createdAt: 1000, updatedAt: Date.now() / 1000 - 120,
}
const STEPS = [
  { at: 1, kind: 'ask', text: 'Add a discount\nwith tests', model: 'Qwen4 35B' },
  { at: 2, kind: 'tool', tool: 'read', target: 'src/cart.js', ok: true, seconds: 0 },
  { at: 3, kind: 'tool', tool: 'bash', target: 'npm test', ok: false, seconds: 4.2, output: '1 failing' },
  { at: 4, kind: 'say', text: 'I added **a discount**.' },
]
const FILES = [{ path: 'src/cart.js', status: 'M', additions: 2, deletions: 1, patch: 'diff --git a/src/cart.js b/src/cart.js\n--- a/src/cart.js\n+++ b/src/cart.js\n@@ -1,1 +1,2 @@\n-old\n+new\n+line\n' }]
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })

let tasks, steps, models, answers
const posts = () => fetch.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => [url.replace('/api/project-tasks', ''), JSON.parse(options.body)])

beforeEach(() => {
  localStorage.clear()
  tasks = [TASK]
  steps = STEPS
  models = MODELS
  answers = {}
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url === '/api/chat-models') return reply(models)
    const [path, query] = url.replace('/api/project-tasks', '').split('?')
    if (options?.method === 'POST') return answers[path]?.() ?? reply({ detail: `unexpected ${path}` }, 500)
    if (path === '') return tasks ? reply({ tasks }) : reply({ detail: 'off' }, 404)
    if (path === '/projects') return reply({ projects: [{ id: 'server/shop', name: 'shop', place: 'server' }, { id: 'uploads/site', name: 'site', place: 'uploads' }] })
    if (path.endsWith('/changes')) return reply({ files: FILES })
    const after = Number(new URLSearchParams(query).get('after'))
    return reply({ task: tasks.find(task => path === `/${task.id}`), steps: steps.slice(after), next: steps.length })
  }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const openTask = async () => fireEvent.click(await screen.findByRole('button', { name: /Add a discount/ }))

it('shows only the usual page where tasks are not set up', async () => {
  tasks = null
  render(<ProjectsHome />)
  await act(async () => {})
  expect(screen.getByText('Chats and files of your projects')).toBeVisible()
  expect(screen.queryByRole('tab')).toBeNull()
})

it('starts a task in a project with the model you choose, and remembers both', async () => {
  tasks = []
  const { unmount } = render(<ProjectsHome />)
  const start = await screen.findByRole('button', { name: 'Start' })
  expect(start).toBeDisabled()
  expect(screen.getByRole('option', { name: 'Muse Glimmer · Google Colab, starts when needed' })).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('What should be done?'), { target: { value: '  Add a discount  ' } })
  fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'uploads/site' } })
  fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'glimmer' } })
  const made = { ...TASK, state: 'waiting', note: 'Downloading the model, 40%', files: 0, summary: '' }
  answers[''] = () => { tasks = [made]; return reply({ task: made }, 202) }
  steps = STEPS.slice(0, 1)
  fireEvent.click(start)
  expect(await screen.findAllByText('Downloading the model, 40%')).not.toHaveLength(0)
  expect(posts()).toEqual([['', { prompt: 'Add a discount', project: 'uploads/site', model: 'glimmer' }]])
  unmount()
  render(<ProjectsHome />)
  expect(await screen.findByLabelText('Model')).toHaveValue('glimmer')
  await waitFor(() => expect(screen.getByLabelText('Project')).toHaveValue('uploads/site'))
})

it('keeps what you wrote when a task cannot start', async () => {
  tasks = []
  render(<ProjectsHome />)
  const box = await screen.findByLabelText('What should be done?')
  fireEvent.change(box, { target: { value: 'Add a discount' } })
  answers[''] = () => reply({ detail: 'This project is not on this server any more.' }, 409)
  fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
  expect(await screen.findByRole('alert')).toHaveTextContent('not on this server')
  expect(box).toHaveValue('Add a discount')
})

it('shows the result first, then the changes, and adds them to the project', async () => {
  render(<ProjectsHome />)
  expect(await screen.findByTitle('1 to look at')).toBeVisible()
  expect(screen.getByText('shop · Ready to look at, 1 file changed')).toBeVisible()
  await openTask()
  const detail = within(await screen.findByRole('article', { name: 'Add a discount' }))
  expect(detail.getAllByText('a discount')[0].tagName).toBe('STRONG')
  expect(detail.getByText('Not in the copy, because it holds secrets: .env.')).toBeVisible()
  expect(await detail.findByText('new')).toBeVisible()
  expect(detail.getByText('1 failing')).toBeInTheDocument()

  answers[`/${TASK.id}/add`] = () => reply({ detail: 'Your project changed in the same places since this task began, so nothing was added: src/cart.js.' }, 409)
  fireEvent.click(detail.getByRole('button', { name: 'Add to shop' }))
  expect(await detail.findByRole('alert')).toHaveTextContent('nothing was added: src/cart.js')

  answers[`/${TASK.id}/add`] = () => { tasks = [{ ...TASK, state: 'added' }]; return reply({ task: tasks[0] }) }
  fireEvent.click(detail.getByRole('button', { name: 'Add to shop' }))
  expect(await detail.findByText('These changes are in shop now, not committed.')).toBeVisible()
  expect(detail.queryByRole('textbox')).toBeNull()

  answers[`/${TASK.id}/undo`] = () => { tasks = [TASK]; return reply({ task: TASK }) }
  fireEvent.click(detail.getByRole('button', { name: 'Undo' }))
  expect(await detail.findByRole('button', { name: 'Add to shop' })).toBeVisible()
})

it('asks once more before a task is deleted', async () => {
  render(<ProjectsHome />)
  await openTask()
  fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
  expect(posts()).toEqual([])
  answers[`/${TASK.id}/discard`] = () => { tasks = []; return reply({ task: null }) }
  fireEvent.click(screen.getByRole('button', { name: 'Delete this task' }))
  expect(await screen.findByText('What should be done?', { selector: 'h2' })).toBeVisible()
  expect(screen.getByText('Tasks you start show up here.')).toBeVisible()
})

it('goes on with a task in the same conversation', async () => {
  render(<ProjectsHome />)
  await openTask()
  const box = await screen.findByLabelText('Go on with this task')
  fireEvent.change(box, { target: { value: 'Use cents' } })
  answers[`/${TASK.id}/ask`] = () => { tasks = [{ ...TASK, state: 'queued' }]; return reply({ task: tasks[0] }, 202) }
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByRole('button', { name: 'Stop' })).toBeVisible()
  expect(posts()).toEqual([[`/${TASK.id}/ask`, { prompt: 'Use cents', model: 'qwen' }]])
})

it('follows a running task step by step until it is done', async () => {
  vi.useFakeTimers()
  tasks = [{ ...TASK, state: 'working', files: 0, summary: '' }]
  steps = STEPS.slice(0, 2)
  render(<ProjectsHome />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: /Add a discount/ }))
  await act(async () => {})
  const list = screen.getByRole('list', { name: 'Steps' })
  expect(within(list).getAllByRole('listitem')).toHaveLength(2)
  steps = STEPS.slice(0, 3)
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(within(list).getAllByRole('listitem')).toHaveLength(3)
  expect(within(list).getByText('did not work')).toBeVisible()
  expect(within(list).getByText('1 failing')).toBeVisible()
  const asked = fetch.mock.calls.map(([url]) => url).filter(url => url.includes('after='))
  expect(asked.at(-1)).toContain('after=2')
  tasks = [TASK]
  steps = STEPS
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(screen.getByRole('button', { name: 'Add to shop' })).toBeVisible()
})

it('switches between tasks and the usual page, also with the arrow keys', async () => {
  render(<ProjectsHome />)
  const tab = await screen.findByRole('tab', { name: /Tasks/ })
  fireEvent.keyDown(tab, { key: 'ArrowRight' })
  expect(screen.getByText('Chats and files of your projects')).toBeVisible()
  expect(screen.getByRole('tab', { name: 'Chats and files' })).toHaveFocus()
})
