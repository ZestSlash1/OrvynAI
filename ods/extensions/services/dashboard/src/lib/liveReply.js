import { parseTaskActivityFrame } from './pixelTaskActivity'

// Follows a reply that is already running on the server, from its first word.
// This only shows it: the saved outcome always comes from the reply's receipt.
// Resolves to true once the reply has ended, false when it could not be followed.
export async function followReply({ chatId, requestId, signal, onUpdate }) {
  const response = await fetch('/api/pixel/chat/attach', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, request_id: requestId }), signal,
  })
  if (!response.ok || !response.body) return false
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const reply = { content: '' }
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return false
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n')
    rest = lines.pop()
    let changed = false
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') return true
      const frame = JSON.parse(payload)
      const task = parseTaskActivityFrame(frame)
      const text = frame?.choices?.[0]?.delta?.content
      if (task) reply.task = task
      if (typeof text === 'string') reply.content += text
      changed ||= Boolean(task || text)
    }
    if (changed) onUpdate({ ...reply })
  }
}
