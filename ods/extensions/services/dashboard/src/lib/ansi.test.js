import { describe, expect, it } from 'vitest'
import { ansiSegments, plainText } from './ansi'

describe('command output colours', () => {
  it('splits text at colour changes', () => {
    expect(ansiSegments(' \x1b[31mM\x1b[m src/app.js')).toEqual([{ text: ' ' }, { text: 'M', color: 'red' }, { text: ' src/app.js' }])
  })
  it('combines and resets styles', () => {
    expect(ansiSegments('\x1b[1;32mok\x1b[22m 3\x1b[39m done')).toEqual([
      { text: 'ok', bold: true, color: 'green' }, { text: ' 3', bold: false, dim: false, color: 'green' }, { text: ' done', bold: false, dim: false, color: undefined },
    ])
  })
  it('drops exact colours and cursor movement but keeps the text', () => {
    expect(plainText('\x1b[38;5;208mwarm\x1b[0m \x1b[2K\x1b[1Gnext\x1b]0;title\x07!')).toBe('warm next!')
    expect(ansiSegments('\x1b[38;2;10;20;30;1mx')).toEqual([{ text: 'x', bold: true }])
  })
  it('leaves plain text alone', () => {
    expect(ansiSegments('one\r\ntwo')).toEqual([{ text: 'one\r\ntwo' }])
    expect(ansiSegments('')).toEqual([])
  })
})
