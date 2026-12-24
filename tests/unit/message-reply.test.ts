import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

// A tiny mail server on this computer: keeps the last recipient and message
let received = ''
let recipients: string[] = []
let refuse = false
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
    if (/^RCPT/i.test(text)) {
      if (refuse) return socket.write('550 no such recipient\r\n')
      recipients.push(text.trim())
    }
    if (/^DATA/i.test(text)) {
      inData = true
      return socket.write('354 go\r\n')
    }
    if (/^QUIT/i.test(text)) return socket.end('221 bye\r\n')
    socket.write('250 ok\r\n')
  })
})

const saved = {
  id: 'm1',
  contact: 'sarah@example.com',
  message: 'Do you deliver to Gwadar? {{store_name}}',
  created_at: '2026-12-24T10:36:00.000Z',
}
let row: typeof saved | null = saved
let updates: Record<string, unknown>[] = []
let log: Record<string, unknown>[] = []

vi.mock('@/lib/actions/admin/shared', () => ({
  // The signed-in team member. A row they may not read comes back as null.
  guard: async () => ({
    user: { id: 'staff' },
    supabase: {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
        update: (values: Record<string, unknown>) => ({
          eq: () => ({ select: async () => (updates.push(values), { data: [{ id: 'm1' }] }) }),
        }),
      }),
    },
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { name: 'Candle Lit Studio', email: 'hello@example.com' } }) }),
      }),
      insert: async (values: Record<string, unknown>) => (log.push(values), { error: null }),
    }),
  }),
}))

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('SMTP_HOST', '127.0.0.1')
  vi.stubEnv('SMTP_PORT', String((server.address() as AddressInfo).port))
  vi.stubEnv('SMTP_SECURE', 'false')
  vi.stubEnv('SMTP_USER', 'shop@example.com')
  vi.stubEnv('SMTP_PASS', 'test')
})

afterAll(() => {
  vi.unstubAllEnvs()
  server.close()
})

beforeEach(() => {
  received = ''
  recipients = []
  refuse = false
  row = saved
  updates = []
  log = []
})

const reply = async (subject: string, body: string) => {
  const { adminReplyToMessage } = await import('@/lib/actions/admin/email')
  return adminReplyToMessage('m1', subject, body)
}

it('emails the reply to the address in the message and marks it as answered', async () => {
  const result = await reply('Delivery\r\nBcc: other@example.com', 'Yes, we deliver to Gwadar in {{days}} days.')
  expect(result).toEqual({ ok: true, data: { answered: true } })
  expect(recipients).toEqual(['RCPT TO:<sarah@example.com>'])
  // A line break in the subject must not become a new header
  expect(received).toContain('Subject: Delivery Bcc: other@example.com')
  expect(received).not.toMatch(/^Bcc:/m)
  expect(received).toContain('Reply-To: hello@example.com')
  // Curly brackets typed by either side arrive as they were written
  expect(received).toContain('Yes, we deliver to Gwadar in {{days}} days.')
  expect(received).toContain('On 24 December 2026 you wrote:')
  expect(received).toContain('Do you deliver to Gwadar? {{store_name}}')
  expect(updates).toEqual([{ handled: true }])
  expect(log).toMatchObject([{ template_id: 'reply', to_email: 'sarah@example.com', status: 'sent' }])
})

it('keeps the message waiting when the email fails', async () => {
  refuse = true
  const result = await reply('Delivery', 'Yes, we deliver to Gwadar.')
  expect(result.ok).toBe(false)
  expect(updates).toEqual([])
  expect(log).toMatchObject([{ template_id: 'reply', status: 'failed' }])
})

it('sends nothing without access, an email address or a real reply', async () => {
  row = null
  expect((await reply('Delivery', 'Yes, we deliver to Gwadar.')).ok).toBe(false)
  row = { ...saved, contact: '0300 1234567' }
  expect((await reply('Delivery', 'Yes, we deliver to Gwadar.')).ok).toBe(false)
  row = { ...saved, contact: 'a@example.com,b@example.com' }
  expect((await reply('Delivery', 'Yes, we deliver to Gwadar.')).ok).toBe(false)
  row = saved
  expect((await reply('Delivery', 'Yes')).ok).toBe(false)
  expect(recipients).toEqual([])
  expect(updates).toEqual([])
})
