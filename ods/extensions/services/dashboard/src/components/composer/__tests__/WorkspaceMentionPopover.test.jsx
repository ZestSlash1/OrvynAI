import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import { render } from '../../../test/test-utils'
import { WorkbenchProvider } from '../../workbench/WorkbenchContext'
import Pixel from '../../../pages/Pixel'
import * as machinesApi from '../../../lib/machinesApi'
import WorkspaceMentionPopover, { findWorkspaceMention } from '../WorkspaceMentionPopover'

const SAMPLE_TREE = {
  project: 'aether',
  entries: [
    { name: 'src', path: 'src', type: 'dir', depth: 1 },
    { name: 'components', path: 'src/components', type: 'dir', depth: 2 },
    { name: 'workbench', path: 'src/components/workbench', type: 'dir', depth: 3 },
    { name: 'WorkbenchTerminal.jsx', path: 'src/components/workbench/WorkbenchTerminal.jsx', type: 'file', depth: 4 },
    { name: 'OrvynWorkbench.jsx', path: 'src/components/workbench/OrvynWorkbench.jsx', type: 'file', depth: 4 },
    { name: 'App.jsx', path: 'src/App.jsx', type: 'file', depth: 2 },
    { name: 'README.md', path: 'README.md', type: 'file', depth: 1 },
  ],
}

describe('WorkspaceMentionPopover', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('loads getMachineTree once per (machineId, projectId) pair and fuzzy-filters file and folder paths', async () => {
    const treeSpy = vi.spyOn(machinesApi, 'getMachineTree').mockResolvedValue(SAMPLE_TREE)

    const { rerender } = render(
      <WorkspaceMentionPopover
        machineId="homelab-2"
        projectId="aether"
        query=""
        onSelect={() => {}}
        onClose={() => {}}
      />
    )

    await waitFor(() => expect(screen.getByText('src/App.jsx')).toBeTruthy())
    expect(screen.getByText('src/components/workbench')).toBeTruthy()
    expect(treeSpy).toHaveBeenCalledTimes(1)
    expect(treeSpy).toHaveBeenCalledWith('homelab-2', 'aether', expect.any(Object))

    rerender(
      <WorkspaceMentionPopover
        machineId="homelab-2"
        projectId="aether"
        query="wbterm"
        onSelect={() => {}}
        onClose={() => {}}
      />
    )

    expect(treeSpy).toHaveBeenCalledTimes(1)
    expect(screen.getByText('src/components/workbench/WorkbenchTerminal.jsx')).toBeTruthy()
    expect(screen.queryByText('README.md')).toBeNull()

    rerender(
      <WorkspaceMentionPopover
        machineId="homelab-2"
        projectId="other-repo"
        query=""
        onSelect={() => {}}
        onClose={() => {}}
      />
    )

    await waitFor(() => expect(treeSpy).toHaveBeenCalledTimes(2))
    expect(treeSpy).toHaveBeenLastCalledWith('homelab-2', 'other-repo', expect.any(Object))
  })

  it('invokes onSelect with the chosen path on click or Enter and closes on Escape', async () => {
    vi.spyOn(machinesApi, 'getMachineTree').mockResolvedValue(SAMPLE_TREE)
    const onSelect = vi.fn()
    const onClose = vi.fn()

    render(
      <WorkspaceMentionPopover
        machineId="homelab-2"
        projectId="aether"
        query="src/"
        onSelect={onSelect}
        onClose={onClose}
      />
    )

    const appOption = await screen.findByRole('option', { name: /src\/App\.jsx/i })
    fireEvent.click(appOption)
    expect(onSelect).toHaveBeenCalledWith('src/App.jsx')

    onSelect.mockClear()
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('findWorkspaceMention detects @query without interfering with /extensions @ or emails', () => {
    expect(findWorkspaceMention('@')).toEqual({ query: '', start: 0, end: 1 })
    expect(findWorkspaceMention('Inspect @src/App')).toEqual({ query: 'src/App', start: 8, end: 16 })
    expect(findWorkspaceMention('Check @wb now', 9)).toEqual({ query: 'wb', start: 6, end: 9 })
    expect(findWorkspaceMention('/extension @doc')).toBeNull()
    expect(findWorkspaceMention('/extensions @')).toBeNull()
    expect(findWorkspaceMention('user@example.com')).toBeNull()
    expect(findWorkspaceMention('@src/App.jsx ')).toBeNull()
  })

  it('wires @<query> in project-bound Pixel composer without breaking PortalExtensionMention', async () => {
    vi.spyOn(machinesApi, 'getMachineTree').mockResolvedValue(SAMPLE_TREE)
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes('/api/extensions/catalog')) {
        return {
          ok: true,
          json: async () => ({
            extensions: [{ id: 'docling', name: 'Docling', installable: true, description: 'Document parser' }],
          }),
        }
      }
      return {
        ok: true,
        json: async () => ({ available: true, model: 'pixel/default' }),
      }
    }))

    render(
      <WorkbenchProvider initialMachineId="homelab-2" initialProjectId="aether">
        <Pixel />
      </WorkbenchProvider>
    )

    const textarea = await waitFor(() => {
      const el = document.querySelector('textarea.pixel-composer-input')
      expect(el).toBeTruthy()
      expect(el).not.toBeDisabled()
      return el
    })

    fireEvent.change(textarea, { target: { value: 'Check @wbterm', selectionStart: 13 } })
    const popover = await screen.findByTestId('workspace-mention-popover')
    expect(popover).toBeTruthy()
    await waitFor(() => expect(screen.getByText('src/components/workbench/WorkbenchTerminal.jsx')).toBeTruthy())

    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(textarea.value).toBe('Check @src/components/workbench/WorkbenchTerminal.jsx ')
    expect(screen.queryByTestId('workspace-mention-popover')).toBeNull()

    fireEvent.change(textarea, { target: { value: '/extensions @doc', selectionStart: 16 } })
    expect(screen.queryByTestId('workspace-mention-popover')).toBeNull()
    expect(await screen.findByRole('group', { name: 'Mention an ODS extension' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: /Docling/ })).toBeTruthy()

    vi.unstubAllGlobals()
  })
})
