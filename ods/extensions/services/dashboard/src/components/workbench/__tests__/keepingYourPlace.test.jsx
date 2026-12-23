// You and Orvyn work in the same files, so your cursor has to stay on your line.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as machinesApi from '../../../lib/machinesApi'
import { WORKBENCH_COMPOSER_INSERT } from '../../../lib/orvynWorkbench'
import { forgetEditsInMemory } from '../../../lib/unsavedEdits'
import { codeEditor as code } from '../../../test/codeEditor'
import { useEditorTabs } from '../useEditorTabs'
import WorkbenchEditor from '../WorkbenchEditor'

const A = 'src/a.js'
const B = 'src/b.js'
const noop = () => {}
const NO_VERSIONS = new Map()
let disk, asked, page

function Page() {
  const [pulse, setPulse] = useState(0)
  const editor = useEditorTabs({ machineId: 'workshop', project: 'tide', versions: NO_VERSIONS, pulse, markSaved: noop, clearModified: noop })
  page = { editor, look: () => setPulse(value => value + 1) }
  return <><textarea aria-label="Message" /><WorkbenchEditor project="tide" machineId="workshop" editor={editor} mode="split" /></>
}
const open = async (path, position) => { act(() => page.editor.open(path, position)); return code(path) }
const select = (area, from, to) => area.select(from, to)
const change = async (path, content) => { disk[path] = { content, version: `${disk[path].version}+` }; await act(async () => { page.look() }) }
const status = () => screen.getByLabelText('File status')
const lineWithCursor = area => area.line

beforeEach(() => {
  localStorage.clear()
  forgetEditsInMemory()
  disk = { [A]: { content: 'one\ntwo\nthree\nfour\n', version: '1' }, [B]: { content: 'uno\ndos\ntres\ncuatro\n', version: '1' } }
  vi.spyOn(machinesApi, 'readMachineFile').mockImplementation(async (machine, project, path) => ({ ...disk[path], binary: false, size: 9 }))
  asked = vi.fn()
  window.addEventListener(WORKBENCH_COMPOSER_INSERT, asked)
})
afterEach(() => { vi.restoreAllMocks(); window.removeEventListener(WORKBENCH_COMPOSER_INSERT, asked) })

describe('moving between files', () => {
  it('goes to a line in the file it was meant for, once', async () => {
    render(<Page />)
    const a = await open(A, { line: 3 })
    await waitFor(() => expect(a.element).toHaveFocus())
    expect(lineWithCursor(a)).toBe('three')
    expect(status()).toHaveTextContent('Ln 3, Col 1')
    const b = await open(B)
    expect(status()).toHaveTextContent('Ln 1, Col 1')
    b.focus()
    expect(lineWithCursor(b)).toBe('uno')
  })

  it('brings you back to where you were, also after a look at the differences', async () => {
    render(<Page />)
    select(await open(A), 5, 7)
    await open(B)
    act(() => page.editor.setActive(A))
    const back = await code(A)
    expect(status()).toHaveTextContent('Ln 2, Col 2')
    back.focus()
    expect(back.selection).toEqual([5, 7])
    fireEvent.click(screen.getByRole('button', { name: 'Diff' }))
    fireEvent.click(screen.getByRole('button', { name: 'Code' }))
    expect(status()).toHaveTextContent('Ln 2, Col 2')
  })

  it('asks about the selection in this file, never about one made in another', async () => {
    render(<Page />)
    select(await open(A), 0, 7)
    await open(B)
    fireEvent.click(screen.getByRole('button', { name: 'Ask Orvyn about this file' }))
    expect(asked.mock.calls.at(-1)[0].detail).toMatchObject({ text: 'About `src/b.js`: ' })
    act(() => page.editor.setActive(A))
    await code(A)
    fireEvent.click(screen.getByRole('button', { name: 'Ask Orvyn about this file' }))
    expect(asked.mock.calls.at(-1)[0].detail.text).toContain('About `src/a.js`, lines 1–2:')
  })

  it('does not take the keyboard from a message you started to write', async () => {
    render(<Page />)
    screen.getByRole('textbox', { name: 'Message' }).focus()
    const a = await open(A, { line: 2 })
    expect(status()).toHaveTextContent('Ln 2, Col 1')
    expect(a.element).not.toHaveFocus()
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus()
  })
})

