import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Honeypot from '@/components/store/Honeypot'
import { mergeMessages } from '@/lib/demo-messages'

const message = (id: string, handled = false) => ({
  id,
  name: 'Rabia',
  contact: '03001112222',
  message: 'Do you make wedding favours?',
  createdAt: '2026-12-24T10:00:00.000Z',
  handled,
})

describe('contact form', () => {
  it('gives the hidden spam field a name browsers do not autofill', () => {
    const html = renderToStaticMarkup(createElement(Honeypot, { value: '', onChange: () => {} }))
    const name = html.match(/name="([^"]+)"/)?.[1]
    expect(name).toBeTruthy()
    expect(name).not.toMatch(/company|organi|website|url|name|mail|phone|tel|address|city|zip|post/i)
  })

  it('adds new messages to the inbox and keeps the answered mark on known ones', () => {
    const merged = mergeMessages([message('a', true)], [message('b'), message('a')])
    expect(merged.map(m => [m.id, m.handled])).toEqual([
      ['b', false],
      ['a', true],
    ])
  })
})
