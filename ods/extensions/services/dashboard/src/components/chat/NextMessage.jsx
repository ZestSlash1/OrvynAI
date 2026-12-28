import { Clock3, CornerDownLeft, Pencil, SendHorizontal, X } from 'lucide-react'
import CaretLight from '../motion/CaretLight'

// What you write while Orvyn works. It waits here and goes out by itself when
// the reply is done. `children` is the page's own message field.
export default function NextMessage({ children, text, queued, sendKey, blocked, canInterrupt, onQueue, onEdit, onRemove, onSendNow }) {
  if (queued) return <div className="next-message is-queued" role="group" aria-label="Next message">
    <Clock3 size={14} aria-hidden="true" />
    <p title={text}><span>Next: </span>{text}</p>
    {canInterrupt && <button type="button" title="Stop the current work and send this now" onClick={onSendNow}><SendHorizontal size={13} aria-hidden="true" /><span>Send now</span></button>}
    <button type="button" aria-label="Edit next message" title="Edit" onClick={onEdit}><Pencil size={13} aria-hidden="true" /></button>
    <button type="button" aria-label="Do not send next message" title="Remove" onClick={onRemove}><X size={14} aria-hidden="true" /></button>
  </div>
  return <div className="next-message" data-has-text={text.trim() ? '' : undefined}>
    <CaretLight />
    {children}
    {text.trim() && <button type="button" className="next-message-queue" disabled={blocked} title={`Send when the reply is done (${sendKey === 'mod-enter' ? 'Ctrl+Enter' : 'Enter'})`} onClick={onQueue}><CornerDownLeft size={13} aria-hidden="true" /><span>Send when done</span></button>}
  </div>
}