describe('when Orvyn changes the file you are in', () => {
  it('keeps the cursor on your line, so the next letter goes where you expect', async () => {
    render(<Page />)
    const a = await open(A)
    select(a, a.value.indexOf('three') + 2)
    await change(A, 'zero\nhalf\none\ntwo\nthree\nfour\n')
    await waitFor(() => expect(a.value).toBe('zero\nhalf\none\ntwo\nthree\nfour\n'))
    expect(a.selection[0]).toBe(a.value.indexOf('three') + 2)
    expect(status()).toHaveTextContent('Ln 5, Col 3')
  })

  it('keeps your place in a file that is open behind another one', async () => {
    render(<Page />)
    select(await open(A), 'one\ntwo\n'.length)
    await open(B)
    await change(A, 'zero\none\ntwo\nthree\nfour\n')
    act(() => page.editor.setActive(A))
    await code(A)
    expect(status()).toHaveTextContent('Ln 4, Col 1')
  })

  it('says so without moving the code, and shows the change when asked', async () => {
    const { container } = render(<Page />)
    const a = await open(A)
    select(a, 0)
    await change(A, 'one\ntwo\nthree\nfour\n\nfive\n')
    const show = await screen.findByRole('button', { name: 'Show' })
    expect(lineWithCursor(a)).toBe('one')
    const lit = [...container.querySelectorAll('.orvyn-code-flash')]
    expect(lit).toHaveLength(2)
    const animation = lit[0].className.match(/is-[ab]/)[0]
    await new Promise(resolve => setTimeout(resolve, 5))
    fireEvent.click(show)
    // Past the empty line, to the first one with something on it.
    await waitFor(() => expect(lineWithCursor(a)).toBe('five'))
    // Another animation name: the light starts again.
    const again = [...container.querySelectorAll('.orvyn-code-flash')]
    expect(again).toHaveLength(2)
    expect(again[0]).not.toHaveClass(animation)
    expect(screen.getByText('Orvyn changed this file')).toBeVisible()
  })
})

it('stays on your line when the file is formatted', async () => {
  render(<Page />)
  const a = await open(A)
  a.replace('one   \ntwo   \nthree\n')
  select(a, a.value.indexOf('three') + 1)
  fireEvent.click(screen.getByRole('button', { name: 'Format document' }))
  await waitFor(() => expect(a.value).toBe('one\ntwo\nthree\n'))
  expect(a.selection[0]).toBe(a.value.indexOf('three') + 1)
})

describe('undo', () => {
  it('survives a look at another file and at the differences', async () => {
    render(<Page />)
    const a = await open(A)
    select(a, 0)
    a.type('my ')
    await open(B)
    act(() => page.editor.setActive(A))
    fireEvent.click(screen.getByRole('button', { name: 'Diff' }))
    fireEvent.click(screen.getByRole('button', { name: 'Code' }))
    const back = await code(A)
    expect(back.value).toBe('my one\ntwo\nthree\nfour\n')
    back.undo()
    expect(back.value).toBe('one\ntwo\nthree\nfour\n')
    expect(screen.getByText('Saved')).toBeVisible()
    back.redo()
    expect(screen.getByText('Unsaved')).toBeVisible()
  })

  it('takes back your typing, never what Orvyn wrote meanwhile', async () => {
    render(<Page />)
    const a = await open(A)
    select(a, 'one\ntwo'.length)
    a.type('!')
    vi.spyOn(machinesApi, 'writeMachineFile').mockImplementation(async (machine, { content }) => { disk[A] = { content, version: 'saved' }; return { version: 'saved' } })
    await act(() => page.editor.save(A))
    await change(A, 'zero\none\ntwo!\nthree\nfour\n')
    await waitFor(() => expect(a.value).toBe('zero\none\ntwo!\nthree\nfour\n'))
    a.undo()
    expect(a.value).toBe('zero\none\ntwo\nthree\nfour\n')
    a.undo()
    expect(a.value).toBe('zero\none\ntwo\nthree\nfour\n')
  })

  it('takes back a Format', async () => {
    render(<Page />)
    const a = await open(A)
    a.replace('one   \n')
    fireEvent.click(screen.getByRole('button', { name: 'Format document' }))
    await waitFor(() => expect(a.value).toBe('one\n'))
    a.undo()
    expect(a.value).toBe('one   \n')
  })

  it('starts again when you close the file and discard your changes', async () => {
    render(<Page />)
    const a = await open(A)
    a.type('my ')
    vi.stubGlobal('confirm', () => true)
    act(() => page.editor.close(A))
    vi.unstubAllGlobals()
    const again = await open(A)
    expect(again.value).toBe('one\ntwo\nthree\nfour\n')
    again.undo()
    expect(again.value).toBe('one\ntwo\nthree\nfour\n')
  })
})

it('gives a Windows file its own line breaks back when it is saved', async () => {
  disk[A].content = 'one\r\ntwo\r\n'
  const write = vi.spyOn(machinesApi, 'writeMachineFile').mockResolvedValue({ version: '2' })
  render(<Page />)
  const a = await open(A)
  expect(screen.getByText('Saved')).toBeVisible()
  select(a, 3)
  a.type('!')
  await act(() => page.editor.save(A))
  expect(write.mock.calls[0][1].content).toBe('one!\r\ntwo\r\n')
})
