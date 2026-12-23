import { describe, expect, it } from 'vitest'
import { describeSelection, followPlace, startOfFile } from './editorPlace'

const lines = (...names) => `${names.join('\n')}\n`
const FILE = lines('one', 'two', 'three', 'four', 'five')
// A cursor in front of the last two letters of a word.
const on = (text, word) => ({ ...startOfFile(), start: text.indexOf(word) + word.length - 2, end: text.indexOf(word) + word.length - 2 })
const lineOf = (text, place) => describeSelection(text, place)

describe('your place in a file that changes', () => {
  it('stays on your line and letter when lines come in above, below or both', () => {
    for (const after of [lines('new', 'new 2', 'one', 'two', 'three', 'four', 'five'), lines('one', 'two', 'three', 'four', 'five', 'six'), lines('zero', 'one', 'two', 'three', 'five', 'six')]) {
      expect(followPlace(on(FILE, 'three'), FILE, after)).toMatchObject({ start: after.indexOf('three') + 3, end: after.indexOf('three') + 3 })
    }
  })
  it('stays on the line that replaced yours, never past its end', () => {
    const after = lines('one', 'two', '3', 'four', 'five')
    expect(lineOf(after, followPlace(on(FILE, 'three'), FILE, after))).toMatchObject({ line: 3, column: 2 })
  })
  it('goes to what moved up when your line is gone, also at the end of the file', () => {
    const middle = lines('one', 'two', 'four', 'five')
    expect(lineOf(middle, followPlace(on(FILE, 'three'), FILE, middle))).toMatchObject({ line: 3, column: 4 })
    expect(lineOf('one\ntwo', followPlace(on(FILE, 'five'), FILE, 'one\ntwo')).line).toBe(2)
    expect(followPlace(on(FILE, 'five'), FILE, '')).toMatchObject({ start: 0, end: 0 })
  })
  it('keeps a selection around the same words', () => {
    const after = lines('new', 'one', 'two', 'three', 'four', 'five')
    const place = { ...startOfFile(), start: FILE.indexOf('two'), end: FILE.indexOf('four') + 4 }
    expect(lineOf(after, followPlace(place, FILE, after)).selection).toBe('two\nthree\nfour')
  })
  it('stays on your line in a file too long to compare', () => {
    const long = 'x\n'.repeat(5000)
    expect(lineOf(`y\n${long}`, followPlace({ ...startOfFile(), start: 20, end: 20 }, long, `y\n${long}`)).line).toBe(12)
  })
})

it('describes a selection the way people count lines', () => {
  expect(describeSelection(FILE, { start: 4, end: 4 })).toEqual({ line: 2, endLine: 2, column: 1, selection: '' })
  expect(describeSelection(FILE, { start: 4, end: 14 })).toEqual({ line: 2, endLine: 3, column: 1, selection: 'two\nthree\n' })
})
