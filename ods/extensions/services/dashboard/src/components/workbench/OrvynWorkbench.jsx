import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Code2, MessageSquare, PanelRight } from 'lucide-react'
import WorkbenchEditor from './WorkbenchEditor'
import { useWorkbench } from './WorkbenchContext'
import './workbench.css'

const SIZES_KEY = 'orvyn.workbench-sizes.v1'
const CHAT = { min: 360, max: 920, initial: 460 }

function readSizes() {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(SIZES_KEY) || '{}')
    return { chat: Number.isFinite(value.chat) ? value.chat : CHAT.initial }
  } catch { return { chat: CHAT.initial } }
}

function clamp(value, { min, max }) { return Math.max(min, Math.min(max, value)) }

// A vertical drag handle; direction 1 grows the pane to its left, -1 the pane to its right.
function PaneResizer({ label, value, limits, direction, onChange, onDragging }) {
  const drag = useRef(null)
  const end = event => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    onDragging(false)
  }
  return <div className="orvyn-resizer" role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
    aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={Math.round(value)}
    onPointerDown={event => {
      if (event.button !== 0) return
      drag.current = { pointerId: event.pointerId, x: event.clientX, start: value }
      event.currentTarget.setPointerCapture(event.pointerId)
      onDragging(true)
      event.preventDefault()
    }}
    onPointerMove={event => {
      if (drag.current?.pointerId !== event.pointerId) return
      onChange(clamp(drag.current.start + direction * (event.clientX - drag.current.x), limits))
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => onChange(limits.initial)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      onChange(clamp(value + direction * (event.key === 'ArrowRight' ? 24 : -24), limits))
    }} />
}

const MOBILE_PANES = [
  { id: 'code', label: 'Code', icon: Code2 },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
]

export default function OrvynWorkbench({ chat }) {
  const { workspace, editor, mode, setMode, mobile, mobilePane, setMobilePane } = useWorkbench()
  const [sizes, setSizes] = useState(readSizes)
  const [resizing, setResizing] = useState(false)

  useEffect(() => {
    try { globalThis.localStorage?.setItem(SIZES_KEY, JSON.stringify(sizes)) } catch { /* Session-only sizes. */ }
  }, [sizes])

  // The editor only takes room once there is something to edit; until then the chat has the whole stage.
  // Code mode is the exception: it is the explicit "just the editor" view.
  const hasFiles = editor.tabs.length > 0
  const showEditor = mobile ? mobilePane === 'code' : mode === 'code' || (mode === 'split' && hasFiles)
  const showChat = mobile ? mobilePane === 'chat' : mode !== 'code'
  const hidden = visible => visible ? undefined : ''

  return <div className="orvyn-workbench" data-mode={mode} data-editor={showEditor ? 'open' : 'closed'} data-mobile={mobile ? mobilePane : undefined} data-resizing={resizing || undefined}
    style={{ '--orvyn-chat-w': `${sizes.chat}px` }}>
    {mobile && <div className="orvyn-mobile-panes" role="tablist" aria-label="Workbench panes">
      {MOBILE_PANES.map(item => <button key={item.id} type="button" role="tab" aria-selected={mobilePane === item.id} onClick={() => setMobilePane(item.id)}>
        {mobilePane === item.id && <motion.span layoutId="mobile-pane-pill" className="orvyn-mode-pill" transition={{ type: 'spring', stiffness: 420, damping: 32 }} aria-hidden="true" />}
        <item.icon size={14} /><span>{item.label}</span>
      </button>)}
    </div>}
    <section className="orvyn-pane orvyn-pane-editor" data-open={showEditor || undefined} aria-label="Code editor" aria-hidden={showEditor ? undefined : 'true'} inert={hidden(showEditor)}>
      {!mobile && mode === 'code' && <button type="button" className="orvyn-show-chat" onClick={() => setMode('split')} title="Show the chat next to the code (Alt+2)">
        <PanelRight size={14} /><span>Show chat</span>
      </button>}
      <div className="orvyn-pane-inner"><WorkbenchEditor project={workspace.project} editor={editor} mode={mode} /></div>
    </section>
    <section className="orvyn-pane orvyn-pane-chat" data-open={showChat || undefined} aria-label="Orvyn chat" aria-hidden={showChat ? undefined : 'true'} inert={hidden(showChat)}>
      {!mobile && mode === 'split' && showEditor && <PaneResizer label="Resize chat" value={sizes.chat} limits={CHAT} direction={-1} onDragging={setResizing} onChange={chatWidth => setSizes(current => ({ ...current, chat: chatWidth }))} />}
      <div className="orvyn-pane-inner orvyn-chat-inner">{chat}</div>
    </section>
  </div>
}
