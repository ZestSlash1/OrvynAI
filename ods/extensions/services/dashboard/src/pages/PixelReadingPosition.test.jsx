import {render} from '../test/test-utils'
import {act, screen, fireEvent, waitFor} from '@testing-library/react'
import Pixel from './Pixel'
import {saveConversation, SELECT_EVENT} from '../lib/pixelConversations'
import {setComfort} from '../lib/comfort'

// jsdom has no layout, so give the conversation one: 100 px per message, a
// 500 px view, and an end marker as tall as its style says.
const ROW = 100, VIEW = 500, GAP = 14
let replyHeight
const px = value => parseFloat(value) || 0
const isFlow = node => node.classList?.contains('pixel-chat-flow')
const isRegion = node => node.getAttribute?.('aria-label') === 'Conversation messages'
const rowTop = node => [...node.parentElement.children].slice(0, [...node.parentElement.children].indexOf(node)).reduce((sum, row) => sum + rowHeight(row), 0)
const rowHeight = node => node.hasAttribute('data-pixel-response') && !node.nextElementSibling ? replyHeight : ROW
const flowHeight = node => [...node.children].reduce((sum, row) => sum + rowHeight(row), 0)
const flowOf = region => [...region.children].find(isFlow)
const endOf = region => region.lastElementChild

function layout() {
  const define = (name, get) => vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(get)
  define('clientHeight', function () { return isRegion(this) ? VIEW : 0 })
  define('offsetHeight', function () { return isFlow(this) ? flowHeight(this) : this.hasAttribute('data-pixel-message-index') ? rowHeight(this) : px(this.style.height) })
  define('offsetTop', function () { return this.hasAttribute('data-pixel-message-index') ? rowTop(this) : 0 })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function () { return isRegion(this) ? Math.max(VIEW, (flowOf(this) ? flowHeight(flowOf(this)) : 0) + px(endOf(this).style.height)) : 0 })
  const tops = new WeakMap()
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function () { return tops.get(this) || 0 })
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation(function (value) { tops.set(this, Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight))) })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const region = this.closest?.('[aria-label="Conversation messages"]')
    const top = !region || this === region ? 0 : this === endOf(region) ? flowHeight(flowOf(region)) - region.scrollTop : this.hasAttribute('data-pixel-message-index') ? rowTop(this) - region.scrollTop : 0
    return {top, bottom:top, left:0, right:0, width:0, height:0, x:0, y:top}
  })
}

const HISTORY = Array.from({length:6}, (_, turn) => [{role:'user',content:`Question ${turn}`},{role:'assistant',content:`Answer ${turn}`}]).flat()
let grow
beforeEach(() => {
  localStorage.clear(); setComfort({replies:'still'}); replyHeight = ROW; layout()
  saveConversation({schema:1,chatId:'reading',messages:HISTORY})
  vi.stubGlobal('fetch', vi.fn(async url => {
    if (url !== '/api/pixel/chat/stream') return {ok:true,json:async() => ({available:true,model:'pixel/default'})}
    const frames = [['data: {"choices":[{"delta":{"content":"New reply"}}]}\n\n', ROW]]
    let release
    grow = (text, height) => act(async () => { frames.push(text ? [`data: {"choices":[{"delta":{"content":"${text}"}}]}\n\n`, height] : ['data: [DONE]\n\n', height]); release?.() })
    const read = async () => {
      if (!frames.length) await new Promise(resolve => { release = resolve })
      const [text, height] = frames.shift(); replyHeight = height
      return {done:false, value:new TextEncoder().encode(text)}
    }
    return {ok:true, headers:new Map([['content-type','text/event-stream']]), body:{getReader:() => ({read, releaseLock(){}})}}
  }))
})
afterEach(() => {vi.unstubAllGlobals(); vi.restoreAllMocks()})

const region = () => screen.getByRole('region',{name:'Conversation messages'})
const scrollTo = top => { region().scrollTop = top; fireEvent.scroll(region()) }
// Where the newest question sits in the view.
const questionAt = () => rowTop([...region().querySelectorAll('.is-question')].at(-1).closest('[data-pixel-message-index]')) - region().scrollTop
const jump = () => screen.queryByRole('button',{name:'Jump to latest'})
async function open() { render(<Pixel/>); await screen.findByText('Available') }
async function send() {
  fireEvent.change(screen.getByPlaceholderText('Message Orvyn...'),{target:{value:'Continue'}})
  fireEvent.keyDown(screen.getByPlaceholderText('Message Orvyn...'),{key:'Enter'})
  await screen.findByText('New reply')
}

