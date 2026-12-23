// Which part of a changed line actually changed.

const MOSTLY_CHANGED = 0.7

export function changedRange(before, after) {
  let start = 0
  const shortest = Math.min(before.length, after.length)
  while (start < shortest && before[start] === after[start]) start += 1
  let end = 0
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1
  const ranges = { before: [start, before.length - end], after: [start, after.length - end] }
  const changed = Math.max(ranges.before[1], ranges.after[1]) - start
  const longest = Math.max(before.trim().length, after.trim().length)
  // A rewritten line has no useful "changed part"; its colour already says so.
  return longest && changed / longest <= MOSTLY_CHANGED ? ranges : null
}

// Pairs each run of removed lines with the added lines right after it.
export function markChangedWords(rows) {
  const marked = rows.map(row => ({ ...row }))
  for (let i = 0; i < marked.length; i += 1) {
    if (marked[i].type !== 'remove') continue
    let removed = i
    while (removed < marked.length && marked[removed].type === 'remove') removed += 1
    let added = removed
    while (added < marked.length && marked[added].type === 'add') added += 1
    if (added - removed === removed - i) {
      for (let k = 0; k < removed - i; k += 1) {
        const ranges = changedRange(marked[i + k].text, marked[removed + k].text)
        if (ranges) { marked[i + k].mark = ranges.before; marked[removed + k].mark = ranges.after }
      }
    }
    i = added - 1
  }
  return marked
}

// Wraps characters [start, end) of highlighted HTML in <mark>, without breaking
// its tags or entities. Offsets count the source text, not the HTML.
export function markHtml(html, [start, end]) {
  if (end <= start) return html
  let at = 0
  return html.replace(/<[^>]*>|&(?:[a-z]+|#\d+|#x[\da-f]+);|[^<&]/giu, piece => {
    if (piece[0] === '<') return piece
    const inside = at >= start && at < end
    at += piece[0] === '&' && piece.length > 1 ? 1 : piece.length
    return inside ? `<mark>${piece}</mark>` : piece
  }).replaceAll('</mark><mark>', '')
}
