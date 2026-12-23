import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './copyText'
import { nestEntries, searchPreview } from './machinesApi'
import { recentFiles, rememberFile } from './recentFiles'
import { useMessageRecall } from './useMessageRecall'
import { useWorkTitle } from './useWorkTitle'

describe('bringing back what you sent', () => {
  const messages = [
    { role: 'user', content: 'First' }, { role: 'assistant', content: 'a' },
    { role: 'user', content: 'Second\nwith two lines' }, { role: 'assistant', content: 'b' },
    { role: 'user', content: 'Second\nwith two lines' }, { role: 'assistant', content: 'c' },
  ]
  function Box({ start = '' }) {
    const [value, setValue] = useState(start)
    const recall = useMessageRecall(messages, value, setValue)
    return <textarea aria-label="box" value={value} onChange={event => setValue(event.target.value)} onKeyDown={event => recall(event)} />
  }
  const box = () => screen.getByLabelText('box')
  const press = (key, caret, options) => { if (caret !== undefined) box().setSelectionRange(caret, caret); fireEvent.keyDown(box(), { key, ...options }) }

  it('goes back with the up arrow, skips repeats, and forward again', () => {
    render(<Box />)
    press('ArrowUp')
    expect(box()).toHaveValue('Second\nwith two lines')
    press('ArrowUp', 0)
    expect(box()).toHaveValue('First')
    press('ArrowUp', 0)
    expect(box()).toHaveValue('First')
    press('ArrowDown', 5)
    expect(box()).toHaveValue('Second\nwith two lines')
    press('ArrowDown', box().value.length)
    expect(box()).toHaveValue('')
  })
  it('moves between the lines of a recalled message first', () => {
    render(<Box />)
    press('ArrowUp')
    press('ArrowUp', box().value.length)
    expect(box()).toHaveValue('Second\nwith two lines')
  })
  it('never replaces a draft, and leaves other shortcuts alone', () => {
    render(<Box start="My draft" />)
    press('ArrowUp', 0)
    expect(box()).toHaveValue('My draft')
    fireEvent.change(box(), { target: { value: '' } })
    press('ArrowUp', 0, { altKey: true })
    press('ArrowDown', 0)
    expect(box()).toHaveValue('')
  })
})

describe('the browser tab', () => {
  let hidden = false
  afterEach(() => { hidden = false; vi.restoreAllMocks() })
  const run = () => {
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    return renderHook(({ working, ending }) => useWorkTitle(working, ending), { initialProps: { working: false, ending: undefined } })
  }
  it('says when Orvyn works, and how it ended while you were away', () => {
    const { rerender, unmount } = run()
    expect(document.title).toBe('Orvyn')
    rerender({ working: true })
    expect(document.title).toBe('Working – Orvyn')
    hidden = true
    rerender({ working: false, ending: 'done' })
    expect(document.title).toBe('Done – Orvyn')
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    expect(document.title).toBe('Orvyn')
    unmount()
  })
  it.each([['question', 'Has a question – Orvyn'], ['stopped', 'Stopped – Orvyn'], ['error', 'Needs a look – Orvyn']])('names an ending of "%s"', (ending, title) => {
    const { rerender } = run()
    rerender({ working: true })
    hidden = true
    rerender({ working: false, ending })
    expect(document.title).toBe(title)
  })
  it('stays quiet when you watched it finish', () => {
    const { rerender } = run()
    rerender({ working: true })
    rerender({ working: false, ending: 'done' })
    expect(document.title).toBe('Orvyn')
  })
})

describe('copying', () => {
  afterEach(() => { vi.unstubAllGlobals(); delete document.execCommand })
  it('also works on a plain http address, where the clipboard is missing', async () => {
    vi.stubGlobal('navigator', { clipboard: undefined })
    let selected
    document.execCommand = vi.fn(() => { selected = document.activeElement.value; return true })
    await copyText('npm test')
    expect(selected).toBe('npm test')
    expect(document.querySelector('textarea')).toBeNull()
    document.execCommand = vi.fn(() => false)
    await expect(copyText('npm test')).rejects.toThrow('did not allow copying')
  })
})

describe('files opened lately', () => {
  it('are kept per project, newest first and only a few', () => {
    localStorage.clear()
    for (let i = 0; i < 15; i += 1) rememberFile('tide', `src/${i}.js`)
    rememberFile('tide', 'src/7.js')
    rememberFile('notes', 'today.md')
    expect(recentFiles('tide').slice(0, 3)).toEqual(['src/7.js', 'src/14.js', 'src/13.js'])
    expect(recentFiles('tide')).toHaveLength(12)
    expect(recentFiles('notes')).toEqual(['today.md'])
    localStorage.setItem('orvyn.recent-files.v1', '{broken')
    expect(recentFiles('tide')).toEqual([])
  })
})

describe('what a machine sends', () => {
  const row = (path, type = 'file') => ({ path, type, name: path.split('/').pop() })
  it('becomes a tree, each path once', () => {
    const tree = nestEntries([row('src', 'dir'), row('README.md'), row('src/lib', 'dir'), row('src/a.js'), row('src/lib/b.js'), row('src/a.js')])
    expect(tree.map(node => node.path)).toEqual(['src', 'README.md'])
    expect(tree[0].children.map(node => node.path)).toEqual(['src/lib', 'src/a.js'])
    expect(tree[0].children[0].children.map(node => node.path)).toEqual(['src/lib/b.js'])
  })
  it('gives a search result the text around the match, and where it starts', () => {
    const found = searchPreview({ path: 'a.js', line: 3, text: `${'x'.repeat(100)}const step = 5` }, 'STEP')
    expect(found).toMatchObject({ path: 'a.js', line: 3, column: 107, offset: 60 })
    expect(found.preview.slice(found.offset, found.offset + 4)).toBe('step')
  })
})
