import { describe, expect, it } from 'vitest'
import { appendPath, fallbackServiceUrl, isLoopbackBrowser, resolveAppLink, serviceUrl } from './serviceUrls'

describe('service URL helpers', () => {
  it('uses configured public URLs as exact operator-facing links by default', () => {
    expect(serviceUrl({
      public_url: 'https://chat.example.test/proxied-chat',
      ui_path: '/ignored',
      external_port: 3000,
    })).toBe('https://chat.example.test/proxied-chat')
  })

  it('appends explicit launch paths to configured public URLs', () => {
    expect(serviceUrl({
      public_url: 'https://hermes.example.test/base/',
      external_port: 9120,
    }, '/invites')).toBe('https://hermes.example.test/base/invites')
  })

  it('falls back to host-port links with ui paths when no public URL is configured', () => {
    expect(serviceUrl({ external_port: 3005, ui_path: '/dashboard' })).toBe('http://localhost:3005/dashboard')
    expect(serviceUrl({ external_port: 9120, ui_path: '/auth/ods' })).toBe('http://localhost:9120/auth/ods')
  })

  it.each([
    ['localhost', true],
    ['127.0.0.1', true],
    ['127.10.0.3', true],
    ['[::1]', true],
    ['ods.localhost', true],
    ['tower2', false],
    ['dashboard.tower2.local', false],
    ['192.168.1.20', false],
    ['localhost.example.test', false],
  ])('treats %s as on the ODS machine: %s', (host, expected) => {
    expect(isLoopbackBrowser(host)).toBe(expected)
  })

  it('keeps appendPath and fallback helpers stable for root paths', () => {
    expect(appendPath('https://svc.example.test/', '/')).toBe('https://svc.example.test/')
    expect(fallbackServiceUrl(8080, '/')).toBe('http://localhost:8080')
  })

  describe('resolveAppLink', () => {
    it('returns public_url when set even on https public hosts', () => {
      expect(resolveAppLink(
        { public_url: 'https://chat.slatebase.dev', url: 'http://aether.slatebase.dev:3000' },
        { protocol: 'https:', hostname: 'aether.slatebase.dev' },
      )).toBe('https://chat.slatebase.dev')
    })

    it('returns null on https public host when public_url is empty', () => {
      expect(resolveAppLink(
        { public_url: '', url: 'http://aether.slatebase.dev:3000' },
        { protocol: 'https:', hostname: 'aether.slatebase.dev' },
      )).toBeNull()
    })

    it('returns host:port url on localhost and loopback', () => {
      expect(resolveAppLink(
        { url: 'http://localhost:3000' },
        { protocol: 'https:', hostname: 'localhost' },
      )).toBe('http://localhost:3000')
      expect(resolveAppLink(
        { url: 'http://127.0.0.1:9120' },
        { protocol: 'https:', hostname: '127.0.0.1' },
      )).toBe('http://127.0.0.1:9120')
    })

    it('returns host:port url on LAN private IPv4 and Tailscale addresses', () => {
      expect(resolveAppLink(
        { url: 'http://192.168.1.50:3000' },
        { protocol: 'https:', hostname: '192.168.1.50' },
      )).toBe('http://192.168.1.50:3000')
      expect(resolveAppLink(
        { url: 'http://10.0.0.5:8888' },
        { protocol: 'https:', hostname: '10.0.0.5' },
      )).toBe('http://10.0.0.5:8888')
      expect(resolveAppLink(
        { url: 'http://172.16.4.2:3000' },
        { protocol: 'https:', hostname: '172.16.4.2' },
      )).toBe('http://172.16.4.2:3000')
      expect(resolveAppLink(
        { url: 'http://100.64.1.2:3000' },
        { protocol: 'https:', hostname: '100.64.1.2' },
      )).toBe('http://100.64.1.2:3000')
      expect(resolveAppLink(
        { url: 'http://box.tailnet.ts.net:3000' },
        { protocol: 'https:', hostname: 'box.tailnet.ts.net' },
      )).toBe('http://box.tailnet.ts.net:3000')
    })

    it('returns host:port url when page is http:', () => {
      expect(resolveAppLink(
        { url: 'http://aether.slatebase.dev:3000' },
        { protocol: 'http:', hostname: 'aether.slatebase.dev' },
      )).toBe('http://aether.slatebase.dev:3000')
    })
  })
})
