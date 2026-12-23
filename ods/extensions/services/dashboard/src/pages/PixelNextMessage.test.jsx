// Writing the next message while Orvyn is still working on the last one.
import {act, fireEvent, screen, waitFor, within} from '@testing-library/react'
import {render} from '../test/test-utils'
import Pixel from './Pixel'

const json = (body, status = 200) => ({ok:status < 300, status, json:async() => body})
const frame = value => new TextEncoder().encode(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`)
const text = content => ({choices:[{delta:{content}}]})
const QUESTIONS = [{id:'style', question:'Which style?', options:['Plain', 'Colourful']}]

// A reply that stays open until the test ends it.
function reply() {
  let release
  const chunks = [frame(text('Working on it'))]
  const read = async () => {
    if (!chunks.length) await new Promise(resolve => { release = resolve })
    const value = chunks.shift()
    return value ? {done:false, value} : {done:true}
  }
  return {
    response:{ok:true, status:200, headers:new Map([['content-type', 'text/event-stream']]), body:{getReader:() => ({read, releaseLock(){}})}},
    end:(...frames) => act(async () => { chunks.push(...frames.map(frame)); release() }),
  }
}

let replies
const sent = () => fetch.mock.calls.filter(([url]) => url === '/api/pixel/chat/stream').map(([, options]) => JSON.parse(options.body).messages.at(-1).content)
const box = () => screen.getByPlaceholderText('Message Orvyn...')
const line = () => screen.getByPlaceholderText('Write your next message…')
const waiting = () => screen.queryByRole('group', {name:'Next message'})

beforeEach(() => {
  localStorage.clear()
  replies = []
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (url === '/api/pixel/chat/stream') { const next = reply(); replies.push(next); return next.response }
    if (url === '/api/pixel/chat/cancel') return json({aborted:true})
    return json({available:true, model:'pixel/default'})
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

async function whileWorking(next) {
  render(<Pixel/>)
  await screen.findByText('Available')
  fireEvent.change(box(), {target:{value:'Build a stopwatch'}})
  fireEvent.keyDown(box(), {key:'Enter'})
  await screen.findByText('Working on it')
  if (next) {
    fireEvent.change(line(), {target:{value:next}})
    fireEvent.keyDown(line(), {key:'Enter'})
    expect(waiting()).toHaveTextContent(`Next: ${next}`)
  }
}

it('sends the waiting message once, by itself, when the reply is done', async () => {
  await whileWorking('Add a lap button')
  expect(sent()).toEqual(['Build a stopwatch'])
  await replies[0].end('[DONE]')
  await waitFor(() => expect(sent()).toEqual(['Build a stopwatch', 'Add a lap button']))
  expect(waiting()).toBeNull()
  await replies[1].end('[DONE]')
  await waitFor(() => expect(box()).toHaveValue(''))
  expect(sent()).toHaveLength(2)
})

it('keeps text that was only typed, not queued, as a draft', async () => {
  await whileWorking()
  fireEvent.change(line(), {target:{value:'Maybe a lap button'}})
  await replies[0].end('[DONE]')
  await waitFor(() => expect(box()).toHaveValue('Maybe a lap button'))
  expect(sent()).toHaveLength(1)
})

it('does not send it after you stopped the reply, and says so', async () => {
  await whileWorking('Add a lap button')
  fireEvent.click(screen.getByTitle('Stop'))
  expect(await screen.findByText('You stopped the last reply, so this message has not been sent.')).toBeVisible()
  expect(box()).toHaveValue('Add a lap button')
  expect(sent()).toHaveLength(1)
})

it('stops the reply and sends it straight away on "Send now"', async () => {
  await whileWorking('Make it red instead')
  fireEvent.click(within(waiting()).getByRole('button', {name:'Send now'}))
  await waitFor(() => expect(sent()).toEqual(['Build a stopwatch', 'Make it red instead']))
  expect(fetch.mock.calls.filter(([url]) => url === '/api/pixel/chat/cancel')).toHaveLength(1)
})

it('lets a question from Orvyn go first', async () => {
  await whileWorking('Add a lap button')
  await replies[0].end({pixel_questions:{schemaVersion:1, questions:QUESTIONS}, choices:[{delta:{}, finish_reason:'stop'}]}, '[DONE]')
  expect(await screen.findByText('Orvyn has a question first, so this message has not been sent.')).toBeVisible()
  expect(box()).toHaveValue('Add a lap button')
  expect(sent()).toHaveLength(1)
})

it('keeps it when the reply broke off', async () => {
  await whileWorking('Add a lap button')
  await replies[0].end({error:{type:'pixel_dashboard_error', code:'upstream_failed'}}, '[DONE]')
  await waitFor(() => expect(box()).toHaveValue('Add a lap button'))
  expect(sent()).toHaveLength(1)
})

it('can be changed or taken back while it waits', async () => {
  await whileWorking('Add a lap button')
  fireEvent.click(within(waiting()).getByRole('button', {name:'Edit next message'}))
  expect(line()).toHaveValue('Add a lap button')
  await waitFor(() => expect(line()).toHaveFocus())
  fireEvent.change(line(), {target:{value:'Add two lap buttons'}})
  fireEvent.click(screen.getByRole('button', {name:'Send when done'}))
  expect(waiting()).toHaveTextContent('Next: Add two lap buttons')
  fireEvent.click(within(waiting()).getByRole('button', {name:'Do not send next message'}))
  expect(waiting()).toBeNull()
  expect(line()).toHaveValue('')
  await replies[0].end('[DONE]')
  await waitFor(() => expect(box()).toHaveValue(''))
  expect(sent()).toHaveLength(1)
})

it('leaves the writing line on Escape before Escape can stop the work', async () => {
  await whileWorking()
  fireEvent.change(line(), {target:{value:'Half a thought'}})
  line().focus()
  fireEvent.keyDown(line(), {key:'Escape'})
  expect(line()).not.toHaveFocus()
  expect(line()).toHaveValue('Half a thought')
  expect(fetch.mock.calls.some(([url]) => url === '/api/pixel/chat/cancel')).toBe(false)
})
