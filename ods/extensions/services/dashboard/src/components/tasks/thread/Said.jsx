import { memo, useMemo } from 'react'
import { ArrowUpRight, FileCode2 } from 'lucide-react'
import CodeBlock from '../../chat/CodeBlock'
import InlineCode from '../../chat/InlineCode'
import PortalStreamingText from '../../PortalStreamingText'
import { useBenchActions } from '../bench/useBench'
import { readablePlan } from '../../../lib/projectTasks'

const SHORT = 6 // lines. Longer code is shown beside the conversation

const textOf = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : textOf(node?.props?.children ?? '')

// Code in a message: a few lines stay where they are, more of them open beside the conversation.
function MessageCode({ children }) {
  const actions = useBenchActions()
  const { className = '', children: code } = children?.props || {}
  const text = textOf(code).replace(/\n$/, '')
  const lines = text.split('\n').length
  if (!actions || lines <= SHORT) return <CodeBlock>{children}</CodeBlock>
  const language = /language-([\w+#.-]+)/.exec(className)?.[1] || ''
  return <button type="button" className="thread-chip" onClick={() => actions.showCode(text, language)}>
    <FileCode2 size={14} aria-hidden="true" /><span>{lines} lines of code</span><small>{language}</small><ArrowUpRight size={13} aria-hidden="true" />
  </button>
}

const RENDERERS = { code: InlineCode, pre: MessageCode }

/** What Orvyn said. New words arrive as light, like in the chat. */
export default memo(function Said({ text, fresh }) {
  // The steps of a plan are a list to tick off for the model. Here they are read, not ticked.
  const isPlan = useMemo(() => /^\s{0,3}[-*]\s+\[[ xX]?\]\s/m.test(text), [text])
  return <div className={`chat-message is-reply thread-said ${isPlan ? 'is-plan' : ''}`}>
    <PortalStreamingText animate={fresh} components={RENDERERS}>{isPlan ? readablePlan(text) : text}</PortalStreamingText>
  </div>
})
