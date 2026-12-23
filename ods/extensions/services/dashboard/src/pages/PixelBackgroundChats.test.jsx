// Orvyn keeps working in a chat you left, and a question can be asked again.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from '../test/test-utils'
import Pixel from './Pixel'
import PixelConversationNavigation from '../components/PixelConversationNavigation'
import { readConversations, saveConversation } from '../lib/pixelConversations'

const response = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })
const line = value => `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`
const words = text => line({ choices: [{ delta: { content: text } }] })
// A stream the test writes to, which ends when the page lets go of it.
function openStream() {
  let push
  const chunks = []
  const wake = () => { push?.(); push = null }
  return {
    send(text) { chunks.push(new TextEncoder().encode(text)); wake() },
    answer({ signal }) {
      signal.addEventListener('abort', wake)
      return { ok: true, status: 200, headers: new Map([['content-type', 'text/event-stream']]), body: { getReader: () => ({
        async read() {
          while (!chunks.length && !signal.aborted) await new Promise(resolve => { push = resolve })
          if (signal.aborted) throw new DOMException('left', 'AbortError')
          return { done: false, value: chunks.shift() }
        },
        releaseLock() {},
      }) } }
    },
  }
}

let streams, attached, result, fetchMock
const calls = url => fetchMock.mock.calls.filter(([called]) => called === url)
const body = call => JSON.parse(call[1].body)
const chatOf = text => readConversations().find(chat => chat.messages[0]?.content === text)
const conversation = () => within(screen.getByRole('region', { name: 'Conversation messages' }))
const field = () => screen.getByPlaceholderText('Message Orvyn...')
function ask(text) {
  fireEvent.change(field(), { target: { value: text } })
  fireEvent.click(screen.getByTitle('Send'))
}
async function ready() {
  render(<><nav aria-label="Rail"><PixelConversationNavigation collapsed={false} /></nav><Pixel /></>)
  await screen.findByText('Available')
}
const rail = () => within(screen.getByRole('navigation', { name: 'Rail' }))
const newChat = async () => { fireEvent.click(screen.getByRole('button', { name: 'New chat' })); await screen.findByText('What do you want to work on?') }

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  streams = []
  attached = []
  result = { state: 'active', events: '' }
  fetchMock = vi.fn(async (url, options) => {
    if (url === '/api/pixel/status') return response({ available: true })
    if (url === '/api/pixel/chat/stream') return streams.shift().answer(options)
    if (url === '/api/pixel/chat/attach') return attached.length ? attached.shift().answer(options) : response({}, 404)
    if (url === '/api/pixel/chat/result') return response(result)
    return response({})
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function leaveWorkingChat() {
  const first = openStream()
  streams.push(first)
  await ready()
  ask('Build a stopwatch')
  await screen.findByTitle('Stop')
  await act(async () => first.send(words('Working on it')))
  await newChat()
}

describe('working in another chat', () => {
  it('saves the reply into the chat you left, marks it unread, and keeps you where you are', async () => {
    await leaveWorkingChat()
    const left = chatOf('Build a stopwatch')
    expect(left).toMatchObject({ inFlight: true, status: 'running' })
    expect(calls('/api/pixel/chat/cancel')).toHaveLength(0)

    // The chat you are in now works as usual.
    const second = openStream()
    streams.push(second)
    ask('What time is it?')
    await act(async () => second.send(words('Noon') + line('[DONE]')))
    await screen.findByText('Noon')

    result = { state: 'complete', events: words('Stopwatch ready') + line('[DONE]') }
    await waitFor(() => expect(chatOf('Build a stopwatch').status).toBe('unread'), { timeout: 6000 })
    expect(chatOf('Build a stopwatch')).toMatchObject({ inFlight: false, requestId: null, messages: [{ role: 'user' }, { content: 'Stopwatch ready', status: 'done' }] })
    expect(body(calls('/api/pixel/chat/result').at(-1))).toEqual({ chat_id: left.chatId, request_id: left.requestId })
    expect(rail().getByLabelText('Unread reply')).toBeInTheDocument()
    expect(conversation().getByText('Noon')).toBeVisible()
    // A reload still opens the chat you are in.
    expect(JSON.parse(localStorage.getItem('ods.pixel.chat.v1')).messages[0].content).toBe('What time is it?')
    expect(JSON.parse(sessionStorage.getItem('orvyn.background-replies.v1'))).toEqual([])
  }, 10000)

  it('shows the reply live again when you come back, then settles it once', async () => {
    await leaveWorkingChat()
    const again = openStream()
    attached.push(again)
    fireEvent.click(rail().getByRole('button', { name: /^Build a stopwatch/ }))
    await waitFor(() => expect(calls('/api/pixel/chat/attach')).toHaveLength(1))
    await act(async () => again.send(words('Working on it, nearly')))
    expect(await conversation().findByText(/nearly/)).toBeVisible()
    expect(screen.getByTitle('Stop')).toBeEnabled()
    // What is only shown live is never saved as the answer.
    expect(chatOf('Build a stopwatch').messages.at(-1).content).toBe('Working on it')
    result = { state: 'complete', events: words('Working on it, nearly done') + line('[DONE]') }
    await act(async () => again.send(words(' done') + line('[DONE]')))
    await waitFor(() => expect(chatOf('Build a stopwatch')).toMatchObject({ inFlight: false, interrupted: false, status: 'idle' }), { timeout: 3000 })
    expect(await conversation().findByText('Working on it, nearly done')).toBeVisible()
    expect(await screen.findByPlaceholderText('Message Orvyn...')).toBeVisible()
    expect(calls('/api/pixel/chat/stream')).toHaveLength(1)
  })

  it('says where a waiting next message went', async () => {
    const first = openStream()
    streams.push(first)
    await ready()
    ask('Build a stopwatch')
    const next = await screen.findByPlaceholderText('Write your next message…')
    fireEvent.change(next, { target: { value: 'Add laps' } })
    fireEvent.keyDown(next, { key: 'Enter' })
    await newChat()
    expect(screen.getByRole('alert')).toHaveTextContent('Your next message is still in the chat you left.')
    expect(chatOf('Build a stopwatch').draft).toBe('Add laps')
    expect(field()).toHaveValue('')
  })
})

describe('asking a question again', () => {
  const saved = messages => saveConversation({ schema: 1, chatId: 'original', messages, draft: '' })

  it('continues in a new chat with the earlier messages and leaves the original alone', async () => {
    saved([{ role: 'user', content: 'Plan a trip' }, { role: 'assistant', content: 'Where to?', status: 'done' },
      { role: 'user', content: 'Lisbon' }, { role: 'assistant', content: 'Three days in Lisbon', status: 'done' }])
    const again = openStream()
    streams.push(again)
    await ready()
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit question' })[1])
    const editor = screen.getByLabelText('Edit your question')
    expect(editor).toHaveValue('Lisbon')
    expect(editor).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Send in a new chat' })).toBeDisabled()
    fireEvent.change(editor, { target: { value: 'Porto' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send in a new chat' }))
    await waitFor(() => expect(calls('/api/pixel/chat/stream')).toHaveLength(1))
    const sent = body(calls('/api/pixel/chat/stream')[0])
    expect(sent.chat_id).not.toBe('original')
    expect(sent.history_snapshot.messages.map(message => message.content)).toEqual(['Plan a trip', 'Where to?', 'Porto'])
    await act(async () => again.send(words('Three days in Porto') + line('[DONE]')))
    expect(await conversation().findByText('Three days in Porto')).toBeVisible()
    expect(conversation().queryByText('Lisbon')).toBeNull()
    expect(rail().getByRole('button', { name: 'Porto' })).toBeVisible()
    expect(readConversations().find(chat => chat.chatId === 'original').messages.at(-1).content).toBe('Three days in Lisbon')
  })

  it('goes back to the question with Escape and offers no editing where pictures would be lost', async () => {
    const image = { id: `img-${'1'.repeat(32)}`, sha256: 'a'.repeat(64) }
    saved([{ role: 'user', content: 'First' }, { role: 'assistant', content: 'Yes', status: 'done' },
      { role: 'user', content: 'Look at this', images: [image] }, { role: 'assistant', content: 'Nice', status: 'done' }])
    await ready()
    const buttons = screen.getAllByRole('button', { name: 'Edit question' })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    fireEvent.keyDown(screen.getByLabelText('Edit your question'), { key: 'Escape' })
    expect(screen.queryByLabelText('Edit your question')).toBeNull()
    expect(conversation().getByText('First')).toBeVisible()
  })
})
