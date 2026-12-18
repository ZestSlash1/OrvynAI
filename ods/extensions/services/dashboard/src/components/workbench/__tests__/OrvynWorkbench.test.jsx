import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { WorkbenchProvider } from '../WorkbenchContext'
import OrvynWorkbench from '../OrvynWorkbench'
import WorkbenchTopBar from '../WorkbenchTopBar'
import Sidebar from '../../Sidebar'
import { ThemeProvider } from '../../../contexts/ThemeContext'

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
    expect(screen.queryByRole('button', { name: /Diffs/i })).toBeNull()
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
    const diffsBtn = within(bar).getByRole('button', { name: /Diffs/i })
    const terminalBtn = within(bar).getByRole('button', { name: /Terminal/i })
    expect(filesBtn).toHaveAttribute('aria-expanded', 'false')
    expect(diffsBtn).toHaveAttribute('aria-expanded', 'false')
    expect(terminalBtn).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(diffsBtn)
    expect(diffsBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Git diffs')).toBeTruthy()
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

  it('renders streamedChanges from WorkbenchProvider inside GitDiffViewer when Diffs is toggled', async () => {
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
    const badge = within(bar).getByTestId('diffs-count-badge')
    expect(badge.textContent).toBe('1')

    fireEvent.click(within(bar).getByRole('button', { name: /Diffs/i }))
    const diffsAside = screen.getByLabelText('Git diffs')
    await waitFor(() => {
      expect(within(within(diffsAside).getByRole('list', { name: /Changed files/i })).getByText('src/live-edit.js')).toBeTruthy()
    })
    expect(within(diffsAside).getByText('const v = 2;')).toBeTruthy()
  })
})