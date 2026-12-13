import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHAT_KEY,
  SELECT_EVENT,
  _resetConversationSyncForTest,
  readConversations,
  saveConversation,
  syncConversationsFromServer,
} from './pixelConversations'

const makeChat = (chatId, text, updatedAt) => ({
  schema: 1,
  chatId,
  messages: [{ role: 'user', content: text }],
  draft: '',
  updatedAt,
})

describe('cross-browser conversation sync on sign-in', () => {
  beforeEach(() => {
    localStorage.clear()
    _resetConversationSyncForTest()
    window.__odsAuthReady = false
  })

  afterEach(() => {
    vi.restoreAllMocks()
    _resetConversationSyncForTest()
    window.__odsAuthReady = false
  })

  it('retrieves previous browser sessions when ods:auth-ready fires after an unauthenticated 401', async () => {
    const remoteChat = makeChat('prev-browser-chat', 'Hello from desktop', 2000)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ detail: 'Unauthorized' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          conversations: [remoteChat],
          current: remoteChat,
          deleted: [],
          updatedAt: 2000,
        }),
      })
    vi.stubGlobal('fetch', fetchMock)

    // Pre-login attempt fails with 401 and leaves localStorage empty
    const first = await syncConversationsFromServer()
    expect(first).toBe(false)
    expect(readConversations()).toEqual([])

    const selected = vi.fn()
    window.addEventListener(SELECT_EVENT, selected)
    try {
      // Simulate DashboardSignInGate transitioning to ready after sign-in
      window.__odsAuthReady = true
      window.dispatchEvent(new Event('ods:auth-ready'))

      await vi.waitFor(() => {
        expect(readConversations().map(c => c.chatId)).toEqual(['prev-browser-chat'])
      })
      expect(JSON.parse(localStorage.getItem(CHAT_KEY)).chatId).toBe('prev-browser-chat')
      expect(selected).toHaveBeenCalledTimes(1)
      expect(selected.mock.calls[0][0].detail).toBe('prev-browser-chat')
    } finally {
      window.removeEventListener(SELECT_EVENT, selected)
    }
  })

  it('pulls and merges server sessions before pushing local edits from an unhydrated browser', async () => {
    vi.useFakeTimers()
    try {
      const remoteChat = makeChat('desktop-chat', 'From desktop', 1000)
      const localChat = makeChat('mobile-chat', 'From mobile', 2000)
      const calls = []
      const fetchMock = vi.fn(async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null })
        if ((opts.method || 'GET') === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              conversations: [remoteChat],
              current: remoteChat,
              deleted: [],
              updatedAt: 1000,
            }),
          }
        }
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      })
      vi.stubGlobal('fetch', fetchMock)

      // Local edit happens before hydration completes
      saveConversation(localChat)
      await vi.advanceTimersByTimeAsync(700)

      // Must GET first, then POST the merged list containing BOTH chats
      expect(calls[0].method).toBe('GET')
      const postCall = calls.find(c => c.method === 'POST')
      expect(postCall).toBeTruthy()
      expect(postCall.body.conversations.map(c => c.chatId).sort()).toEqual(['desktop-chat', 'mobile-chat'])
    } finally {
      vi.useRealTimers()
    }
  })
})

