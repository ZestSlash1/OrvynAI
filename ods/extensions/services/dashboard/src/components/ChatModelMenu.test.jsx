import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import ChatModelMenu from './ChatModelMenu'
import { useChatModels } from '../hooks/useChatModels'

const HOME = { id: 'qwen4-35b-a3b-custom', name: 'Qwen4 35B', place: 'home', state: 'ready', error: '' }
const COLAB = {
  id: 'muse-glimmer', name: 'Muse Glimmer 1.5 30B', place: 'colab', state: 'off', step: '', percent: null, elapsed: 0, error: '', notice: '',
  missing: [], gpu: 'L4', gpuChoice: 'any', outOfUnits: false, gpus: [{ id: 'any', note: 'The first one that is free' }, { id: 'L4', note: '' }, { id: 'A100', note: 'Faster, and uses more units an hour' }, { id: 'T4', note: 'Slower' }], waitingForGpu: false, idleMinutes: 15, usage: { available: 568.6, rate: 0, total: 600, rates: { T4: 1.32 } },
}
const view = (home = {}, colab = {}, rest = {}) => ({ active: HOME.id, chosen: HOME.id, models: [{ ...HOME, ...home }, { ...COLAB, ...colab }], ...rest })
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })

let server, refused
const posts = () => fetch.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => [url, JSON.parse(options.body)])
const reads = () => fetch.mock.calls.filter(([, options]) => options?.method !== 'POST').length

function Page({ activeModel = '', onActiveChange }) {
  const models = useChatModels(onActiveChange)
  return models.offered ? <ChatModelMenu {...models} activeModel={activeModel} /> : <p>Usual menu</p>
}
const open = async () => fireEvent.click(await screen.findByRole('button', { name: /^Choose model/ }))
const row = name => screen.getByRole('menuitemradio', { name })

beforeEach(() => {
  localStorage.clear()
  server = view()
  refused = null
  vi.stubGlobal('fetch', vi.fn(async (url, options) => (options?.method === 'POST' && refused ? refused : reply(server))))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('keeps the usual menu when there is nothing to choose between', async () => {
  server = { active: null, chosen: null, models: [] }
  render(<Page />)
  await act(async () => {})
  expect(screen.getByText('Usual menu')).toBeVisible()
})

it('starts Glimmer on Colab when it is chosen, while the home model keeps answering', async () => {
  render(<Page activeModel={HOME.id} />)
  await open()
  expect(screen.getByText('568 left')).toBeVisible()
  expect(screen.getByRole('meter', { name: 'Colab units left' })).toHaveAttribute('aria-valuenow', '95')
  expect(screen.getByText('Enough for about 431 h on a T4. Then Qwen4 35B at home takes over.')).toBeVisible()
  expect(screen.getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true')
  expect(row(/Qwen4 35B/)).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByText(/turns itself off after 15 idle minutes/)).toBeVisible()
  server = view({}, { state: 'starting', step: 'Downloading the model', percent: 43 }, { chosen: COLAB.id })
  fireEvent.click(row(/Muse Glimmer/))
  expect(await screen.findByText('Google Colab L4 · Downloading the model, 43%')).toBeVisible()
  expect(posts()).toEqual([['/api/chat-models/use', { model: COLAB.id, gpu: 'any' }]])
  expect(screen.queryByRole('radiogroup')).toBeNull()
  expect(screen.getByText('Qwen4 35B keeps answering until Muse Glimmer 1.5 30B is ready.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Choose model: Qwen4 35B' })).toHaveTextContent('43%')
})

it('follows a start until it is done, even with the menu closed, and then rests', async () => {
  vi.useFakeTimers()
  server = view({}, { state: 'starting', step: 'Loading the model onto the GPU' }, { chosen: COLAB.id })
  const onActiveChange = vi.fn()
  render(<Page onActiveChange={onActiveChange} />)
  await act(async () => {})
  await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
  expect(reads()).toBe(2)
  expect(onActiveChange).not.toHaveBeenCalled()
  server = view({}, { state: 'ready', elapsed: 200 }, { chosen: COLAB.id, active: COLAB.id })
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  expect(onActiveChange).toHaveBeenCalledExactlyOnceWith(COLAB.id)
  expect(screen.getByRole('button', { name: 'Choose model: Muse Glimmer 1.5 30B' })).toBeVisible()
  const before = reads()
  await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
  expect(reads()).toBe(before)
})

it('starts on the GPU that was picked, and remembers it', async () => {
  const { unmount } = render(<Page />)
  await open()
  fireEvent.click(screen.getByRole('radio', { name: 'A100' }))
  expect(screen.getByText('Faster, and uses more units an hour.')).toBeVisible()
  expect(posts()).toEqual([])
  unmount()
  render(<Page />)
  await open()
  expect(screen.getByRole('radio', { name: 'A100' })).toHaveAttribute('aria-checked', 'true')
  fireEvent.click(row(/Muse Glimmer/))
  await waitFor(() => expect(posts()).toEqual([['/api/chat-models/use', { model: COLAB.id, gpu: 'A100' }]]))
})

it('lets another GPU be asked for at once while Google has none', async () => {
  server = view({}, { state: 'starting', step: 'Google has no L4 free right now. Still asking', waitingForGpu: true }, { chosen: COLAB.id })
  render(<Page />)
  await open()
  expect(screen.getByText('Google Colab L4 · Google has no L4 free right now. Still asking')).toBeVisible()
  expect(screen.getByText('Qwen4 35B keeps answering until Muse Glimmer 1.5 30B is ready.')).toBeVisible()
  fireEvent.click(screen.getByRole('radio', { name: 'T4' }))
  await waitFor(() => expect(posts()).toEqual([['/api/chat-models/use', { model: COLAB.id, gpu: 'T4' }]]))
})

it('shows what went wrong', async () => {
  server = view({}, { error: 'The model server stopped: out of memory' })
  render(<Page />)
  await open()
  expect(screen.getByRole('alert')).toHaveTextContent('out of memory')
})

it('turns Colab off, or cancels its start', async () => {
  server = view({}, { state: 'ready', elapsed: 4000, usage: { available: 5, rate: 4, total: 600, rates: {} } }, { chosen: COLAB.id, active: COLAB.id })
  render(<Page />)
  await open()
  expect(screen.getByText('Google Colab L4 · On for 1 h 6 min')).toBeVisible()
  expect(screen.getByText('5.0 left, 4.0 an hour')).toBeVisible()
  expect(screen.getByText(/About 1 h 15 min left on this L4/)).toBeVisible()
  server = view()
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
  await waitFor(() => expect(posts()).toEqual([['/api/chat-models/colab/stop', {}]]))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull())
})

