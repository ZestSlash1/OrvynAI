import { cleanCodingSpace, nextView } from './codingSpace'

it('keeps what it knows, and uses the usual for everything else', () => {
  expect(cleanCodingSpace({ view: 'focus', bench: false, list: false, width: 700, more: 1 })).toEqual({ view: 'focus', bench: false, list: false, width: 700 })
  expect(cleanCodingSpace({ view: 'loud', width: 'wide' })).toEqual({ view: 'normal', bench: true, list: true, width: null })
  expect(cleanCodingSpace(null).view).toBe('normal')
})
it('goes through the views in a circle', () => {
  expect(['focus', 'normal', 'verbose'].map(nextView)).toEqual(['normal', 'verbose', 'focus'])
})
