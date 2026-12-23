import { lineDiff } from './orvynWorkbench'

function trimmed({ from, to, insert }, before) {
  let start = 0
  const room = Math.min(to - from, insert.length)
  while (start < room && before[from + start] === insert[start]) start += 1
  let end = 0
  while (end < room - start && before[to - end - 1] === insert[insert.length - end - 1]) end += 1
  return { from: from + start, to: to - end, insert: insert.slice(start, insert.length - end) }
}

// Pairs of lines that appear exactly once in both texts, in the same order: the
// fixed points between the edits, however long the file is.
function fixedPoints(a, b) {
  const once = lines => {
    const seen = new Map()
    lines.forEach((line, index) => seen.set(line, seen.has(line) ? -1 : index))
    return seen
  }
  const inB = once(b)
  const tails = []
  for (const [line, left] of once(a)) {
    const right = inB.get(line) ?? -1
    if (left < 0 || right < 0) continue
    let low = 0
    let high = tails.length
    while (low < high) { const middle = (low + high) >> 1; if (tails[middle].right < right) low = middle + 1; else high = middle }
    tails[low] = { left, right, before: tails[low - 1] }
  }
  const points = []
  for (let point = tails.at(-1); point; point = point.before) points.unshift(point)
  return points
}

function changesInLongText(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  const startsOf = lines => { let at = 0; return lines.map(line => { const start = at; at += line.length + 1; return start }) }
  const from = [...startsOf(a), before.length]
  const to = [...startsOf(b), after.length]
  const changes = []
  let left = 0
  let right = 0
  for (const point of [...fixedPoints(a, b), { left: a.length, right: b.length }]) {
    const change = trimmed({ from: from[left], to: from[point.left], insert: after.slice(to[right], to[point.right]) }, before)
    if (change.insert || change.to > change.from) changes.push(change)
    left = point.left
    right = point.right
  }
  return changes
}

// The smallest edits that turn one text into the other, line by line, so
// everything that did not change keeps its place and its undo history.
export function changesBetween(before, after) {
  if (before === after) return []
  const rows = lineDiff(before, after)
  if (!rows) return changesInLongText(before, after)
  const changes = []
  let from = 0
  for (let at = 0; at < rows.length;) {
    if (rows[at].type === 'same') { from += rows[at].text.length + 1; at += 1; continue }
    const first = at
    while (at < rows.length && rows[at].type !== 'same') at += 1
    const block = rows.slice(first, at)
    const removed = block.filter(row => row.type === 'remove').reduce((length, row) => length + row.text.length + 1, 0)
    const added = block.filter(row => row.type === 'add').map(row => row.text)
    const last = at === rows.length
    const change = !last ? { from, to: from + removed, insert: added.map(text => `${text}\n`).join('') }
      // The last line has no line break of its own: it takes the one before it.
      : first ? { from: from - 1, to: before.length, insert: added.map(text => `\n${text}`).join('') }
        : { from: 0, to: before.length, insert: added.join('\n') }
    changes.push(trimmed(change, before))
    from += removed
  }
  return changes
}

// Where a position ends up once the text has changed.
export function moveOffset(offset, changes) {
  let shift = 0
  for (const { from, to, insert } of changes) {
    if (offset <= from) break
    if (offset < to) return from + shift
    shift += insert.length - (to - from)
  }
  return offset + shift
}

// Windows files keep their line breaks: the editor works with plain ones and
// the file gets its own back when it is saved.
export function readLineBreaks(text) {
  const windows = text.includes('\r\n') && !/(^|[^\r])\n/.test(text)
  return { text: text.replace(/\r\n/g, '\n'), lineBreak: windows ? '\r\n' : '\n' }
}
export const writeLineBreaks = (text, lineBreak) => lineBreak === '\r\n' ? text.replace(/\n/g, '\r\n') : text

// What one step of indentation is in this file.
export function indentOf(text) {
  const [, step] = /^(\t| {2,8})\S/m.exec(text) || []
  return step || '  '
}
