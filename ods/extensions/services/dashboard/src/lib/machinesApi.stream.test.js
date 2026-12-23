import { afterEach, expect, it, vi } from 'vitest'
import { streamMachineCommand } from './machinesApi'

afterEach(() => vi.unstubAllGlobals())

const bytes = text => new TextEncoder().encode(text)
function streamOf(...chunks) {
  return new globalThis.ReadableStream({ start(controller) { chunks.forEach(chunk => controller.enqueue(chunk)); controller.close() } })
}

it('hands over each event, also when a line or a letter is split between chunks', async () => {
  const line = bytes('{"type":"output","stream":"stdout","text":"héllo"}\n')
  const middle = line.indexOf(0xc3) + 1
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response(streamOf(bytes('{"type":"start"}\n\n'), line.slice(0, middle), line.slice(middle), bytes('{"type":"exit","exit_code":0}\n')))))
  const events = []
  await streamMachineCommand('pc one', { project: 'tide', command: 'ls' }, { onEvent: event => events.push(event) })
  expect(events).toEqual([{ type: 'start' }, { type: 'output', stream: 'stdout', text: 'héllo' }, { type: 'exit', exit_code: 0 }])
  expect(fetch.mock.calls[0][0]).toBe('/api/pixel/machines/pc%20one/exec/stream')
})

it('reports a refusal like every other machine call', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response(JSON.stringify({ error: 'machine_offline', detail: 'pc is off' }), { status: 503 })))
  await expect(streamMachineCommand('pc', { project: 'tide', command: 'ls' }, { onEvent: vi.fn() })).rejects.toMatchObject({ message: 'pc is off', offline: true })
})
