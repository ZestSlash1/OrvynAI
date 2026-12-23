import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'

const NEAR_END = 64
const TOP_GAP = 14
const GLIDE = {duration:560, easing:'cubic-bezier(.22, 1, .36, 1)'}

const countAsked = messages => messages.reduce((count, message) => count + (message.role === 'user' ? 1 : 0), 0)
const lastAsked = messages => messages.findLastIndex(message => message.role === 'user')

// Where a message starts, seen from the end of the conversation. Uses layout
// positions, not painted ones: rows and the page may be in the middle of moving.
function heightBelow(container, flow, index) {
  const row = flow.querySelector(`[data-pixel-message-index="${index}"]`)
  if (!row) return null
  const top = row.offsetTop - (row.offsetParent === flow ? 0 : flow.offsetTop)
  // A very long question would fill the screen: show its last lines instead.
  const skipped = row.offsetHeight > container.clientHeight * .4 ? row.offsetHeight - container.clientHeight * .25 : 0
  return flow.offsetHeight - top - skipped
}

function glide(flow, distance, limit) {
  if (!distance || !flow.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const from = Math.sign(distance) * Math.min(Math.abs(distance), limit)
  flow.animate([{transform:`translateY(${from}px)`}, {transform:'none'}], GLIDE)
}

// Keeps the conversation where the owner wants it while it grows:
//   end       an opened chat, or after "Jump to latest": the newest text stays in view
//   question  after sending: the question sits at the top and the page holds
//             still while the reply fills the space below it
//   free      the owner scrolled away: nothing moves
// `endRef` is the last element of the scrolling region. Its height is the empty
// space that lets a question reach the top before the reply is long enough.
export function usePixelAutoScroll(messages, conversationId, endRef, {follow = false} = {}) {
  const mode = useRef('end')
  const held = useRef(null)
  const justSent = useRef(false)
  const placedAt = useRef(null)
  const lastTop = useRef(0)
  const seen = useRef({chat:conversationId, asked:countAsked(messages)})
  const followReplies = useRef(follow)
  followReplies.current = follow
  const [showLatest, setShowLatest] = useState(false)
  // React can replay a message update on older state many times before it
  // settles. Setting even an unchanged value from each replay would never end.
  const shown = useRef(false)
  const offerLatest = useCallback(away => {
    if (shown.current === away) return
    shown.current = away
    setShowLatest(away)
  }, [])

  const place = useCallback((animate = false) => {
    const end = endRef.current
    const container = end?.parentElement
    if (!container) return
    const flow = end.previousElementSibling
    const below = held.current === null || !flow ? null : heightBelow(container, flow, held.current)
    const room = below === null ? 0 : Math.max(0, Math.round(container.clientHeight - TOP_GAP - below))
    if (end.offsetHeight !== room) end.style.height = `${room}px`
    // "Follow along" starts once the reply has filled the screen.
    if (mode.current === 'question' && (below === null || (justSent.current && followReplies.current && room === 0))) mode.current = 'end'
    const before = container.scrollTop
    if (mode.current === 'end') container.scrollTop = container.scrollHeight
    if (mode.current === 'question') {
      const endsAt = end.getBoundingClientRect().top - container.getBoundingClientRect().top + before
      container.scrollTop = endsAt - below - TOP_GAP
    }
    if (mode.current !== 'free') placedAt.current = lastTop.current = container.scrollTop
    if (animate && flow) glide(flow, container.scrollTop - before, container.clientHeight * .7)
    offerLatest(container.scrollHeight - container.clientHeight - container.scrollTop > NEAR_END)
  }, [endRef, offerLatest])
  const onContentResize = useCallback(() => place(), [place])

  function jumpToLatest() {
    const container = endRef.current?.parentElement
    if (!container) return
    mode.current = 'end'
    held.current = null
    place(true)
    container.focus({preventScroll:true})
  }

  // Puts one message at the top, for example from the list of questions.
  const showMessage = useCallback(index => {
    held.current = index
    justSent.current = false
    mode.current = 'question'
    place(true)
  }, [place])

  function onScroll(event) {
    const container = event.currentTarget
    if (placedAt.current !== null && Math.abs(container.scrollTop - placedAt.current) < 2) return
    placedAt.current = null
    const distance = container.scrollHeight - container.clientHeight - container.scrollTop
    // Any upward scroll lets go at once, so the page never pulls against the owner.
    const away = distance > NEAR_END || (container.scrollTop < lastTop.current - 1 && distance > 2)
    lastTop.current = container.scrollTop
    mode.current = away ? 'free' : endRef.current?.offsetHeight > 0 ? 'question' : 'end'
    offerLatest(distance > NEAR_END)
  }

  useLayoutEffect(() => {
    const asked = countAsked(messages)
    const before = seen.current
    seen.current = {chat:conversationId, asked}
    const switched = before.chat !== conversationId
    const sent = !switched && asked > before.asked
    if (switched || asked < before.asked) { mode.current = 'end'; held.current = null }
    if (sent) { mode.current = 'question'; held.current = lastAsked(messages); justSent.current = true }
    place(sent)
  }, [messages, conversationId, place])

  // Everything else that changes heights: the window, a dragged divider, the
  // message box turning into the pill, an opened detail, a loaded picture.
  const started = messages.length > 0
  useEffect(() => {
    const end = endRef.current
    if (!end || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(() => place())
    observer.observe(end.parentElement)
    if (end.previousElementSibling) observer.observe(end.previousElementSibling)
    return () => observer.disconnect()
  }, [endRef, place, started])

  return {onScroll, jumpToLatest, showMessage, showLatest, onContentResize}
}
