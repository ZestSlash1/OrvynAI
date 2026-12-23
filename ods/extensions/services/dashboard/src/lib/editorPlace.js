// Where you are in an open file: the selected range. The editor adds the file's
// undo history and scroll position to the same record.
import { changesBetween, moveOffset } from './editorChanges'
import { lineDiff } from './orvynWorkbench'

export const startOfFile = () => ({ start: 0, end: 0 })

// Lines and columns count from 1.
export function lineAt(text, offset) {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

export function lineStartOffset(text, line) {
  let offset = 0
  for (let current = 1; current < line; current += 1) {
    const next = text.indexOf('\n', offset)
    if (next < 0) return text.length
    offset = next + 1
  }
  return offset
}

export function describeSelection(text, { start, end }) {
  const line = lineAt(text, start)
  // A selection of whole lines stops just before the next one.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end
  return { line, endLine: lineAt(text, last), column: start - lineStartOffset(text, line) + 1, selection: text.slice(start, end) }
}

// The line that `line` became: the same one if it is still there, else what
// replaced it, else what moved up into its place.
export function followLine(rows, line) {
  const at = rows.findIndex(row => row.left === line)
  if (at < 0) return line
  if (rows[at].right) return rows[at].right
  let first = at
  let last = at
  while (first > 0 && rows[first - 1].type !== 'same') first -= 1
  while (last < rows.length - 1 && rows[last + 1].type !== 'same') last += 1
  const block = rows.slice(first, last + 1)
  const added = block.filter(row => row.type === 'add')
  const nth = block.filter(row => row.type === 'remove').indexOf(rows[at])
  if (added.length) return added[Math.min(nth, added.length - 1)].right
  return rows[last + 1]?.right ?? rows[first - 1]?.right ?? 1
}

// Your place after someone else changed the text around you.
export function followPlace(place, before, after) {
  const rows = lineDiff(before, after)
  const changes = rows ? [] : changesBetween(before, after)
  const offsetOf = offset => {
    if (!rows) return moveOffset(offset, changes)
    const line = lineAt(before, offset)
    const start = lineStartOffset(after, followLine(rows, line))
    const end = after.indexOf('\n', start)
    return Math.min(start + offset - lineStartOffset(before, line), end < 0 ? after.length : end)
  }
  return { start: offsetOf(place.start), end: offsetOf(place.end) }
}