it('loads the home model again when it is not running', async () => {
  server = view({ state: 'offline', error: 'Your home machine did not answer.' }, {}, { active: null })
  render(<Page />)
  await open()
  expect(screen.getByRole('button', { name: 'Choose model: No model running' })).toBeVisible()
  expect(screen.getByText('No model is running. Choose one to start it.')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('Your home machine did not answer.')
  fireEvent.click(row(/Qwen4 35B/))
  await waitFor(() => expect(posts()).toEqual([['/api/chat-models/use', { model: HOME.id }]]))
})

it('says why a choice was refused and keeps the current model', async () => {
  render(<Page />)
  await open()
  refused = reply({ detail: 'Video is using Colab. Stop it first.' }, 409)
  fireEvent.click(row(/Muse Glimmer/))
  expect(await screen.findByRole('alert')).toHaveTextContent('Video is using Colab. Stop it first.')
  expect(row(/Qwen4 35B/)).toHaveAttribute('aria-checked', 'true')
})

it('explains a missing Google sign-in instead of failing', async () => {
  server = view({}, { missing: ['signin'] })
  render(<Page />)
  await open()
  expect(row(/Muse Glimmer/)).toBeDisabled()
  expect(screen.getByText('Google Colab · Sign in once in Studio first')).toBeVisible()
})

it('works from the keyboard', async () => {
  render(<Page />)
  await open()
  expect(row(/Qwen4 35B/)).toHaveFocus()
  fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' })
  expect(row(/Muse Glimmer/)).toHaveFocus()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: /^Choose model/ })).toHaveFocus()
})

it('choosing the model that already answers only closes the menu', async () => {
  render(<Page />)
  await open()
  fireEvent.click(row(/Qwen4 35B/))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(posts()).toEqual([])
})

it('says when the Colab units are used up, and who answers instead', async () => {
  server = view({}, { outOfUnits: true, usage: { available: 0.01, rate: 0, total: 600, rates: { T4: 1.32 } } })
  render(<Page />)
  await open()
  expect(screen.getByText('Used up. Qwen4 35B at home does the work now.')).toBeVisible()
})
