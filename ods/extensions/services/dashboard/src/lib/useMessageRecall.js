import { useRef } from 'react'
import { isQuestionAnswer } from './pixelQuestions'

// Up arrow in an empty message box brings back what you sent before, newest
// first; down goes forward again. A draft you are writing is never replaced.
export function useMessageRecall(messages, value, onChange) {
  const back = useRef(null)
  return function recall(event) {
    const up = event.key === 'ArrowUp'
    if ((!up && event.key !== 'ArrowDown') || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent?.isComposing) return false
    const sent = messages.filter((message, index) => message.role === 'user' && !isQuestionAnswer(messages, index) && message.content?.trim())
      .map(message => message.content).filter((text, index, all) => text !== all[index - 1]).reverse()
    const showing = back.current !== null && value === sent[back.current]
    if (value && !showing) return false
    // In a recalled message of several lines, the arrows move between its lines first.
    const field = event.currentTarget
    if (showing && (up ? value.slice(0, field.selectionStart) : value.slice(field.selectionEnd)).includes('\n')) return false
    const next = showing ? back.current + (up ? 1 : -1) : up ? 0 : -1
    if (!showing && !up) return false
    if (!sent.length) return false
    event.preventDefault()
    if (next >= sent.length) return true
    back.current = next < 0 ? null : next
    onChange(next < 0 ? '' : sent[next])
    return true
  }
}
