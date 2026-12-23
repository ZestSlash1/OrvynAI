import { describe, expect, it } from 'vitest'
import { findFiles } from './fuzzyFiles'

const files = ['README.md', 'package.json', 'src/server.js', 'src/tides/cache.js', 'src/tides/forecast.js', 'src/tides/forecast.test.js', 'src/web/app.js', 'docs/forecasting/notes.md']
const paths = (query, options) => findFiles(files, query, options).map(item => item.path)

describe('finding a file by a few letters', () => {
  it('puts the file name first, then folders', () => {
    expect(paths('fore')).toEqual(['src/tides/forecast.js', 'src/tides/forecast.test.js', 'docs/forecasting/notes.md'])
  })
  it('accepts letters in order', () => {
    expect(paths('ftest')).toEqual(['src/tides/forecast.test.js'])
    expect(paths('websrv')).toEqual([])
    expect(paths('tidcach')).toEqual(['src/tides/cache.js'])
  })
  it('says which letters matched', () => {
    expect(findFiles(files, 'app')[0]).toMatchObject({ path: 'src/web/app.js', marks: [8, 9, 10] })
  })
  it('starts with files opened before', () => {
    expect(paths('', { first: ['src/web/app.js', 'gone.js'], limit: 2 })).toEqual(['src/web/app.js', 'README.md'])
    expect(paths('s', { first: ['src/tides/cache.js'] })[0]).toBe('src/server.js')
  })
  it('stays quick in a large project', () => {
    const many = Array.from({ length: 14000 }, (_, i) => `packages/part-${i % 90}/src/components/Widget${i}.jsx`)
    const began = performance.now()
    expect(findFiles(many, 'wid13999')[0].path).toContain('Widget13999.jsx')
    expect(performance.now() - began).toBeLessThan(400)
  })
})
