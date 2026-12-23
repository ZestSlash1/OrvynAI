// Finds files the way people type them: "fore" or "ftest" for
// src/tides/forecast.test.js. Matches in the file name beat matches in folders.

const span = (from, length) => Array.from({ length }, (_, at) => from + at)

// The letters of `query` in order, as close to the end as possible.
function lettersInOrder(text, query) {
  const marks = []
  let at = text.length - 1
  for (let letter = query.length - 1; letter >= 0; letter -= 1) {
    while (at >= 0 && text[at] !== query[letter]) at -= 1
    if (at < 0) return null
    marks.unshift(at)
    at -= 1
  }
  return marks
}

export function matchFile(path, query) {
  const text = path.toLowerCase()
  const name = text.slice(text.lastIndexOf('/') + 1)
  const start = text.length - name.length
  const inName = name.indexOf(query)
  if (inName !== -1) return { score: (inName === 0 ? 1000 : 800 - inName) - name.length, marks: span(start + inName, query.length) }
  const inPath = text.lastIndexOf(query)
  if (inPath !== -1) return { score: 600 - text.length, marks: span(inPath, query.length) }
  const letters = lettersInOrder(name, query)
  if (letters) return { score: 400 - (letters.at(-1) - letters[0]) - name.length, marks: letters.map(at => at + start) }
  const anywhere = lettersInOrder(text, query)
  return anywhere && { score: 200 - (anywhere.at(-1) - anywhere[0]) - text.length, marks: anywhere }
}

export function findFiles(files, text, { first = [], limit = 40 } = {}) {
  const query = text.toLowerCase().replace(/\s+/g, '')
  const known = new Set(files)
  const recent = first.filter(path => known.has(path))
  if (!query) return [...new Set([...recent, ...files])].slice(0, limit).map(path => ({ path, marks: [] }))
  const opened = new Set(recent)
  return files.flatMap(path => {
    const match = matchFile(path, query)
    return match ? [{ path, marks: match.marks, score: match.score + (opened.has(path) ? 60 : 0) }] : []
  }).sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, limit)
}
