import { expect, it } from 'vitest'
import { findInText } from './findInText'

it('finds every match, ignoring capitals', () => {
  expect(findInText('Cache the cache, then uncache', 'cache')).toEqual([0, 10, 24])
  expect(findInText('aaaa', 'aa')).toEqual([0, 2])
  expect(findInText('text', '')).toEqual([])
  expect(findInText('text', 'missing')).toEqual([])
})
