import { isPlanUnfinished, readablePlan } from './projectTasks'

it('puts the title of each step of a plan on its own line', () => {
  expect(readablePlan('**Steps**\n- [ ] Add `x`\n  In a.js.\n- [ ] **Show** it\n- [ ] Send it\n\nEnd')).toBe('**Steps**\n- [ ] **Add `x`**\\\n  In a.js.\n- [ ] **Show** it\n- [ ] **Send it**\n\nEnd')
  expect(readablePlan('Just do it.')).toBe('Just do it.')
})

it('offers to continue a plan only while something of it is left', () => {
  const task = (state, turn, ...steps) => ({ state, turn, plan: 'x', files: 1, planSteps: steps.map(step => ({ state: step })) })
  expect(isPlanUnfinished(task('failed', 'build', 'done', 'working'))).toBe(true)
  expect(isPlanUnfinished(task('review', 'ask', 'done', 'waiting'))).toBe(true)
  expect(isPlanUnfinished(task('stopped', 'build', 'done', 'done'))).toBe(true) // during the last look
  expect(isPlanUnfinished(task('review', 'build', 'done', 'done'))).toBe(false)
  for (const state of ['planned', 'working', 'added']) expect(isPlanUnfinished(task(state, 'build', 'waiting'))).toBe(false)
  expect(isPlanUnfinished({ ...task('failed', 'ask'), plan: '' })).toBe(false)
})
