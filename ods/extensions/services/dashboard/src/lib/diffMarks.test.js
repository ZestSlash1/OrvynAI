import { describe, expect, it } from 'vitest'
import { changedRange, markChangedWords, markHtml } from './diffMarks'

describe('changed words in a diff', () => {
  it('finds the part between the shared start and end', () => {
    expect(changedRange('const step = 10 * 60', 'const step = 5 * 60')).toEqual({ before: [13, 15], after: [13, 14] })
    expect(changedRange('call(a)', 'call(a, b)')).toEqual({ before: [6, 6], after: [6, 9] })
  })
  it('says nothing about a line that was mostly rewritten', () => {
    expect(changedRange('const step = 1', 'return cached(key)')).toBeNull()
    expect(changedRange('', '')).toBeNull()
  })
  it('pairs removed and added lines only when they line up', () => {
    const rows = [{ type: 'same', text: 'a' }, { type: 'remove', text: 'max-width: 34rem' }, { type: 'add', text: 'max-width: 40rem' }, { type: 'remove', text: 'x = 1' }, { type: 'add', text: 'x = 2' }, { type: 'add', text: 'y = 3' }]
    const marked = markChangedWords(rows)
    expect(marked[1].mark).toEqual([11, 13])
    expect(marked[2].mark).toEqual([11, 13])
    expect(marked.slice(3).every(row => row.mark === undefined)).toBe(true)
    expect(rows[1].mark).toBeUndefined()
  })
  it('marks characters without breaking tags or entities', () => {
    expect(markHtml('<span class="k">const</span> a &lt; b', [4, 9])).toBe('<span class="k">cons<mark>t</mark></span><mark> a &lt;</mark> b')
    expect(markHtml('a & b', [0, 1])).toBe('<mark>a</mark> & b')
    expect(markHtml('😀 ok', [0, 2])).toBe('<mark>😀</mark> ok')
    expect(markHtml('same', [2, 2])).toBe('same')
  })
})
