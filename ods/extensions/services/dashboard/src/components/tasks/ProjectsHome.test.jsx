import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ProjectsHome from './ProjectsHome'
import { forgetSelection, openTask as selectTask, startTask } from '../../lib/taskSelection'

vi.mock('../workbench/ProjectsHub', () => ({ default: () => <p>Chats and files of your projects</p> }))

const MODELS = {
  active: 'qwen', chosen: 'qwen',
  models: [{ id: 'qwen', name: 'Qwen4 35B', place: 'home', state: 'ready' }, { id: 'glimmer', name: 'Muse Glimmer', place: 'colab', state: 'off' }],
}
const TASK = {
  id: '20261223-0123abcd', project: 'server/shop', projectName: 'shop', model: 'qwen', modelName: 'Qwen4 35B', asked: ['Add a discount\nwith tests'], state: 'review', note: '', error: '',
  summary: 'I added **a discount**.', leftOut: ['.env'], files: 1, additions: 2, deletions: 1, createdAt: 1000, updatedAt: Date.now() / 1000 - 120,
  turn: 'ask', plan: '', planSteps: [], checks: [],
}
const PLAN = '**Goal.** Discounts.\n\n**Steps**\n- [ ] Add the codes\n  In cart.js.\n- [ ] Show them'
const PLANNED = {
  ...TASK, turn: 'plan', state: 'planned', files: 0, summary: '', plan: PLAN,
  planSteps: [{ title: 'Add the codes', state: 'waiting', summary: '' }, { title: 'Show them', state: 'waiting', summary: '' }],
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
  sessionStorage.clear()
  forgetSelection()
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
  expect(screen.getByRole('option', { name: 'Muse Glimmer · Google Colab' })).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('What should be done?'), { target: { value: '  Add a discount  ' } })
  fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'uploads/site' } })
  fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'glimmer' } })
  expect(screen.getByText(/Google Colab starts first/)).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Plan first' })).toBeChecked()
  fireEvent.click(screen.getByRole('radio', { name: 'Do it now' }))
  const made = { ...TASK, state: 'waiting', note: 'Downloading the model, 40%', files: 0, summary: '' }
  answers[''] = () => { tasks = [made]; return reply({ task: made }, 202) }
  steps = STEPS.slice(0, 1)
  fireEvent.click(start)
  expect(await screen.findAllByText('Downloading the model, 40%')).not.toHaveLength(0)
  expect(posts()).toEqual([['', { prompt: 'Add a discount', project: 'uploads/site', model: 'glimmer', planFirst: false }]])
  unmount()
  act(() => startTask())
  render(<ProjectsHome />)
  expect(await screen.findByLabelText('Model')).toHaveValue('glimmer')
  expect(screen.getByRole('radio', { name: 'Do it now' })).toBeChecked()
  await waitFor(() => expect(screen.getByLabelText('Project')).toHaveValue('uploads/site'))
})

