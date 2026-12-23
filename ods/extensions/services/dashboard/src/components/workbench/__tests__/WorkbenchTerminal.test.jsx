import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import * as machinesApi from '../../../lib/machinesApi'
import { MemoryRouter } from 'react-router-dom'
import { WorkbenchProvider } from '../WorkbenchContext'
import OrvynWorkbench from '../OrvynWorkbench'
import WorkbenchTerminal from '../WorkbenchTerminal'

import { failureQuestion } from '../WorkbenchTerminal'
import { addOutput, forgetTerminalSessions } from '../terminalSessions'
import '../highlight' // Loaded up front: no test ends while the colours are still loading.

// Answers a command the way the server does: start, output, exit code.
const play = ({ stdout, stderr, exit_code }) => async (_machine, _command, { onEvent }) => {
  onEvent({ type: 'start', stoppable: true })
  if (stdout) onEvent({ type: 'output', stream: 'stdout', text: stdout })
  if (stderr) onEvent({ type: 'output', stream: 'stderr', text: stderr })
  onEvent({ type: 'exit', exit_code })
}
const handlers = { signal: expect.any(AbortSignal), onEvent: expect.any(Function) }

describe('WorkbenchTerminal', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    forgetTerminalSessions()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('executes a command via streamMachineCommand, displays stdout, and shows neutral exit 0 pill', async () => {
    const execSpy = vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play({
      stdout: 'v24.16.0\n',
      stderr: '',
      exit_code: 0,
    }))

    render(<WorkbenchTerminal machineId="homelab-2" projectId="aether" onClose={() => {}} />)

    const input = screen.getByPlaceholderText(/run command/i)
    fireEvent.change(input, { target: { value: 'node -v' } })
    fireEvent.submit(input.closest('form'))

    await waitFor(() => expect(screen.getByText(/v24\.16\.0/)).toBeTruthy())
    expect(execSpy).toHaveBeenCalledWith('homelab-2', { project: 'aether', command: 'node -v' }, handlers)

    const pill = screen.getByTestId('terminal-exit-pill')
    expect(pill.textContent).toContain('0')
    expect(pill.className).not.toContain('#F43F5E')
  })

  it('displays stderr and #F43F5E exit-code pill on non-zero exit', async () => {
    vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play({
      stdout: '',
      stderr: 'command not found: badcmd\n',
      exit_code: 127,
    }))

    render(<WorkbenchTerminal machineId="homelab-2" projectId="aether" onClose={() => {}} />)

    const input = screen.getByPlaceholderText(/run command/i)
    fireEvent.change(input, { target: { value: 'badcmd' } })
    fireEvent.submit(input.closest('form'))

    await waitFor(() => expect(screen.getByText(/command not found: badcmd/)).toBeTruthy())
    const pill = screen.getByTestId('terminal-exit-pill')
    expect(pill.textContent).toContain('127')
    expect(pill.className).toContain('#F43F5E')
  })

  it('supports Up/Down command history navigation', async () => {
    vi.spyOn(machinesApi, 'streamMachineCommand')
      .mockImplementationOnce(play({ stdout: 'first\n', stderr: '', exit_code: 0 }))
      .mockImplementationOnce(play({ stdout: 'second\n', stderr: '', exit_code: 0 }))

    render(<WorkbenchTerminal machineId="homelab-2" projectId="aether" onClose={() => {}} />)

    const input = screen.getByPlaceholderText(/run command/i)
    fireEvent.change(input, { target: { value: 'echo first' } })
    fireEvent.submit(input.closest('form'))
    await waitFor(() => expect(screen.getByText(/^first$/m)).toBeTruthy())

    fireEvent.change(input, { target: { value: 'echo second' } })
    fireEvent.submit(input.closest('form'))
    await waitFor(() => expect(screen.getByText(/^second$/m)).toBeTruthy())

    fireEvent.change(input, { target: { value: 'draft' } })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(input.value).toBe('echo second')

    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(input.value).toBe('echo first')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.value).toBe('echo second')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input.value).toBe('draft')
  })

  it('supports Clear and Close buttons', async () => {
    const onClose = vi.fn()
    vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play({
      stdout: 'hello world\n',
      stderr: '',
      exit_code: 0,
    }))

    render(<WorkbenchTerminal machineId="homelab-2" projectId="aether" onClose={onClose} />)

    const input = screen.getByPlaceholderText(/run command/i)
    fireEvent.change(input, { target: { value: 'echo hello world' } })
    fireEvent.submit(input.closest('form'))

    await waitFor(() => expect(screen.getByText(/hello world/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /clear/i }))
    expect(screen.queryByText(/hello world/)).toBeNull()
    expect(screen.queryByTestId('terminal-exit-pill')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('mounts inside OrvynWorkbench when Terminal is toggled in project mode and unmounts on Close', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ uploads: [], projects: [], machines: [], files: [] }),
      json: async () => ({ uploads: [], projects: [], machines: [], files: [] }),
    })))

    render(
      <MemoryRouter>
        <WorkbenchProvider initialMachineId="homelab-2" initialProjectId="aether">
          <OrvynWorkbench chat={<div data-testid="chat-body">Project chat</div>} />
        </WorkbenchProvider>
      </MemoryRouter>
    )

    expect(screen.queryByTestId('workbench-terminal')).toBeNull()
    const terminalBtn = screen.getByRole('button', { name: /Terminal/i })
    fireEvent.click(terminalBtn)
    expect(terminalBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('workbench-terminal')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /close terminal/i }))
    expect(screen.queryByTestId('workbench-terminal')).toBeNull()
    expect(terminalBtn).toHaveAttribute('aria-expanded', 'false')
    vi.unstubAllGlobals()
  })

  const type = (input, command) => { fireEvent.change(input, { target: { value: command } }); fireEvent.submit(input.closest('form')) }
  const result = (stdout, exit_code = 0, stderr = '') => ({ stdout, stderr, exit_code })
  const field = () => screen.getByLabelText('Run command')

  it('keeps its output and a running command while it is closed', async () => {
    let finish
    vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation((...call) => new Promise(resolve => { finish = answer => resolve(play(answer)(...call)) }))
    const view = render(<WorkbenchTerminal machineId="workshop" projectId="tide" onClose={() => {}} />)
    type(field(), 'npm test')
    expect(screen.getByLabelText('Running')).toBeVisible()
    view.unmount()
    await act(async () => finish(result('2 tests passed')))
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" onClose={() => {}} />)
    expect(screen.getByText('2 tests passed')).toBeVisible()
    expect(screen.queryByLabelText('Running')).toBeNull()
    cleanup()
    // Another project has a terminal of its own.
    render(<WorkbenchTerminal machineId="workshop" projectId="field-notes" onClose={() => {}} />)
    expect(screen.queryByText('2 tests passed')).toBeNull()
  })

  it('shows notices calmly and only failures as errors, with a way to ask about them', async () => {
    const run = vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play(result('done', 0, 'notice: new version')))
    const onAsk = vi.fn()
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" onAsk={onAsk} onClose={() => {}} />)
    type(field(), 'npm install')
    expect(await screen.findByText('notice: new version')).toHaveClass('is-notice')
    expect(screen.queryByRole('button', { name: 'Ask Orvyn to fix this' })).toBeNull()
    run.mockImplementation(play(result('', 1, '\x1b[31mBoom\x1b[0m at src/a.js:3')))
    type(field(), 'npm test')
    fireEvent.click(await screen.findByRole('button', { name: 'Ask Orvyn to fix this' }))
    expect(onAsk).toHaveBeenCalledWith('`npm test` failed with exit code 1. Find the cause and fix it.\n\n```\nBoom at src/a.js:3\n```\n')
  })

  it('sends only the end of a very long failure', () => {
    const text = failureQuestion({ command: 'make', exitCode: 2, output: [{ stream: 'stdout', text: Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n') }], error: '' })
    expect(text).toContain('line 499')
    expect(text).not.toContain('line 439\n')
  })

  it('opens files named in the output', async () => {
    vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play(result('  at run (/work/tide/src/a.js:7:3)', 1)))
    const onOpenFile = vi.fn()
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" files={['src/a.js']} onOpenFile={onOpenFile} onClose={() => {}} />)
    type(field(), 'node src/a.js')
    fireEvent.click(await screen.findByRole('button', { name: '/work/tide/src/a.js:7:3' }))
    expect(onOpenFile).toHaveBeenCalledWith('src/a.js', { line: 7 })
  })

  it('stays in the folder "cd" went to', async () => {
    const run = vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play(result("/srv/tide\n/srv/tide/it's here\n")))
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" onClose={() => {}} />)
    type(field(), 'cd "it\'s here"')
    expect(await screen.findByText("tide/it's here")).toBeVisible()
    expect(run).toHaveBeenLastCalledWith('workshop', { project: 'tide', command: 'pwd && cd "it\'s here" && pwd' }, handlers)
    run.mockImplementation(play(result('ok')))
    type(field(), 'ls')
    await screen.findByText('ok')
    expect(run).toHaveBeenLastCalledWith('workshop', { project: 'tide', command: "cd '/srv/tide/it'\\''s here' && ls" }, handlers)
    run.mockImplementation(play(result('/srv/tide\n/srv/tide\n')))
    type(field(), 'cd')
    await waitFor(() => expect(screen.queryByText("tide/it's here")).toBeNull())
  })

  it('does not follow a "cd" that failed', async () => {
    const run = vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(play(result('/srv/tide\n', 1, 'no such folder')))
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" onClose={() => {}} />)
    type(field(), 'cd nowhere')
    await screen.findByText('no such folder')
    type(field(), 'ls')
    await waitFor(() => expect(run).toHaveBeenLastCalledWith('workshop', { project: 'tide', command: 'ls' }, handlers))
  })

  it('puts a requested command in the box without running it', () => {
    const run = vi.spyOn(machinesApi, 'streamMachineCommand')
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" request={{ text: 'npm test', handled: false }} onClose={() => {}} />)
    expect(field()).toHaveValue('npm test')
    expect(field()).toHaveFocus()
    expect(run).not.toHaveBeenCalled()
  })

  it('shows output while the command still runs, and stops it', async () => {
    let send, signal
    vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation((_machine, _command, options) => new Promise((_, reject) => {
      send = options.onEvent
      signal = options.signal
      signal.addEventListener('abort', () => reject(signal.reason))
    }))
    const onAsk = vi.fn()
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" onAsk={onAsk} onClose={() => {}} />)
    type(field(), 'npm run dev')
    // A machine that cannot stop a command offers no button for it.
    expect(screen.queryByRole('button', { name: 'Stop command' })).toBeNull()
    act(() => { send({ type: 'start', stoppable: true }); send({ type: 'output', stream: 'stdout', text: 'ready on 5173' }) })
    expect(await screen.findByText('ready on 5173')).toBeVisible()
    expect(screen.getByLabelText('Running')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Stop command' }))
    expect(await screen.findByText('Stopped')).toBeVisible()
    expect(signal.aborted).toBe(true)
    expect(screen.getByText('ready on 5173')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Ask Orvyn to fix this' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Execute command' })).toBeVisible()
  })

  it('says so when the connection ends before the command does', async () => {
    vi.spyOn(machinesApi, 'streamMachineCommand').mockImplementation(async (_m, _c, { onEvent }) => onEvent({ type: 'start', stoppable: true }))
    render(<WorkbenchTerminal machineId="workshop" projectId="tide" onClose={() => {}} />)
    type(field(), 'npm test')
    expect(await screen.findByText('The connection closed before the command finished.')).toBeVisible()
  })

  it('keeps output in the order it was printed, and only the end of an endless one', () => {
    const add = (state, ...parts) => parts.reduce((now, [stream, text]) => addOutput(now, stream, text), state)
    const start = { output: [], cut: false }
    expect(add(start, ['stdout', 'a'], ['stdout', 'b'], ['stderr', 'c'], ['stdout', 'd']).output.map(part => part.text)).toEqual(['ab', 'c', 'd'])
    const long = add(start, ['stderr', 'x'.repeat(10)], ['stdout', `${'y'.repeat(200_000)}end`])
    expect(long.cut).toBe(true)
    expect(long.output).toHaveLength(1)
    expect(long.output[0].text).toHaveLength(200_000)
    expect(long.output[0].text.endsWith('end')).toBe(true)
  })
})
