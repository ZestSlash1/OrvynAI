import { checkResults, describeStep, duration, editedFiles, isChecked, lastOfEach, looksText, stepType, tellTurn, turnsOf, workMarks, workText } from './taskStory'

const tool = (name, target = '', more = {}) => ({ kind: 'tool', tool: name, target, ok: true, seconds: 0, ...more })
const say = text => ({ kind: 'say', text })
const ask = (text, at = 0) => ({ kind: 'ask', text, at })
const check = (name, ok = true, more = {}) => ({ kind: 'check', name, target: `npm run ${name}`, ok, early: false, broke: false, ...more })
const STEPS = [
  ask('Add codes'), check('lint', false, { early: true }), { kind: 'think', text: 'Hm.', seconds: 3 }, say('Looking first.'),
  tool('read', 'a.js'), { kind: 'think', text: 'And then.' }, tool('read', 'a.js'), tool('read', 'b.js'), tool('grep', 'total('), tool('todowrite', '0 of 2 done'),
  tool('write', 'c.js', { additions: 9, deletions: 0, new: true, patch: '@@ 1' }), tool('edit', 'a.js', { additions: 2, deletions: 1, patch: '@@ 2' }), tool('edit', 'a.js', { ok: false, output: 'not found' }), tool('edit', 'a.js', { additions: 1, deletions: 1, patch: '@@ 3' }),
  tool('bash', 'npm test', { ok: false, output: '1 failing' }), say('Fixing.'), tool('bash', 'npm test'), say('Done.'), check('lint', false), check('test'),
]
const types = (view, steps = STEPS) => tellTurn(turnsOf(steps)[0], view).map(block => `${block.type} ${block.steps.length}`)

it('splits a conversation into turns, and remembers where each step stands', () => {
  const turns = turnsOf([say('Before'), ask('One'), say('A'), ask('Two'), tool('read', 'x')])
  expect(turns.map(turn => [turn.index, turn.ask?.text, turn.steps.map(step => step.index)])).toEqual([[0, undefined, [0]], [1, 'One', [2]], [3, 'Two', [4]]])
})

it('tells the work between two messages in a few words', () => {
  expect(types('normal')).toEqual(['check 1', 'say 1', 'look 4', 'edit 4', 'run 1', 'say 1', 'run 1', 'say 1', 'check 2'])
  expect(looksText(STEPS.filter(step => stepType(step) === 'look'))).toBe('Read 2 files, searched once')
  expect(looksText([tool('glob'), tool('grep'), tool('webfetch'), tool('skill')])).toBe('Searched twice, opened 1 page, used 1 tool')
})

it('tells everything in verbose, and only the outcome in focus', () => {
  expect(types('verbose')).toHaveLength(STEPS.length - 1)
  const [work, said, checks] = tellTurn(turnsOf(STEPS)[0], 'focus')
  expect(workText(work.steps)).toBe('Read 2 files, searched once, changed 2 files, ran 2 commands')
  expect([said.steps[0].text, checks.steps.map(step => step.name)]).toEqual(['Done.', ['lint', 'test']])
  expect(types('focus', [ask('Why?'), say('Because.')])).toEqual(['say 1'])
})

it('counts what was changed in each file, without edits that did not work', () => {
  expect(editedFiles(turnsOf(STEPS)[0].steps)).toEqual([
    { path: 'c.js', additions: 9, deletions: 0, counted: true, isNew: true, patches: ['@@ 1'], index: 10 },
    { path: 'a.js', additions: 3, deletions: 2, counted: true, isNew: false, patches: ['@@ 2', '@@ 3'], index: 13 },
  ])
  expect(editedFiles([tool('edit', 'old.js')])[0].counted).toBe(false) // from before the lines were kept
  expect(types('normal', [ask('x'), tool('edit', 'a.js', { ok: false }), say('y')])).toEqual(['say 1'])
  expect(types('normal', [ask('x'), check('test', true, { early: true }), say('y')])).toEqual(['say 1'])
})

it('says what a step did', () => {
  expect(describeStep(tool('bash', 'npm test\nnpm run lint'))).toEqual({ verb: 'Ran', what: 'npm test', code: true })
  expect(describeStep(tool('read', '/work')).verb).toBe('Looked around in the project')
  expect(describeStep(tool('todowrite', '1 of 2 done'))).toEqual({ verb: 'Updated its list,', what: '1 of 2 done', code: false })
  expect(describeStep({ kind: 'think', seconds: 75 }).what).toBe('for 1 min')
  expect(describeStep(tool('brand_new', 'x')).verb).toBe('Brand_new')
})

it('keeps apart what failed before and what the task broke', () => {
  const results = checkResults([check('lint', false), check('test', false, { broke: true }), check('build')])
  expect(results.map(result => [result.before, result.now])).toEqual([['failed', 'failed'], ['', 'failed'], ['', 'passed']])
  expect(lastOfEach([check('test', false), check('lint'), check('test')]).map(step => step.ok)).toEqual([true, true])
})

it('knows when the last work was not checked', () => {
  expect(isChecked(STEPS)).toBe(true)
  expect(isChecked([...STEPS, ask('More'), tool('read', 'a.js'), say('Because.')])).toBe(true) // nothing was changed since
  expect(isChecked([...STEPS, ask('More'), tool('bash', 'sed -i s/a/b/ a.js')])).toBe(false)
  expect(isChecked([ask('x'), check('test', true, { early: true }), tool('edit', 'a.js')])).toBe(false)
  expect(isChecked([ask('x')])).toBe(true)
})

it('draws the work as marks: larger edits are taller, and what broke is told apart', () => {
  const marks = workMarks(STEPS)
  expect(marks).toHaveLength(16)
  const edits = marks.filter(mark => mark.type === 'edit')
  expect(edits[0].height).toBeGreaterThan(edits[1].height)
  expect(marks.filter(mark => mark.bad).map(mark => mark.index)).toEqual([12, 14]) // not the linter, which failed before
  expect(workMarks([ask('a'), tool('read'), ask('b'), tool('read')]).map(mark => mark.starts)).toEqual([false, true])
})

it.each([[8, '8 s'], [90, '2 min'], [3600, '1 h'], [7500, '2 h 5 min']])('says %i seconds as %s', (seconds, text) => {
  expect(duration(seconds)).toBe(text)
})