it('says what is missing when you start without a task', async () => {
  tasks = []
  render(<ProjectsHome />)
  fireEvent.click(await screen.findByRole('button', { name: 'Start' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Write what should be done first.')
  expect(screen.getByLabelText('What should be done?')).toHaveFocus()
  expect(posts()).toEqual([])
  fireEvent.change(screen.getByLabelText('What should be done?'), { target: { value: 'A' } })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('fills the box with an example, and does not start it by itself', async () => {
  tasks = []
  render(<ProjectsHome />)
  fireEvent.click(await screen.findByRole('button', { name: 'Explain how this project works' }))
  expect(screen.getByLabelText('What should be done?')).toHaveValue('Explain how this project works')
  expect(screen.getByRole('radio', { name: 'Do it now' })).toBeChecked()
  expect(posts()).toEqual([])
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

it('shows a plan before anything is done, and carries it out as you left it', async () => {
  tasks = [PLANNED]
  render(<ProjectsHome />)
  expect(await screen.findByTitle('1 to look at')).toBeVisible()
  await openTask()
  const plan = within(await screen.findByRole('region', { name: 'The plan' }))
  expect(plan.getByText('Discounts.', { exact: false })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Add to shop' })).toBeNull()

  fireEvent.click(plan.getByRole('button', { name: 'Change it myself' }))
  const editor = screen.getByRole('textbox', { name: /Each line that starts with/ })
  expect(editor).toHaveValue(PLAN)
  fireEvent.change(editor, { target: { value: '- [ ] Only the codes' } })
  fireEvent.change(screen.getByLabelText('Model', { selector: '.task-plan select' }), { target: { value: 'glimmer' } })
  answers[`/${TASK.id}/build`] = () => reply({ detail: 'This task is still being worked on.' }, 409)
  fireEvent.click(screen.getByRole('button', { name: 'Go ahead with this' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('still being worked on')
  expect(editor).toHaveValue('- [ ] Only the codes')

  answers[`/${TASK.id}/build`] = () => {
    tasks = [{ ...PLANNED, turn: 'build', state: 'working', planSteps: [{ ...PLANNED.planSteps[0], state: 'done' }, { ...PLANNED.planSteps[1], state: 'working' }] }]
    return reply({ task: tasks[0] }, 202)
  }
  fireEvent.click(screen.getByRole('button', { name: 'Go ahead with this' }))
  expect(await screen.findByRole('img', { name: '1 of 2 steps done' })).toBeVisible()
  expect(within(screen.getByRole('list', { name: 'Plan' })).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Add the codes, done', 'Show them, started'])
  expect(posts().at(-1)).toEqual([`/${TASK.id}/build`, { plan: '- [ ] Only the codes', model: 'glimmer' }])
  // How the plan came about is not repeated while it is carried out.
  steps = [...STEPS, { at: 5, kind: 'ask', text: 'Carry out the plan.', model: 'Muse Glimmer' }]
  await waitFor(() => expect(within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem')).toHaveLength(1), { timeout: 4000 })
})

it('asks for a different plan in words, and keeps what you wrote while you look elsewhere', async () => {
  tasks = [PLANNED]
  render(<ProjectsHome />)
  await openTask()
  const wish = await screen.findByRole('textbox', { name: 'Change the plan' })
  fireEvent.change(wish, { target: { value: 'Leave out shipping' } })
  fireEvent.click(screen.getByRole('button', { name: 'New task' }))
  act(() => selectTask(TASK.id))
  expect(await screen.findByRole('textbox', { name: 'Change the plan' })).toHaveValue('Leave out shipping')
})

it('continues a plan that stopped halfway, also with another model', async () => {
  tasks = [{
    ...PLANNED, turn: 'build', state: 'failed', files: 1, error: 'The model server on your home machine went down.',
    planSteps: [{ ...PLANNED.planSteps[0], state: 'done' }, { ...PLANNED.planSteps[1], state: 'working' }],
  }]
  render(<ProjectsHome />)
  await openTask()
  fireEvent.change(await screen.findByLabelText('Model', { selector: '.task-plan select' }), { target: { value: 'glimmer' } })
  answers[`/${TASK.id}/build`] = () => reply({ task: { ...tasks[0], state: 'queued' } }, 202)
  fireEvent.click(await screen.findByRole('button', { name: 'Continue the plan' }))
  await waitFor(() => expect(posts()).toEqual([[`/${TASK.id}/build`, { plan: PLAN, model: 'glimmer' }]]))
})

const check = (name, before, now, output = '') => ({ name, command: `npm run ${name.toLowerCase()}`, before, now, output })
it.each([
  [[check('Tests', 'passed', 'passed'), check('Build', 'passed', 'passed')], 'Tests and Build passed'],
  [[check('Tests', 'passed', 'passed'), check('Linter', 'failed', 'failed', 'old problem')], 'Nothing new is broken. Linter failed before this task too'],
  [[check('Tests', 'passed', 'failed', '1 failing')], 'Tests failed'],
  [[], /found no tests, linter or build/],
])('says what Orvyn saw when it checked the work', async (checks, text) => {
  tasks = [{ ...TASK, checks }]
  steps = [...STEPS.slice(0, 1), { at: 2, kind: 'part', text: 'Add the codes', number: 1, count: 2 }, { at: 3, kind: 'check', name: 'Tests', target: 'npm test', ok: false, early: true, broke: false, seconds: 0, output: 'x' }]
  render(<ProjectsHome />)
  await openTask()
  expect(await screen.findByText(text)).toBeVisible()
  expect(screen.getByText('Add the codes', { selector: 'h3' })).toBeInTheDocument()
  expect(screen.getByText('failed already')).toBeInTheDocument()
})

it('keeps notes for each project', async () => {
  tasks = []
  render(<ProjectsHome />)
  fireEvent.click(await screen.findByText('Notes for shop'))
  fireEvent.change(screen.getByLabelText('What should every task know?'), { target: { value: 'Prices are in cents.' } })
  answers['/projects'] = () => reply({ project: { notes: 'Prices are in cents.', checks: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
  expect(await screen.findByRole('button', { name: 'Saved' })).toBeDisabled()
  expect(posts()).toEqual([['/projects', { project: 'server/shop', notes: 'Prices are in cents.', checks: '' }]])
  fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'uploads/site' } })
  expect(screen.getByLabelText('What should every task know?')).toHaveValue('')
})

it('makes a new project without losing what you wrote', async () => {
  tasks = []
  render(<ProjectsHome />)
  const box = await screen.findByLabelText('What should be done?')
  fireEvent.change(box, { target: { value: 'Build a shop' } })
  fireEvent.change(await screen.findByLabelText('Project'), { target: { value: 'new' } })
  const form = within(screen.getByRole('form', { name: 'New project' }))
  expect(form.getByRole('button', { name: 'Make an empty project' })).toBeDisabled()
  fireEvent.change(form.getByLabelText(/Copy it from GitHub/), { target: { value: 'https://github.com/someone/Corner-Shop.git' } })
  answers['/projects/new'] = () => reply({ detail: 'git could not get this repository.' }, 409)
  fireEvent.click(form.getByRole('button', { name: 'Copy the project' }))
  expect(await form.findByRole('alert')).toHaveTextContent('could not get this repository')

  answers['/projects/new'] = () => reply({ project: { id: 'server/mine', name: 'mine', place: 'server', notes: '', checks: '' } }, 201)
  fireEvent.change(form.getByLabelText('Name'), { target: { value: 'mine' } })
  fireEvent.change(form.getByLabelText(/Copy it from GitHub/), { target: { value: '' } })
  fireEvent.click(form.getByRole('button', { name: 'Make an empty project' }))
  await waitFor(() => expect(screen.getByLabelText('Project')).toHaveValue('server/mine'))
  expect(box).toHaveValue('Build a shop')
  expect(screen.queryByRole('form', { name: 'New project' })).toBeNull()
  expect(posts()).toEqual([
    ['/projects/new', { name: 'Corner-Shop', address: 'https://github.com/someone/Corner-Shop.git' }],
    ['/projects/new', { name: 'mine', address: '' }],
  ])
})

const COLAB = { ...MODELS.models[1], state: 'ready', gpu: 'T4', gpuChoice: 'T4', outOfUnits: false, usage: { available: 196.91, rate: 1.32, total: 600, rates: { T4: 1.32 } } }

it('shows how long Colab lasts, and keeps that up to date while a task uses it', async () => {
  vi.useFakeTimers()
  models = { ...MODELS, models: [MODELS.models[0], COLAB] }
  tasks = [{ ...TASK, state: 'working', model: 'glimmer' }]
  render(<ProjectsHome />)
  await act(async () => { await vi.advanceTimersByTimeAsync(100) })
  expect(screen.getByText('196 left, 1.3 an hour')).toBeVisible()
  expect(screen.getByText('About 149 h left on this T4. Then Qwen4 35B at home takes over.')).toBeVisible()
  models = { ...MODELS, models: [MODELS.models[0], { ...COLAB, usage: { ...COLAB.usage, available: 1.1 } }] }
  await act(async () => { await vi.advanceTimersByTimeAsync(31000) })
  expect(screen.getByText(/About 50 min left/)).toBeVisible()
})

it('shows where the model at home took over', async () => {
  steps = [...STEPS, { at: 5, kind: 'switch', text: 'Your Colab units are used up. Qwen4 35B on your home machine goes on from here.' }]
  tasks = [{ ...TASK, state: 'working' }]
  render(<ProjectsHome />)
  await openTask()
  expect(await screen.findByText(/goes on from here/)).toBeVisible()
})

it('says before a start that the home model does it when the units are used up', async () => {
  tasks = []
  models = { ...MODELS, models: [MODELS.models[0], { ...COLAB, state: 'off', outOfUnits: true }] }
  render(<ProjectsHome />)
  await screen.findByRole('button', { name: 'Start' })
  fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'glimmer' } })
  expect(screen.getByText(/so the model on your home machine does it/)).toBeInTheDocument()
})
