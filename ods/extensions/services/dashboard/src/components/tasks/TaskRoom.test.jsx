import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ProjectsHome from './ProjectsHome'
import { CODING_SPACE_KEY, setCodingSpace } from '../../lib/codingSpace'
import { PROFILE_KEY } from '../../lib/localProfile'
import { forgetSelection, openTask } from '../../lib/taskSelection'

vi.mock('../workbench/ProjectsHub', () => ({ default: () => null }))

const TASK = {
  id: '20261225-0123abcd', project: 'server/shop', projectName: 'shop', model: 'qwen', modelName: 'Qwen4 35B', asked: ['Add codes', 'Show the saving'], state: 'review', note: '', error: '', summary: '',
  leftOut: [], files: 2, additions: 4, deletions: 1, createdAt: 1000, updatedAt: Date.now() / 1000 - 120, turn: 'ask', plan: '', planSteps: [], checks: [{ name: 'Tests', command: 'npm test', before: 'passed', now: 'passed', output: '' }],
}
const tool = (name, target, more = {}) => ({ kind: 'tool', tool: name, target, ok: true, seconds: 0, ...more })
const LONG_CODE = Array.from({ length: 12 }, (_, index) => `line${index}()`).join('\n')
const STEPS = [
  { kind: 'ask', text: 'Add codes', model: 'Qwen4 35B' }, { kind: 'think', text: 'Where is the total?', seconds: 4 }, { kind: 'say', text: 'I look at `src/cart.js` first.' },
  tool('read', 'src/cart.js'), tool('read', 'src/page.jsx'), tool('grep', 'total(', { output: 'Found 1 matches' }),
  tool('write', 'src/codes.js', { patch: '@@ -0,0 +1,2 @@\n+export const codes = []\n+export const first = 1', additions: 2, deletions: 0, new: true }),
  tool('edit', 'src/cart.js', { patch: '@@ -1,1 +1,2 @@\n-const before = 1\n+const after = 2\n+const more = 3', additions: 2, deletions: 1 }),
  tool('bash', 'npm test', { ok: false, output: '1 failing', seconds: 3 }), { kind: 'say', text: `Codes work now:\n\n\`\`\`js\n${LONG_CODE}\n\`\`\`` },
  { kind: 'check', name: 'Tests', target: 'npm test', ok: true, early: false, broke: false, seconds: 9, output: '' },
  { kind: 'ask', text: 'Show the saving', model: 'Qwen4 35B' }, tool('edit', 'src/old.css'), { kind: 'say', text: 'The saving is under the total.' },
].map((step, index) => ({ at: 1000 + index * 10, ...step }))
const FILES = [{ path: 'src/codes.js', status: 'A', additions: 2, deletions: 0, patch: '@@ -0,0 +1,1 @@\n+all of it' }, { path: 'src/cart.js', status: 'M', additions: 2, deletions: 1, patch: '@@ -1,1 +1,1 @@\n-x\n+y' }]
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })

let task, steps, files
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  forgetSelection()
  setCodingSpace({ view: 'normal', bench: true, list: true, width: null })
  task = TASK
  steps = STEPS
  files = { 'src/cart.js': 'const now = 9\n' }
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (url === '/api/chat-models') return reply({ active: 'qwen', chosen: 'qwen', models: [{ id: 'qwen', name: 'Qwen4 35B', place: 'home', state: 'ready' }] })
    if (url === '/api/pixel/user-profile') return reply({}, 404)
    const [path, query] = url.replace('/api/project-tasks', '').split('?')
    if (path === '') return reply({ tasks: [task] })
    if (path === '/projects') return reply({ projects: [{ id: 'server/shop', name: 'shop', place: 'server' }] })
    if (path.endsWith('/changes')) return reply({ files: FILES })
    if (path.endsWith('/file')) {
      const name = new URLSearchParams(query).get('path')
      return files[name] ? reply({ path: name, text: files[name], cut: false }) : reply({ detail: 'This file is not in the copy now.' }, 404)
    }
    const after = Number(new URLSearchParams(query).get('after'))
    return reply({ task, steps: steps.slice(after), next: steps.length })
  }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const show = async () => {
  render(<ProjectsHome />)
  await act(async () => {})
  act(() => openTask(TASK.id))
  await act(async () => {})
}
const talk = () => within(screen.getByRole('region', { name: 'Conversation' }))
const beside = () => within(screen.getByRole('complementary', { name: 'Beside the conversation' }))
// In small steps, because React draws what happened at the end of each one.
const pass = async ms => { for (let at = 0; at < ms; at += 500) await act(async () => { await vi.advanceTimersByTimeAsync(500) }) }
// Syntax colours split a line into words, so a line of code is found as a whole.
const line = text => (_, element) => element.tagName === 'CODE' && element.textContent.trim() === text

