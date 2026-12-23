import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isQuestionAnswer } from '../../lib/pixelQuestions'

const MARKS = 24
const same = (a, b) => a.length === b.length && a.every((item, at) => item.index === b[at].index && item.text === b[at].text)

// The same list while a reply is being written, so nothing is measured again.
function useQuestions(messages) {
  const before = useRef([])
  return useMemo(() => {
    const next = messages.flatMap((message, index) => message.role === 'user' && !isQuestionAnswer(messages, index)
      ? [{ index, text: message.content?.trim() || 'Picture' }] : [])
    if (!same(next, before.current)) before.current = next
    return before.current
  }, [messages])
}

const rowOf = (region, index) => region?.querySelector(`[data-pixel-message-index="${index}"]`)

// The questions you asked, as short marks at the edge of the chat. The one you
// are reading is lit; pointing at the marks shows the questions themselves.
// Alt+Up and Alt+Down move between them.
export default function QuestionRail({ messages, scroller, onShow }) {
  const questions = useQuestions(messages)
  const [current, setCurrent] = useState(null)
  const [open, setOpen] = useState(false)
  const shownAt = useRef(null)

  // The question you went to stays the current one until you scroll yourself:
  // near the end of a chat several questions fit on the screen together.
  const show = useCallback(index => {
    onShow(index)
    setCurrent(index)
    shownAt.current = scroller().scrollTop
  }, [onShow, scroller])

  useEffect(() => {
    const region = scroller()
    if (!region || questions.length < 2) return undefined
    let frame = 0
    const read = () => {
      frame = 0
      if (shownAt.current !== null && Math.abs(region.scrollTop - shownAt.current) < 2) return
      shownAt.current = null
      const line = region.getBoundingClientRect().top + region.clientHeight * .4
      const atEnd = region.scrollHeight - region.clientHeight - region.scrollTop < 4
      const passed = questions.filter(({ index }) => rowOf(region, index)?.getBoundingClientRect().top <= line)
      setCurrent((atEnd ? questions.at(-1) : passed.at(-1) || questions[0]).index)
    }
    const onScroll = () => { frame ||= requestAnimationFrame(read) }
    read()
    region.addEventListener('scroll', onScroll, { passive: true })
    return () => { region.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame) }
  }, [questions, scroller])

  useEffect(() => {
    if (questions.length < 2) return undefined
    const onKey = event => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') || event.target.closest?.('.orvyn-editor')) return
      event.preventDefault()
      const region = scroller()
      const at = questions.findIndex(({ index }) => index === current)
      // Partway through a reply, "up" first returns to its own question.
      const inside = event.key === 'ArrowUp' && rowOf(region, current)?.getBoundingClientRect().top < region.getBoundingClientRect().top - 24
      const step = event.key === 'ArrowDown' ? 1 : inside ? 0 : -1
      show(questions[Math.max(0, Math.min(questions.length - 1, at + step))].index)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [questions, current, scroller, show])

  if (questions.length < 3) return null
  return <nav className="question-rail" aria-label="Your questions" onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false) } }}>
    <button type="button" className="question-rail-marks" aria-expanded={open} aria-label={`Your ${questions.length} questions`} onClick={() => setOpen(value => !value)}>
      {questions.slice(-MARKS).map(({ index }) => <i key={index} data-current={index === current || undefined} />)}
    </button>
    {open && <ol>
      {questions.map(({ index, text }) => <li key={index}><button type="button" aria-current={index === current ? 'true' : undefined} onClick={() => { show(index); setOpen(false) }}><span>{text.slice(0, 140)}</span></button></li>)}
    </ol>}
  </nav>
}
