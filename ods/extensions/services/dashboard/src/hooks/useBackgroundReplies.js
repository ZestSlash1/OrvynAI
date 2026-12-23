import { useCallback, useEffect, useRef, useState } from 'react'
import { markConversationStatus } from '../lib/pixelConversations'

// Replies this tab left running. Kept for the tab, so a reload still follows them.
const KEY = 'orvyn.background-replies.v1'
const CHECK_MS = 4000
const FINISHED = ['complete', 'interrupted', 'cancelled', 'rejected']

function readLeft() {
  try {
    const saved = JSON.parse(globalThis.sessionStorage.getItem(KEY) || '[]')
    return Array.isArray(saved) ? saved.filter(item => typeof item?.chatId === 'string' && typeof item?.requestId === 'string') : []
  } catch { return [] /* Storage is blocked: replies are followed until a reload. */ }
}

// Orvyn keeps working in a chat you left. This waits for each of those replies,
// saves it into its chat and marks the chat unread. The chat on screen looks
// after itself.
export function useBackgroundReplies(openChatId, settle) {
  const [left, setLeft] = useState(readLeft)
  const openChat = useRef(openChatId)
  openChat.current = openChatId

  useEffect(() => {
    try { globalThis.sessionStorage.setItem(KEY, JSON.stringify(left)) } catch { /* As above. */ }
  }, [left])
  useEffect(() => { setLeft(current => current.some(item => item.chatId === openChatId) ? current.filter(item => item.chatId !== openChatId) : current) }, [openChatId])

  const watch = useCallback((chatId, requestId) => {
    markConversationStatus(chatId, 'running')
    setLeft(current => [...current.filter(item => item.chatId !== chatId), { chatId, requestId }])
  }, [])

  useEffect(() => {
    if (!left.length) return undefined
    const controller = new AbortController()
    let timer = null
    async function check({ chatId, requestId }) {
      const response = await fetch('/api/pixel/chat/result', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, request_id: requestId }), signal: controller.signal,
      })
      if (!response.ok) return
      const result = await response.json()
      if (controller.signal.aborted || openChat.current === chatId) return
      const finished = FINISHED.includes(result.state)
      if (!finished && result.state !== 'unknown') return
      if (finished) settle(chatId, requestId, result, { background: true })
      // Without a record the chat itself says what happened when you open it.
      markConversationStatus(chatId, 'unread')
      setLeft(current => current.filter(item => item.chatId !== chatId))
    }
    async function checkAll() {
      const checks = await Promise.allSettled(left.map(check))
      if (controller.signal.aborted) return
      // The server may be restarting: the next check asks again.
      checks.filter(item => item.status === 'rejected').forEach(item => console.warn('Could not check a reply in another chat', item.reason))
      timer = setTimeout(checkAll, CHECK_MS)
    }
    timer = setTimeout(checkAll, CHECK_MS)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [left, settle])

  return watch
}
