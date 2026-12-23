import { describe, expect, it } from 'vitest'
import { linkFiles, parseFileReference, resolveFileReference } from './fileReferences'

const files = ['package.json', 'src/server.js', 'src/tides/forecast.js', 'src/tides/index.js', 'src/web/index.js', 'src/pages/[id]/page (old).tsx']

describe('file references', () => {
  it('reads a path with an optional line', () => {
    expect(parseFileReference('src/server.js')).toEqual({ path: 'src/server.js', line: null })
    expect(parseFileReference('./src/server.js:42')).toEqual({ path: 'src/server.js', line: 42 })
    expect(parseFileReference('src/server.js:42:7')).toEqual({ path: 'src/server.js', line: 42 })
    expect(parseFileReference('src/server.js#L42-L50')).toEqual({ path: 'src/server.js', line: 42 })
  })
  it('ignores text that is not a file name', () => {
    for (const text of ['forecast()', 'npm test', '10:30', 'https://example.com/a.js', 'src/', '', null, 'a'.repeat(300) + '.js']) {
      expect(resolveFileReference(text, files), String(text)).toBeNull()
    }
  })
  it('finds the file by full path, by project prefix, and by a unique ending', () => {
    expect(resolveFileReference('src/server.js:3', files)).toEqual({ path: 'src/server.js', line: 3 })
    expect(resolveFileReference('tide-table/src/server.js', files, 'tide-table')).toEqual({ path: 'src/server.js', line: null })
    expect(resolveFileReference('uploads/tide-table/package.json', files, 'tide-table')).toEqual({ path: 'package.json', line: null })
    expect(resolveFileReference('forecast.js:16', files)).toEqual({ path: 'src/tides/forecast.js', line: 16 })
    expect(resolveFileReference('src/pages/[id]/page (old).tsx', files)).toEqual({ path: 'src/pages/[id]/page (old).tsx', line: null })
  })
  it('follows full paths from error messages', () => {
    expect(resolveFileReference('file:///home/me/tide-table/src/server.js:9:13', files)).toEqual({ path: 'src/server.js', line: 9 })
    expect(resolveFileReference('/usr/lib/node/loader.js:1', files)).toBeNull()
  })
  it('links files inside command output', () => {
    expect(linkFiles('at run (/work/src/server.js:9:13)\n M src/web/index.js, v1.2', files)).toEqual([
      'at run (', { text: '/work/src/server.js:9:13', path: 'src/server.js', line: 9 }, ')\n M ', { text: 'src/web/index.js', path: 'src/web/index.js', line: null }, ', v1.2',
    ])
    expect(linkFiles('all good', files)).toEqual(['all good'])
    expect(linkFiles('', files)).toEqual([])
  })
  it('does not guess between files with the same name', () => {
    expect(resolveFileReference('index.js', files)).toBeNull()
    expect(resolveFileReference('web/index.js', files)).toEqual({ path: 'src/web/index.js', line: null })
  })
  it('needs a known file', () => {
    expect(resolveFileReference('src/missing.js', files)).toBeNull()
    expect(resolveFileReference('src/server.js', [])).toBeNull()
  })
})