it('tells the work in a few words, and shows it beside the conversation when you press it', async () => {
  await show()
  const looks = talk().getByRole('button', { name: 'Read 2 files, searched once' })
  expect(talk().queryByText('Where is the total?')).toBeNull()
  fireEvent.click(looks)
  fireEvent.click(talk().getByRole('button', { name: 'Read src/cart.js' }))
  expect(await beside().findByText(line('const now = 9'))).toBeVisible()

  fireEvent.click(talk().getByRole('button', { name: /codes\.js \+2 −0/ }))
  expect(beside().getByText(line('export const codes = []'))).toBeVisible()
  expect(beside().getByText('New file')).toBeVisible()
  expect(beside().getByRole('tab', { name: 'Replay' })).toHaveAttribute('aria-selected', 'true')

  fireEvent.click(talk().getByRole('button', { name: /Ran npm test Failed 3 s/ }))
  expect(beside().getByText('1 failing')).toBeVisible()
  expect(talk().queryByText('1 failing')).toBeNull()
})

it('keeps long code out of the conversation, and opens it beside', async () => {
  await show()
  expect(talk().queryByText(/line11/)).toBeNull()
  fireEvent.click(talk().getByRole('button', { name: /12 lines of code/ }))
  expect(beside().getByText((_, element) => element.tagName === 'CODE' && element.textContent.includes('line11()'))).toBeVisible()
})

it('opens a file by its name in a message: its changes, or the file itself', async () => {
  await show()
  await waitFor(() => expect(talk().getByRole('button', { name: 'src/cart.js' })).toBeVisible())
  fireEvent.click(talk().getByRole('button', { name: 'src/cart.js' }))
  expect(beside().getByRole('tab', { name: /Changes/ })).toHaveAttribute('aria-selected', 'true')
  expect(beside().getByText(line('y'))).toBeVisible()
})

it('shows the file as it is now for an edit from before its lines were kept', async () => {
  files['src/old.css'] = 'p { color: red }'
  await show()
  fireEvent.click(talk().getByRole('button', { name: 'old.css' }))
  expect(await beside().findByText(/was not kept yet/)).toBeVisible()
  expect(beside().getByText(line('p { color: red }'))).toBeVisible()
})

it('leads to the changes when a file cannot be shown', async () => {
  await show()
  fireEvent.click(talk().getByRole('button', { name: 'old.css' }))
  expect(await beside().findByText('This file is not in the copy now.')).toBeVisible()
  fireEvent.click(beside().getByRole('button', { name: 'See all changes in this file' }))
  expect(beside().getByRole('tab', { name: /Changes/ })).toHaveAttribute('aria-selected', 'true')
})

