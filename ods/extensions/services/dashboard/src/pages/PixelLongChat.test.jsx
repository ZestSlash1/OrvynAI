// A long chat stays quick only if finished replies are formatted once.
import {act, fireEvent, screen, waitFor} from '@testing-library/react'
import {render} from '../test/test-utils'
import Pixel from './Pixel'
import {saveConversation} from '../lib/pixelConversations'

const formatted = vi.hoisted(() => ({count:0}))
vi.mock('rehype-highlight', async importOriginal => {
  const {default:highlight} = await importOriginal()
  return {default:options => {
    const run = highlight(options)
    return (tree, file) => { formatted.count += 1; return run(tree, file) }
  }}
})

const REPLIES = 12
const frame = text => new TextEncoder().encode(text === null ? 'data: [DONE]\n\n' : `data: ${JSON.stringify({choices:[{delta:{content:text}}]})}\n\n`)
let push
beforeEach(() => {
  localStorage.clear(); formatted.count = 0
  saveConversation({schema:1, chatId:'long', messages:Array.from({length:REPLIES}, (_, i) => [{role:'user', content:`Question ${i}`}, {role:'assistant', content:`Answer **${i}**`, status:'done'}]).flat()})
  const chunks = []; let release
  push = text => act(async () => { chunks.push(frame(text)); release?.() })
  const read = async () => { if (!chunks.length) await new Promise(resolve => { release = resolve }); return {done:false, value:chunks.shift()} }
  vi.stubGlobal('fetch', vi.fn(async url => url === '/api/pixel/chat/stream'
    ? {ok:true, headers:new Map([['content-type', 'text/event-stream']]), body:{getReader:() => ({read, releaseLock(){}})}}
    : {ok:true, json:async() => ({available:true, model:'pixel/default'})}))
})
afterEach(() => { vi.unstubAllGlobals() })

it('formats a finished reply once, however much you type or Orvyn writes', async () => {
  render(<Pixel/>)
  await screen.findByText('Available')
  const opened = formatted.count
  expect(opened).toBeGreaterThanOrEqual(REPLIES)
  const box = screen.getByPlaceholderText('Message Orvyn...')
  for (const value of ['N', 'Ne', 'Nex', 'Next']) fireEvent.change(box, {target:{value}})
  expect(formatted.count).toBe(opened)
  fireEvent.keyDown(box, {key:'Enter'})
  await push('One'); await push(' two'); await push(' three'); await push(null)
  await waitFor(() => expect(screen.getByText('One two three')).toBeVisible())
  // Only the new reply was formatted, once for each piece that came in or was shown.
  expect(formatted.count - opened).toBeLessThan(REPLIES)
})
