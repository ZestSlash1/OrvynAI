// Colours in command output. Only the text styles are kept; cursor movement and
// other terminal control has no meaning in a scrolling log.
/* eslint-disable no-control-regex -- Escape bytes are what this file parses. */
const CONTROL = /\x1b\[([0-9;]*)m|\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Z0-9]|\r(?!\n)/g
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']

function apply(style, codes) {
  let next = style
  const values = codes === '' ? [0] : codes.split(';').map(Number)
  for (let i = 0; i < values.length; i += 1) {
    const code = values[i]
    if (code === 0) next = {}
    else if (code === 1) next = { ...next, bold: true }
    else if (code === 2) next = { ...next, dim: true }
    else if (code === 22) next = { ...next, bold: false, dim: false }
    else if (code >= 30 && code <= 37) next = { ...next, color: NAMES[code - 30] }
    else if (code >= 90 && code <= 97) next = { ...next, color: NAMES[code - 90] }
    else if (code === 39) next = { ...next, color: undefined }
    // 38;5;n and 38;2;r;g;b name an exact colour, which may be unreadable here.
    else if (code === 38 || code === 48) i += values[i + 1] === 2 ? 4 : 2
  }
  return next
}

export function ansiSegments(text) {
  const segments = []
  let style = {}
  let from = 0
  const push = to => { if (to > from) segments.push({ text: text.slice(from, to), ...style }) }
  for (const match of text.matchAll(CONTROL)) {
    push(match.index)
    from = match.index + match[0].length
    if (match[1] !== undefined) style = apply(style, match[1])
  }
  push(text.length)
  return segments
}

export const plainText = text => text.replace(CONTROL, '')
