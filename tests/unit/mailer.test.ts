import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// A tiny mail server on this computer: accepts any login and keeps the last message
let received = ''
const server = net.createServer(socket => {
  let inData = false
  socket.write('220 test ESMTP\r\n')
  socket.on('data', chunk => {
    const text = chunk.toString()
    if (inData) {
      received += text
      if (!received.endsWith('\r\n.\r\n')) return
      inData = false
      return socket.write('250 queued\r\n')
    }
    if (/^EHLO/i.test(text)) return socket.write('250-test\r\n250 AUTH PLAIN\r\n')
    if (/^AUTH/i.test(text)) return socket.write('235 ok\r\n')
    if (/^DATA/i.test(text)) {
      inData = true
      received = ''
      return socket.write('354 go\r\n')
    }
    if (/^QUIT/i.test(text)) return socket.end('221 bye\r\n')
    socket.write('250 ok\r\n')
  })
})

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('SMTP_HOST', '127.0.0.1')
  vi.stubEnv('SMTP_PORT', String((server.address() as AddressInfo).port))
  vi.stubEnv('SMTP_SECURE', 'false')
  vi.stubEnv('SMTP_USER', 'shop')
  vi.stubEnv('SMTP_PASS', 'test')
})

afterAll(() => {
  vi.unstubAllEnvs()
  server.close()
})

it('delivers an email with the logo inside and the one-click unsubscribe headers', async () => {
  const { deliver } = await import('@/lib/email/mailer')
  const result = await deliver({
    from: 'Candle Lit Studio <shop@example.com>',
    to: 'sarah@example.com',
    subject: 'Winter Bonfire is back',
    html: '<p>Hello</p>',
    text: 'Hello',
    headers: {
      'List-Unsubscribe': '<https://example.com/api/unsubscribe?token=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })
  expect(result).toEqual({ ok: true, attempts: 1 })
  expect(received).toContain('Subject: Winter Bonfire is back')
  expect(received).toContain('List-Unsubscribe: <https://example.com/api/unsubscribe?token=abc>')
  expect(received).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
  expect(received).toMatch(/Content-ID: <.+>/i)
})