it('shows as much as you like: Focus, Normal and Verbose, also with Ctrl+O', async () => {
  await show()
  fireEvent.click(screen.getByRole('radio', { name: 'Focus' }))
  expect(talk().getByRole('button', { name: /Read 2 files, searched once, changed 2 files, ran 1 command in 2 min \+4 −1/ })).toBeVisible()
  expect(talk().queryByText(/I look at/)).toBeNull()
  expect(talk().getByText('The saving is under the total.')).toBeVisible()
  expect(JSON.parse(localStorage.getItem(CODING_SPACE_KEY)).view).toBe('focus')

  fireEvent.keyDown(window, { key: 'o', ctrlKey: true })
  expect(screen.getByRole('radio', { name: 'Normal' })).toBeChecked()
  fireEvent.keyDown(window, { key: 'o', ctrlKey: true })
  expect(screen.getByRole('radio', { name: 'Verbose' })).toBeChecked()
  expect(talk().getByText('Where is the total?')).toBeVisible()
  expect(talk().getByText('1 failing')).toBeVisible()
  expect(talk().getByText('+const after = 2')).toBeVisible()
})

it('plays the work again, and stops where you look', async () => {
  await show()
  fireEvent.click(beside().getByRole('tab', { name: 'Replay' }))
  expect(beside().getByText('Watch how it was made')).toBeVisible()
  vi.useFakeTimers()
  fireEvent.click(beside().getAllByRole('button', { name: 'Play' })[0])
  const work = beside().getByRole('slider', { name: 'The work, step by step' })
  await act(async () => { await vi.advanceTimersByTimeAsync(10) })
  expect(work).toHaveAttribute('aria-valuetext', '2 of 9: Read src/cart.js') // the thought before it is skipped
  await act(async () => { await vi.advanceTimersByTimeAsync(900) })
  expect(work).toHaveAttribute('aria-valuetext', '3 of 9: Read src/page.jsx')
  fireEvent.click(beside().getByRole('button', { name: 'Pause' }))
  await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
  expect(work).toHaveAttribute('aria-valuetext', '3 of 9: Read src/page.jsx')

  fireEvent.keyDown(work, { key: 'End' })
  expect(work).toHaveAttribute('aria-valuetext', '9 of 9: Edited src/old.css')
  fireEvent.keyDown(work, { key: 'Home' })
  expect(beside().getByText('Where is the total?')).toBeVisible()
})

it('follows the work live, holds still once you look into it, and comes back when you ask', async () => {
  vi.useFakeTimers()
  task = { ...TASK, state: 'working', note: 'Step 1 of 2: The codes', files: 0 }
  steps = STEPS.slice(0, 7)
  await show()
  expect(beside().getByRole('tab', { name: 'Live' })).toHaveAttribute('aria-selected', 'true')
  expect(beside().getByText(line('export const codes = []'))).toBeVisible()
  expect(screen.getByTitle('The codes')).toBeVisible() // what it does now, in the pill
  steps = STEPS.slice(0, 8)
  await pass(4000)
  expect(beside().getByText(line('const after = 2'))).toBeVisible()

  fireEvent.pointerDown(beside().getByText(line('const after = 2')))
  steps = STEPS.slice(0, 9)
  await pass(4000)
  expect(beside().getByText(line('const after = 2'))).toBeVisible()
  fireEvent.click(beside().getByRole('button', { name: 'Now' }))
  await pass(2000)
  expect(beside().getByText('1 failing')).toBeVisible()

  fireEvent.click(beside().getByRole('tab', { name: /Changes/ }))
  expect(beside().getByText(/So far/)).toBeVisible()
  expect(beside().getAllByRole('listitem')).toHaveLength(2)
})

