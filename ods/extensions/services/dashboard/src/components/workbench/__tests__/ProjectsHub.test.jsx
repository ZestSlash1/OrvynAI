import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ProjectsHub from '../ProjectsHub'
import * as machinesApi from '../../../lib/machinesApi'
import { writeConversations } from '../../../lib/pixelConversations'

const mockSetMode = vi.fn()
const mockSetMobilePane = vi.fn()
const mockBindContext = vi.fn()

vi.mock('../WorkbenchContext', () => ({
  useWorkbench: () => ({
    setMode: mockSetMode,
    setMobilePane: mockSetMobilePane,
    bindContext: mockBindContext,
  }),
}))

vi.mock('../../../lib/machinesApi', async () => {
  const actual = await vi.importActual('../../../lib/machinesApi')
  return {
    ...actual,
    listMachines: vi.fn(),
    listMachineProjects: vi.fn(),
    createMachineProject: vi.fn(),
  }
})

describe('ProjectsHub', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
    HTMLDialogElement.prototype.close = function close() { this.open = false }

    machinesApi.listMachines.mockResolvedValue([
      { machine_id: 'homelab-2', label: 'HOMELAB 2', online: true },
      { machine_id: 'zebi-sg-01', label: 'zebi-sg-01', online: false },
      { machine_id: 'uploads', label: 'Orvyn Uploads', online: true },
    ])

    machinesApi.listMachineProjects.mockImplementation(async (machineId) => {
      if (machineId === 'homelab-2') return [{ id: 'aether', name: 'aether' }]
      if (machineId === 'zebi-sg-01') {
        const err = new Error('Machine is offline')
        err.status = 503
        err.code = 'machine_offline'
        err.offline = true
        throw err
      }
      return [{ id: 'scratch', name: 'scratch' }]
    })

    const now = Date.now()
    writeConversations([
      {
        schema: 1,
        chatId: 'chat-homelab-1',
        machineId: 'homelab-2',
        projectId: 'aether',
        status: 'unread',
        updatedAt: now - 120_000,
        messages: [{ role: 'user', content: 'Fix GPU upscale' }],
      },
      {
        schema: 1,
        chatId: 'chat-zebi-1',
        machineId: 'zebi-sg-01',
        projectId: 'dashboard',
        status: 'idle',
        updatedAt: now - 300_000,
        messages: [{ role: 'user', content: 'Cached zebi thread' }],
      },
    ])
  })

  it('renders project groups, unread dot, and switches machines with offline badge', async () => {
    render(<ProjectsHub />)

    await waitFor(() => {
      expect(screen.getByText('aether')).toBeInTheDocument()
    })

    expect(screen.getByText('Fix GPU upscale')).toBeInTheDocument()
    const unreadDot = screen.getByLabelText('Unread')
    expect(unreadDot).toHaveAttribute('data-status', 'unread')

    fireEvent.click(screen.getByRole('combobox', { name: 'Select machine' }))
    fireEvent.click(screen.getByRole('option', { name: /zebi-sg-01/ }))

    await waitFor(() => {
      expect(screen.getByText('zebi-sg-01 offline')).toBeInTheDocument()
    })
    expect(screen.getByText('Cached zebi thread')).toBeInTheDocument()
  })

  it('dispatches ods:pixel-new-task when clicking + on a project row', async () => {
    const dispatched = []
    const handler = (event) => dispatched.push(event.detail)
    window.addEventListener('ods:pixel-new-task', handler)

    try {
      render(<ProjectsHub />)
      await waitFor(() => {
        expect(screen.getByLabelText('New conversation in aether')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByLabelText('New conversation in aether'))

      expect(dispatched).toHaveLength(1)
      expect(dispatched[0]).toEqual({ machineId: 'homelab-2', projectId: 'aether' })
      expect(mockBindContext).toHaveBeenCalledWith({ machineId: 'homelab-2', projectId: 'aether' })
      expect(mockSetMode).toHaveBeenCalledWith('chat')
    } finally {
      window.removeEventListener('ods:pixel-new-task', handler)
    }
  })

  it('dispatches ods:pixel-new-task with initialPrompt on bottom composer submit', async () => {
    const dispatched = []
    const handler = (event) => dispatched.push(event.detail)
    window.addEventListener('ods:pixel-new-task', handler)

    try {
      render(<ProjectsHub />)
      await waitFor(() => {
        expect(screen.getByText('aether')).toBeInTheDocument()
      })

      const input = screen.getByRole('textbox', { name: 'Ask about a project, or begin something new' })
      fireEvent.change(input, { target: { value: 'Run tests in aether' } })
      fireEvent.click(screen.getByLabelText('Send prompt'))

      expect(dispatched).toHaveLength(1)
      expect(dispatched[0]).toEqual({
        machineId: 'homelab-2',
        projectId: 'aether',
        initialPrompt: 'Run tests in aether',
      })
      expect(mockSetMode).toHaveBeenCalledWith('chat')
    } finally {
      window.removeEventListener('ods:pixel-new-task', handler)
    }
  })

  it('dispatches ods:pixel-new-task with initialImageFile when attaching an image', async () => {
    const dispatched = []
    const handler = (event) => dispatched.push(event.detail)
    window.addEventListener('ods:pixel-new-task', handler)

    try {
      render(<ProjectsHub />)
      await waitFor(() => {
        expect(screen.getByText('aether')).toBeInTheDocument()
      })

      const file = new File(['abc'], 'photo.png', { type: 'image/png' })
      const fileInput = screen.getByLabelText('Choose image')
      fireEvent.change(fileInput, { target: { files: [file] } })

      expect(dispatched).toHaveLength(1)
      expect(dispatched[0]).toEqual({
        machineId: 'homelab-2',
        projectId: 'aether',
        initialImageFile: file,
      })
      expect(mockSetMode).toHaveBeenCalledWith('chat')
      expect(mockSetMobilePane).toHaveBeenCalledWith('chat')
    } finally {
      window.removeEventListener('ods:pixel-new-task', handler)
    }
  })

  it('makes a new project on the chosen machine, and says why it could not', async () => {
    machinesApi.createMachineProject.mockRejectedValueOnce(new Error('There is one already')).mockResolvedValueOnce({ id: 'shop', name: 'shop' })
    render(<ProjectsHub />)
    await screen.findByText('aether')
    fireEvent.click(screen.getByRole('button', { name: 'New project' }))
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: ' shop ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('There is one already')
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByLabelText('Project name')).toBeNull())
    expect(machinesApi.createMachineProject).toHaveBeenLastCalledWith('homelab-2', { name: 'shop', git_url: null })
  })
})
