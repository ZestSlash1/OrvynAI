import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import * as machinesApi from '../../../lib/machinesApi'
import { MemoryRouter } from 'react-router-dom'
import { WorkbenchProvider } from '../WorkbenchContext'
import OrvynWorkbench from '../OrvynWorkbench'
import WorkbenchTerminal from '../WorkbenchTerminal'

describe('WorkbenchTerminal', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('executes a command via execMachineCommand, displays stdout, and shows neutral exit 0 pill', async () => {
    const execSpy = vi.spyOn(machinesApi, 'execMachineCommand').mockResolvedValue({
      stdout: 'v24.16.0\n',
      stderr: '',
      exit_code: 0,
    })

    render(<WorkbenchTerminal machineId="homelab-2" projectId="aether" onClose={() => {}} />)

    const input = screen.getByPlaceholderText(/run command/i)
    fireEvent.change(input, { target: { value: 'node -v' } })
    fireEvent.submit(input.closest('form'))

    await waitFor(() => expect(screen.getByText(/v24\.16\.0/)).toBeTruthy())
    expect(execSpy).toHaveBeenCalledWith('homelab-2', { project: 'aether', command: 'node -v' })

    const pill = screen.getByTestId('terminal-exit-pill')
    expect(pill.textContent).toContain('0')
    expect(pill.className).not.toContain('#F43F5E')
  })

  it('displays stderr and #F43F5E exit-code pill on non-zero exit', async () => {
    vi.spyOn(machinesApi, 'execMachineCommand').mockResolvedValue({
      stdout: '',
      stderr: 'command not found: badcmd\n',
      exit_code: 127,
    })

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
    vi.spyOn(machinesApi, 'execMachineCommand')
      .mockResolvedValueOnce({ stdout: 'first\n', stderr: '', exit_code: 0 })
      .mockResolvedValueOnce({ stdout: 'second\n', stderr: '', exit_code: 0 })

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
    vi.spyOn(machinesApi, 'execMachineCommand').mockResolvedValue({
      stdout: 'hello world\n',
      stderr: '',
      exit_code: 0,
    })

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
})
