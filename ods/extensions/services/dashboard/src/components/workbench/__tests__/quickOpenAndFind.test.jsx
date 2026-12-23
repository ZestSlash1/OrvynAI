import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishConversationContext } from '../../../lib/orvynWorkbench'
import { codeEditor } from '../../../test/codeEditor'
import OrvynWorkbench from '../OrvynWorkbench'
import { WorkbenchProvider } from '../WorkbenchContext'

const FILES = {
  'README.md': '# Tide\n',
  'src/tides/forecast.js': 'const step = 5\n\nexport function forecast() {\n  return step * 2\n}\n',
  'src/tides/forecast.test.js': 'test\n',
}
const entries = [
  { path: 'src', name: 'src', type: 'dir' }, { path: 'src/tides', name: 'tides', type: 'dir' },
  ...Object.keys(FILES).map(path => ({ path, name: path.split('/').pop(), type: 'file' })),
]
const json = body => ({ ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), json: async () => body, text: async () => JSON.stringify(body) })

beforeEach(() => {
  localStorage.clear()
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.stubGlobal('fetch', vi.fn(async url => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    if (pathname.endsWith('/tree')) return json({ entries })
    if (pathname.endsWith('/file')) { const content = FILES[searchParams.get('path')]; return json({ path: searchParams.get('path'), content, version: 'v1', binary: false, size: content.length }) }
    if (pathname.endsWith('/git-diff')) return json({ is_git: true, files: [{ path: 'src/tides/forecast.js', status: 'M', additions: 1, deletions: 0, patch: '' }] })
    return json({ uploads: [], projects: [], machines: [] })
  }))
})
afterEach(() => { publishConversationContext(null); vi.unstubAllGlobals() })

async function project() {
  // The open chat says which project it belongs to.
  publishConversationContext({ machineId: 'workshop', projectId: 'tide' })
  const view = render(<MemoryRouter><WorkbenchProvider>
    <OrvynWorkbench chat={<textarea aria-label="Message" />} />
  </WorkbenchProvider></MemoryRouter>)
  await screen.findByRole('button', { name: /^Changes,? ?1/ })
  return view
}
const quickOpen = async typed => {
  fireEvent.keyDown(window, { key: 'p', ctrlKey: true })
  const field = await screen.findByRole('combobox', { name: 'File name' })
  if (typed) fireEvent.change(field, { target: { value: typed } })
  return field
}

describe('opening a file by name', () => {
  it('finds it by a few letters and opens it with Enter', async () => {
    await project()
    const field = await quickOpen('ftest')
    await waitFor(() => expect(within(screen.getByRole('listbox', { name: 'Files' })).getAllByRole('option')).toHaveLength(1))
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(await screen.findByRole('textbox', { name: 'Editing src/tides/forecast.test.js' })).toBeVisible()
    expect(screen.queryByRole('combobox', { name: 'File name' })).toBeNull()
  })

  it('goes to a line with ":4", chosen with the arrows', async () => {
    await project()
    const field = await quickOpen('fore:4')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2))
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    fireEvent.keyDown(field, { key: 'Enter' })
    const code = await codeEditor('src/tides/forecast.js')
    await waitFor(() => expect(code.selection[0]).toBe(FILES['src/tides/forecast.js'].indexOf('  return')))
  })

  it('says so when nothing matches, and gives the focus back when closed', async () => {
    await project()
    screen.getByLabelText('Message').focus()
    const field = await quickOpen('zebra')
    expect(await screen.findByText('No file in this project matches “zebra”.')).toBeVisible()
    fireEvent(field.closest('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('combobox', { name: 'File name' })).toBeNull()
    expect(screen.getByLabelText('Message')).toHaveFocus()
  })

  it('says that the list is still being read, then fills in by itself', async () => {
    let arrive
    const other = fetch.getMockImplementation()
    fetch.mockImplementation(async url => String(url).includes('/tree') ? new Promise(resolve => { arrive = async () => resolve(await other(url)) }) : other(url))
    await project()
    await quickOpen('ftest')
    fetch.mockImplementation(other)
    // The changed file is known already; the rest is not.
    expect(screen.getByText('Reading the list of files…')).toBeVisible()
    await act(() => arrive())
    expect(await screen.findByRole('option', { name: /forecast\.test\.js/ })).toBeVisible()
  })

  it('leaves Ctrl+P to the browser outside a project', () => {
    render(<MemoryRouter><WorkbenchProvider><OrvynWorkbench chat={<p>Chat</p>} /></WorkbenchProvider></MemoryRouter>)
    const press = new window.KeyboardEvent('keydown', { key: 'p', ctrlKey: true, cancelable: true, bubbles: true })
    window.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(false)
  })
})

describe('finding text in the open file', () => {
  it('lights every match, steps through them, and leaves the match selected', async () => {
    const { container } = await project()
    fireEvent.keyDown(await quickOpen('forecast.js'), { key: 'Enter' })
    const code = await codeEditor('src/tides/forecast.js')
    code.focus()
    fireEvent.keyDown(code.element, { key: 'f', ctrlKey: true })
    const find = screen.getByRole('textbox', { name: 'Find in this file' })
    fireEvent.change(find, { target: { value: 'STEP' } })
    const status = within(screen.getByRole('search', { name: 'Find in this file' })).getByRole('status')
    expect(status).toHaveTextContent('1 of 2')
    expect(container.querySelectorAll('mark.orvyn-code-match')).toHaveLength(2)
    fireEvent.keyDown(find, { key: 'Enter' })
    expect(status).toHaveTextContent('2 of 2')
    fireEvent.keyDown(find, { key: 'Enter' })
    expect(status).toHaveTextContent('1 of 2')
    fireEvent.keyDown(find, { key: 'Enter', shiftKey: true })
    expect(status).toHaveTextContent('2 of 2')
    fireEvent.keyDown(find, { key: 'Escape' })
    expect(screen.queryByRole('search', { name: 'Find in this file' })).toBeNull()
    expect(container.querySelector('.orvyn-code-match')).toBeNull()
    expect(code.element).toHaveFocus()
    expect(code.value.slice(...code.selection)).toBe('step')
    expect(code.selection[0]).toBe(FILES['src/tides/forecast.js'].lastIndexOf('step'))
  })

  it('says when there is nothing to find', async () => {
    await project()
    fireEvent.keyDown(await quickOpen('forecast.js'), { key: 'Enter' })
    const code = await codeEditor('src/tides/forecast.js')
    fireEvent.keyDown(code.element, { key: 'f', ctrlKey: true })
    fireEvent.change(screen.getByRole('textbox', { name: 'Find in this file' }), { target: { value: 'moon' } })
    expect(screen.getByText('No matches')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
  })
})

describe('on a phone', () => {
  it('shows the changes and the files as full pages that close', async () => {
    vi.stubGlobal('matchMedia', query => ({ matches: query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    await project()
    fireEvent.click(screen.getByRole('button', { name: /^Changes/ }))
    const changes = screen.getByRole('dialog', { name: 'Changes' })
    expect(within(changes).getByRole('list', { name: 'Changed files' })).toBeVisible()
    fireEvent.click(within(changes).getByRole('button', { name: 'Close changes' }))
    expect(screen.queryByRole('dialog', { name: 'Changes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    const files = screen.getByRole('dialog', { name: 'Project files' })
    fireEvent(files, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog', { name: 'Project files' })).toBeNull()
  })
})
