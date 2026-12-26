import { markAt } from './WorkLine'

it('finds the mark at a place on the line, with room where something new begins', () => {
  const marks = [{ starts: false }, { starts: false }, { starts: true }, { starts: false }]
  expect([0, 0.1, 0.3, 0.5, 0.75, 0.9, 1].map(share => markAt(marks, share))).toEqual([0, 0, 1, 2, 2, 3, 3])
  expect(markAt([{ starts: false }], 0.5)).toBe(0)
})
