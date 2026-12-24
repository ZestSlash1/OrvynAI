import { timeLeft } from './uploadProgress'

it.each([
  [{ doneBytes: 0, totalBytes: 100 }, 60_000, ''],
  [{ doneBytes: 50, totalBytes: 100 }, 2000, ''],
  [{ doneBytes: 100, totalBytes: 100 }, 60_000, ''],
  [{ doneBytes: 50, totalBytes: 100 }, 60_000, 'about 1 min left'],
  [{ doneBytes: 10, totalBytes: 100 }, 60_000, 'about 9 min left'],
  [{ doneBytes: 1, totalBytes: 86 }, 60_000, 'about 1 hour left'],
  [{ doneBytes: 164, totalBytes: 14_000 }, 120_000, 'about 3 hours left'],
])('says how long an upload takes', (progress, passed, text) => {
  expect(timeLeft({ ...progress, startedAt: 1000 }, 1000 + passed)).toBe(text)
})