it('opens a chat at its end', async () => {
  await open()
  expect(region().scrollTop).toBe(12 * ROW - VIEW)
  expect(jump()).toBeNull()
})
it.each([['the end', 700], ['an older place', 100]])('shows your question at the top after sending from %s, and holds still while the reply grows', async (_, from) => {
  await open(); scrollTo(from); await send()
  expect(questionAt()).toBe(GAP)
  await grow(' and more', 320)
  await screen.findByText('New reply and more')
  expect(questionAt()).toBe(GAP)
  expect(jump()).toBeNull()
  await grow(' than fits', 900)
  await screen.findByText('New reply and more than fits')
  expect(questionAt()).toBe(GAP)
  expect(jump()).toBeVisible()
})
it('follows the newest text after "Jump to latest"', async () => {
  await open(); await send(); await grow(' long', 900)
  await waitFor(() => expect(jump()).toBeVisible())
  fireEvent.click(jump())
  expect(region().scrollTop).toBe(region().scrollHeight - VIEW)
  expect(region()).toHaveFocus()
  expect(jump()).toBeNull()
  await grow(' and longer', 1300)
  await screen.findByText('New reply long and longer')
  expect(region().scrollTop).toBe(region().scrollHeight - VIEW)
})
it('lets go at the first upward scroll, even close to the end', async () => {
  await open(); await send(); await grow(' long', 900)
  await waitFor(() => expect(jump()).toBeVisible()); fireEvent.click(jump())
  const end = region().scrollTop
  scrollTo(end - 20)
  await grow(' and longer', 1300)
  await screen.findByText('New reply long and longer')
  expect(region().scrollTop).toBe(end - 20)
})
it('follows along by itself when the owner prefers that', async () => {
  setComfort({replies:'follow'})
  await open(); await send()
  expect(questionAt()).toBe(GAP)
  await grow(' long', 900)
  await screen.findByText('New reply long')
  expect(region().scrollTop).toBe(region().scrollHeight - VIEW)
})
const nextFrame = () => act(() => new Promise(resolve => requestAnimationFrame(resolve)))
async function press(key, index) {
  fireEvent.keyDown(window,{key,altKey:true})
  expect(region().scrollTop).toBe(index * ROW - GAP)
  fireEvent.scroll(region())
  await nextFrame()
}
it('moves between questions with Alt and the arrows', async () => {
  await open()
  // The last questions share one screen, and still each press moves by one.
  await press('ArrowUp', 8)
  await press('ArrowUp', 6)
  await press('ArrowUp', 4)
  await press('ArrowDown', 6)
})
it('goes to a turn chosen in the chat options, and to the newest one', async () => {
  await open()
  fireEvent.change(screen.getByLabelText('Jump to conversation turn'),{target:{value:'6'}})
  expect(region().scrollTop).toBe(6 * ROW - GAP)
  expect(region().querySelector('[data-pixel-message-index="6"]')).toHaveFocus()
  fireEvent.click(screen.getByRole('button',{name:'Go to latest message',hidden:true}))
  expect(questionAt()).toBeLessThan(VIEW)
  expect(region().scrollTop).toBeGreaterThan(6 * ROW)
})
it('returns to the question first when you are partway through its reply', async () => {
  replyHeight = 900
  await open()
  scrollTo(1300)
  await nextFrame()
  await press('ArrowUp', 10)
  await press('ArrowUp', 8)
})
it('starts at the end of another chat', async () => {
  await open(); scrollTo(100)
  saveConversation({schema:1,chatId:'other',messages:[...HISTORY,{role:'user',content:'Other history'}]})
  fireEvent(window,new CustomEvent(SELECT_EVENT,{detail:'other'}))
  await screen.findByText('Other history')
  await waitFor(() => expect(region().scrollTop).toBe(13 * ROW - VIEW))
  expect(jump()).toBeNull()
})
