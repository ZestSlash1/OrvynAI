import { useEffect, useState } from 'react'
import { prefersReducedMotion } from '../../lib/orvynMotion'

const LONGEST = 14 // a name that happens to hold a digit is no counter
const ROLL_MS = 900
const isNumber = text => /\d/.test(text) && text.length <= LONGEST
const amount = text => {
  const [, digits, unit = ''] = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([KMBT])?/i) || []
  return Number(digits) * 1000 ** ('KMBT'.indexOf(unit.toUpperCase()) + 1 || 0)
}

const DIGIT = /^\d$/

/** The characters of `to`, each with the digit it takes the place of. Both are lined up at the right, as in a sum. */
export function reels(from, to) {
  const shift = to.length - from.length
  return [...to].map((next, at) => {
    const before = from[at - shift] || ''
    // Only a digit leaves as another arrives: a wide letter and a digit would lie on top of each other.
    return { next, last: before === next || (DIGIT.test(before) && DIGIT.test(next)) ? before : '' }
  })
}

/**
 * A number whose changed digits roll into place, like a counter. At rest it is plain text.
 * The digits that move are drawn by the style sheet, so the text of the page is always the number itself.
 */
export default function RollingNumber({ value }) {
  const text = String(value ?? '')
  const [seen, setSeen] = useState({ text, number: isNumber(text) ? text : '', from: null, turn: 0 })
  if (seen.text !== text) {
    const rolls = isNumber(text) && text !== seen.number && !prefersReducedMotion()
    setSeen({ text, number: isNumber(text) ? text : seen.number, from: rolls ? seen.number : null, turn: seen.turn + 1 })
  }
  const isRolling = seen.from !== null && seen.text === text
  useEffect(() => {
    if (!isRolling) return undefined
    const timer = setTimeout(() => setSeen(now => now.turn === seen.turn ? { ...now, from: null } : now), ROLL_MS)
    return () => clearTimeout(timer)
  }, [isRolling, seen.turn])
  if (!isRolling) return text
  const down = amount(text) < amount(seen.from || '0')
  return <span key={seen.turn} className="roll" data-down={down || undefined}>
    <span className="roll-text">{text}</span>
    <span className="roll-reels" aria-hidden="true">{reels(seen.from, text).map(({ next, last }, at, all) =>
      <i key={at} data-next={next} data-last={last} data-moves={next !== last || undefined} style={{ '--at': all.length - at }} />)}</span>
  </span>
}
