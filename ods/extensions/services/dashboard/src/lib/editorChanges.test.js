import { expect, it } from 'vitest'
import { changesBetween, indentOf, moveOffset, readLineBreaks, writeLineBreaks } from './editorChanges'

const apply = (text, changes) => [...changes].reverse().reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text)

it('turns any text into any other', () => {
  const texts = ['', '\n', 'one', 'one\n', 'one\ntwo', 'one\ntwo\nthree\n', 'zero\none\ntwo\nthree\n', 'one\nTWO\nthree', 'two\none\n', '\n\none\n\n', 'three\n', 'one\n\ntwo\nfour\nfive']
  for (const before of texts) for (const after of texts) expect(apply(before, changesBetween(before, after))).toBe(after)
})

it('touches only what changed, in as many places as needed', () => {
  expect(changesBetween('a\nb\nc\nd\n', 'a\nB\nc\nd\ne\n')).toEqual([{ from: 2, to: 3, insert: 'B' }, { from: 8, to: 8, insert: 'e\n' }].map(change => expect.objectContaining({ from: change.from })))
  expect(changesBetween('const a = 1\n', 'const a = 12\n')).toEqual([{ from: 11, to: 11, insert: '2' }])
})

it('copes with files too long to compare line by line', () => {
  const before = 'x\n'.repeat(5000)
  const after = `${'x\n'.repeat(2500)}new\n${'x\n'.repeat(2500)}`
  const changes = changesBetween(before, after)
  expect(changes).toHaveLength(1)
  expect(changes[0].insert).toHaveLength(4)
  expect(apply(before, changes)).toBe(after)
})

it('finds each of several edits in a long file', () => {
  const lines = Array.from({ length: 6000 }, (_, i) => i % 7 ? `line ${i}` : '')
  const before = lines.join('\n')
  const next = [...lines]
  next[3005] = 'renamed'
  next.splice(5000, 3)
  const after = ['new', 'new', ...next, 'end'].join('\n')
  const changes = changesBetween(before, after)
  expect(changes).toHaveLength(4)
  expect(apply(before, changes)).toBe(after)
  expect(after.slice(moveOffset(before.indexOf('line 3000'), changes)).startsWith('line 3000')).toBe(true)
  expect(after.slice(moveOffset(before.indexOf('line 5500'), changes)).startsWith('line 5500')).toBe(true)
  for (const other of ['', 'x', `${before}\n`, before.slice(9), lines.slice().reverse().join('\n')]) {
    expect(apply(before, changesBetween(before, other))).toBe(other)
    expect(apply(other, changesBetween(other, before))).toBe(before)
  }
})

it('gives Windows files their own line breaks back', () => {
  expect(readLineBreaks('a\r\nb\r\n')).toEqual({ text: 'a\nb\n', lineBreak: '\r\n' })
  expect(writeLineBreaks('a\nb\n', '\r\n')).toBe('a\r\nb\r\n')
  expect(readLineBreaks('a\nb\n').lineBreak).toBe('\n')
  expect(readLineBreaks('a\r\nb\n').lineBreak).toBe('\n')
  expect(readLineBreaks('no breaks').lineBreak).toBe('\n')
})

it('follows the indentation the file already uses', () => {
  expect(indentOf('def a():\n    return 1\n')).toBe('    ')
  expect(indentOf('all:\n\techo\n')).toBe('\t')
  expect(indentOf('{\n  "a": 1\n}')).toBe('  ')
  expect(indentOf('flat')).toBe('  ')
})
