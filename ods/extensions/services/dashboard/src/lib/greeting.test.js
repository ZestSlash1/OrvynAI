import { greeting, news } from './greeting'

it.each([[3, 'Up late, Sam?'], [5, 'Good morning, Sam'], [12, 'Good afternoon, Sam'], [17, 'Good evening, Sam'], [23, 'Up late, Sam?']])('greets you at %i o’clock', (hour, words) => {
  expect(greeting('Sam Smith', hour)).toBe(words)
})
it('greets without a name too', () => expect(greeting('  ', 9)).toBe('Good morning'))

it('says what goes on in your projects, what is being worked on first', () => {
  const task = (id, state, more) => ({ id, projectName: id, state, files: 0, note: '', ...more })
  const { items, more } = news([
    task('shop', 'review', { files: 1 }), task('gym', 'working', { note: 'Step 2 of 4: The page' }), task('old', 'added', { files: 9 }), task('why', 'answered'),
    task('book', 'planned'), task('site', 'review', { files: 20 }), task('app', 'working', { note: 'Step 1 of 1: Do the whole task' }),
  ])
  expect(items.map(item => `${item.project} ${item.text}`)).toEqual(['gym is on step 2 of 4', 'app is being worked on', 'shop has 1 changed file for you'])
  expect(more).toBe(2)
})
