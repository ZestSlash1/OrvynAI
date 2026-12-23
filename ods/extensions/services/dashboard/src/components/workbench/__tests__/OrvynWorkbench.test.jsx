import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { publishConversationContext } from '../../../lib/orvynWorkbench'
import { WorkbenchProvider, useWorkbench } from '../WorkbenchContext'
import OrvynWorkbench from '../OrvynWorkbench'
import WorkbenchTopBar from '../WorkbenchTopBar'
import Sidebar from '../../Sidebar'
import { ThemeProvider } from '../../../contexts/ThemeContext'
import '../highlight' // Loaded up front: no test ends while the colours are still loading.

describe('OrvynWorkbench individual chat vs project mode', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      text: async () => JSON.stringify({ uploads: [], projects: [], machines: [] }),
      json: async () => ({ uploads: [], projects: [], machines: [] }),
    })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('hides project bar and IDE toggles when no project is bound', () => {
    const { container } = render(
      <MemoryRouter>
        <WorkbenchProvider initialProjectId={null}>
          <WorkbenchTopBar onToggleSidebar={() => {}} />
          <OrvynWorkbench chat={<div data-testid="chat-body">Hello</div>} />
        </WorkbenchProvider>
      </MemoryRouter>
    )
    expect(screen.getByTestId('chat-body')).toBeTruthy()
    expect(container.querySelector('.orvyn-chat-bar')).toBeNull()
    expect(container.querySelector('.orvyn-chat-calm')).toBeTruthy()
    expect(container.querySelector('.orvyn-chat-calm')?.contains(screen.getByTestId('chat-body'))).toBe(true)
    expect(screen.queryByRole('button', { name: /Files/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Changes/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Terminal/i })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: /Workbench layout/i })).toBeNull()
    expect(container.querySelector('.orvyn-status-pill')).toBeNull()
  })

  it('treats __unassigned__ project as calm individual chat mode', () => {
    const { container } = render(
      <MemoryRouter>
        <WorkbenchProvider initialProjectId="__unassigned__">
          <OrvynWorkbench chat={<div data-testid="chat-body">Standalone</div>} />
        </WorkbenchProvider>
      </MemoryRouter>
    )
    expect(container.querySelector('.orvyn-chat-bar')).toBeNull()
    expect(container.querySelector('.orvyn-chat-calm')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Files/i })).toBeNull()
  })

  it('renders compact project bar and toggles when a project is bound', () => {
    const { container } = render(
      <MemoryRouter>
        <WorkbenchProvider initialMachineId="homelab-2" initialProjectId="aether">
          <WorkbenchTopBar onToggleSidebar={() => {}} />
          <OrvynWorkbench chat={<div data-testid="chat-body">Project chat</div>} />
        </WorkbenchProvider>
      </MemoryRouter>
    )
    const bar = container.querySelector('.orvyn-chat-bar')
    expect(bar).toBeTruthy()
    expect(container.querySelector('.orvyn-chat-calm')).toBeNull()
    expect(within(bar).getByRole('button', { name: /Projects/i })).toBeTruthy()
    expect(bar.textContent).toContain('homelab-2')
    expect(bar.textContent).toContain('aether')

    const filesBtn = within(bar).getByRole('button', { name: /Files/i })
    const changesBtn = within(bar).getByRole('button', { name: /Changes/i })
    const terminalBtn = within(bar).getByRole('button', { name: /Terminal/i })
    expect(filesBtn).toHaveAttribute('aria-expanded', 'false')
    expect(changesBtn).toHaveAttribute('aria-expanded', 'false')
    expect(terminalBtn).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(changesBtn)
    expect(changesBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('tab', { name: 'Changes', selected: true })).toBeVisible()
    // One pane at a time: files take the place of the changes, beside the same chat.
    fireEvent.click(filesBtn)
    expect(changesBtn).toHaveAttribute('aria-expanded', 'false')
    expect(filesBtn).toHaveAttribute('aria-expanded', 'true')
    expect(container.querySelectorAll('.orvyn-editor')).toHaveLength(1)
    fireEvent.click(terminalBtn)
    expect(terminalBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('radiogroup', { name: /Workbench layout/i })).toBeTruthy()
    expect(container.querySelector('.orvyn-status-pill')).toBeTruthy()
  })

  it('renders persistent 52px icon rail when collapsed and toggles theme', () => {
    const onToggleColorMode = vi.fn()
    render(
      <MemoryRouter>
        <ThemeProvider>
          <WorkbenchProvider initialProjectId={null}>
            <Sidebar
              status={{ version: '2.6.0' }}
              collapsed={true}
              onToggle={() => {}}
              colorMode="obsidian"
              onToggleColorMode={onToggleColorMode}
            />
          </WorkbenchProvider>
        </ThemeProvider>
      </MemoryRouter>
    )
    const aside = document.querySelector('aside.pixel-sidebar')
    expect(aside).toHaveAttribute('data-collapsed', 'true')
    expect(screen.getByRole('button', { name: 'New task' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Chats' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Projects' })).toBeTruthy()
    const themeBtn = screen.getByRole('button', { name: 'Toggle theme' })
    fireEvent.click(themeBtn)
    expect(onToggleColorMode).toHaveBeenCalledTimes(1)
  })

  it('renders full nav instead of rail actions when collapsed is true and mobileOpen is true', () => {
    render(
      <MemoryRouter>
        <ThemeProvider>
          <WorkbenchProvider initialProjectId={null}>
            <Sidebar
              status={{ version: '2.6.0' }}
              collapsed={true}
              mobileOpen={true}
              onToggle={() => {}}
              onMobileClose={() => {}}
              colorMode="obsidian"
              onToggleColorMode={() => {}}
            />
          </WorkbenchProvider>
        </ThemeProvider>
      </MemoryRouter>
    )
    const aside = document.querySelector('aside.pixel-sidebar')
    expect(aside).not.toHaveAttribute('data-collapsed', 'true')
    expect(aside.classList.contains('is-collapsed')).toBe(false)
    expect(aside.classList.contains('is-mobile-open')).toBe(true)
    expect(document.querySelector('.orvyn-rail-actions')).toBeNull()
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Toggle theme' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Get help on Discord' })).toBeTruthy()
  })

  it('renders streamedChanges from WorkbenchProvider in the changes view', async () => {
    const { container } = render(
      <MemoryRouter>
        <WorkbenchProvider
          initialMachineId="homelab-2"
          initialProjectId="aether"
          initialStreamedChanges={[
            {
              file: 'src/live-edit.js',
              kind: 'edit',
              before: 'const v = 1;',
              after: 'const v = 2;',
            },
          ]}
        >
          <OrvynWorkbench chat={<div data-testid="chat-body">Project chat</div>} />
        </WorkbenchProvider>
      </MemoryRouter>
    )
    const bar = container.querySelector('.orvyn-chat-bar')
    const badge = within(bar).getByTestId('changes-count-badge')
    expect(badge.textContent).toBe('1')

    fireEvent.click(within(bar).getByRole('button', { name: /Changes/i }))
    const list = await screen.findByRole('list', { name: 'Changed files' })
    expect(within(list).getByTitle('src/live-edit.js')).toBeVisible()
    expect(list.textContent).toContain('const v = 2;')
  })

  function project() {
    const view = render(
      <MemoryRouter>
        <WorkbenchProvider initialMachineId="homelab-2" initialProjectId="aether">
          <OrvynWorkbench chat={<div data-testid="chat-body">Project chat</div>} />
        </WorkbenchProvider>
      </MemoryRouter>
    )
    return { ...view, bar: within(view.container.querySelector('.orvyn-chat-bar')), bench: view.container.querySelector('.orvyn-workbench') }
  }

  it('hears a chat that names its project in the very moment the workspace changes', async () => {
    // The chat page loads later and tells once, while a file tab updates.
    const other = fetch.getMockImplementation()
    const file = JSON.stringify({ path: 'src/a.js', content: 'a\n', version: 'v1', size: 2, binary: false })
    fetch.mockImplementation(async url => String(url).includes('/file?') ? { ok: true, text: async () => file, json: async () => JSON.parse(file) } : other(url))
    function Chat() {
      useEffect(() => { publishConversationContext({ machineId: 'homelab-2', projectId: 'aether' }) }, [])
      return <p>Project chat</p>
    }
    function Page() {
      const { editor } = useWorkbench()
      const [arrived, setArrived] = useState(false)
      return <>
        <button type="button" onClick={() => { editor.open('src/a.js'); setArrived(true) }}>Load the chat</button>
        <OrvynWorkbench chat={arrived ? <Chat /> : null} />
      </>
    }
    const { container } = render(<MemoryRouter><WorkbenchProvider><Page /></WorkbenchProvider></MemoryRouter>)
    expect(container.querySelector('.orvyn-chat-bar')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Load the chat' }))
    await waitFor(() => expect(container.querySelector('.orvyn-chat-bar')).toBeTruthy())
    publishConversationContext(null)
  })

  it('answers its shortcuts by key position, so they also work on a Mac', () => {
    const { bar, bench } = project()
    fireEvent.keyDown(window, { key: '¢', code: 'Digit4', altKey: true })
    expect(bar.getByRole('button', { name: /Changes/i })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(window, { key: '`', code: 'Backquote', ctrlKey: true })
    expect(screen.getByRole('textbox', { name: 'Run command' })).toHaveFocus()
    fireEvent.keyDown(window, { key: '™', code: 'Digit2', altKey: true })
    expect(bench).toHaveAttribute('data-mode', 'chat')
    fireEvent.keyDown(window, { key: '1', code: 'Digit1' })
    expect(bench).toHaveAttribute('data-mode', 'chat')
  })

  it('keeps the terminal below the code, or below the chat when no code is open', () => {
    const { container, bar } = project()
    fireEvent.click(bar.getByRole('button', { name: 'Terminal' }))
    expect(container.querySelector('.orvyn-pane-chat .orvyn-terminal')).toBeTruthy()
    fireEvent.click(bar.getByRole('button', { name: /Changes/i }))
    expect(container.querySelector('.orvyn-pane-editor .orvyn-terminal')).toBeTruthy()
    expect(container.querySelectorAll('.orvyn-terminal')).toHaveLength(1)
  })

  it('resizes both dividers from the keyboard and remembers the sizes', () => {
    const { bar } = project()
    fireEvent.click(bar.getByRole('button', { name: /Changes/i }))
    fireEvent.click(bar.getByRole('button', { name: 'Terminal' }))
    const chat = screen.getByRole('separator', { name: 'Resize chat' })
    const terminal = screen.getByRole('separator', { name: 'Resize terminal' })
    const before = [Number(chat.getAttribute('aria-valuenow')), Number(terminal.getAttribute('aria-valuenow'))]
    fireEvent.keyDown(chat, { key: 'ArrowLeft' })
    fireEvent.keyDown(terminal, { key: 'ArrowUp' })
    expect([Number(chat.getAttribute('aria-valuenow')), Number(terminal.getAttribute('aria-valuenow'))]).toEqual([before[0] + 24, before[1] + 24])
    expect(JSON.parse(localStorage.getItem('orvyn.workbench-sizes.v1'))).toEqual({ chat: before[0] + 24, terminal: before[1] + 24 })
    fireEvent.doubleClick(chat)
    expect(Number(chat.getAttribute('aria-valuenow'))).toBe(before[0])
  })
})