it('sends your next message when the work is done, and keeps it for you when it failed', async () => {
  vi.useFakeTimers()
  task = { ...TASK, state: 'working', files: 0 }
  await show()
  const sent = () => fetch.mock.calls.filter(([, options]) => options?.method === 'POST' && options.body.includes('prompt')).map(([, options]) => JSON.parse(options.body))
  fireEvent.change(screen.getByRole('textbox', { name: 'Next message' }), { target: { value: 'Then the footer' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Next message' }), { key: 'Enter' })
  expect(screen.getByRole('group', { name: 'Next message' })).toHaveTextContent('Next: Then the footer')
  task = { ...TASK, state: 'failed', error: 'No.' }
  await pass(2500)
  expect(sent()).toEqual([])
  expect(screen.getByRole('textbox', { name: 'Go on with this task' })).toHaveValue('Then the footer')
})

it('sends your next message by itself when the work went well', async () => {
  vi.useFakeTimers()
  task = { ...TASK, state: 'working', files: 0 }
  await show()
  fireEvent.change(screen.getByRole('textbox', { name: 'Next message' }), { target: { value: 'Then the footer' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send when done' }))
  task = TASK
  await pass(2500)
  const sent = fetch.mock.calls.filter(([url, options]) => options?.method === 'POST' && url.endsWith('/ask'))
  expect(sent.map(([, options]) => JSON.parse(options.body))).toEqual([{ prompt: 'Then the footer', model: 'qwen' }])
  expect(screen.getByRole('textbox', { name: 'Go on with this task' })).toHaveValue('')
})

it('does not guess what changed in a file whose lines were not kept', async () => {
  task = { ...TASK, state: 'working', files: 0 }
  steps = [STEPS[0], tool('edit', 'src/old.css')]
  await show()
  fireEvent.click(beside().getByRole('tab', { name: /Changes/ }))
  expect(beside().getByText('What changed in here shows up when Orvyn is done.')).toBeVisible()
  expect(beside().queryByText('+0')).toBeNull()
})

it('does not call work checked that was cut off before the checks', async () => {
  task = { ...TASK, state: 'failed', error: 'Stopped after 60 minutes, which is the most a task may take.' }
  await show() // the last turn edited a file, and no check came after it
  expect(screen.getByRole('alert')).toHaveTextContent('Stopped after 60 minutes')
  expect(screen.queryByText('Checks passed')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Not checked yet' }))
  expect(beside().getByText(/from before the last work/)).toBeVisible()
})

it('closes the side panel for good until you open it again', async () => {
  await show()
  fireEvent.click(screen.getByRole('button', { name: 'Close the side panel', expanded: true }))
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(JSON.parse(localStorage.getItem(CODING_SPACE_KEY)).bench).toBe(false)
  fireEvent.click(talk().getByRole('button', { name: /codes\.js/ }))
  expect(beside().getByText(line('export const codes = []'))).toBeVisible()
})

it('puts a question about a change into the message box', async () => {
  await show()
  fireEvent.click(await screen.findByRole('button', { name: 'Ask Orvyn about src/cart.js' }))
  expect(screen.getByRole('textbox', { name: 'Go on with this task' })).toHaveValue('About `src/cart.js`: ')
})

it('folds a long request', async () => {
  steps = [{ ...STEPS[0], text: 'word '.repeat(200) }, ...STEPS.slice(1)]
  await show()
  const more = talk().getByRole('button', { name: 'Show all of it' })
  fireEvent.click(more)
  expect(talk().getByRole('button', { name: 'Show less' })).toBeVisible()
})

it('greets you, says what waits, and leads there', async () => {
  localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: 'Sam Smith' }))
  render(<ProjectsHome />)
  expect(await screen.findByRole('heading', { name: /, Sam\??$/ })).toBeVisible()
  const home = within(screen.getByRole('region', { name: 'New task' }))
  expect(home.getByText(/has 2 changed files for you/)).toBeVisible()
  fireEvent.click(home.getByRole('button', { name: 'shop' }))
  expect(await screen.findByRole('article', { name: 'Add codes' })).toBeVisible()
})

it('hides the list of tasks when you want the room', async () => {
  await show()
  fireEvent.click(screen.getByRole('button', { name: 'Hide the list of tasks' }))
  expect(document.querySelector('.tasks')).not.toHaveAttribute('data-list')
  expect(screen.getByRole('button', { name: 'Show the list of tasks' })).toBeVisible()
})
