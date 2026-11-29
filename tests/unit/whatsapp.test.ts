import { afterEach, describe, expect, it } from 'vitest'
import { store } from '@/data/store'
import { computeTotals } from '@/lib/pricing'
import {
  cartMessage,
  COMPACT_AFTER,
  formatWhatsApp,
  normaliseWhatsApp,
  orderingNumber,
  productMessage,
  whatsappLink,
  type MessageLine,
} from '@/lib/whatsapp'

const saved = { ...store }
afterEach(() => Object.assign(store, saved))

const lavender: MessageLine = {
  name: 'Lavender Scented Candle',
  size: '220 g',
  qty: 2,
  unitPrice: 1200,
  url: 'https://candles.example/products/lavender',
}
const vanilla: MessageLine = {
  name: 'Vanilla Candle',
  size: '300 g',
  colour: 'Ivory',
  qty: 1,
  unitPrice: 1500,
  url: 'https://candles.example/products/vanilla',
}

describe('WhatsApp number', () => {
  it('accepts the ways people write a Pakistani mobile', () => {
    for (const input of [
      '0300 1234567',
      '03001234567',
      '300-1234567',
      '+92 300 1234567',
      '0092 300 1234567',
      '923001234567',
    ])
      expect(normaliseWhatsApp('92', input)).toEqual({ ok: true, number: '923001234567' })
  })

  it('refuses numbers that would make a broken link', () => {
    expect(normaliseWhatsApp('92', '').ok).toBe(false)
    expect(normaliseWhatsApp('92', '0300 12345').ok).toBe(false)
    expect(normaliseWhatsApp('92', '042 3576 1234').ok).toBe(false)
    expect(normaliseWhatsApp('92', '0300 1234567 ext').ok).toBe(false)
    expect(normaliseWhatsApp('92', '+44 7700 900123').ok).toBe(false)
    expect(normaliseWhatsApp('', '03001234567').ok).toBe(false)
  })

  it('works for other country codes', () => {
    expect(normaliseWhatsApp('44', '07700 900123')).toEqual({ ok: true, number: '447700900123' })
    expect(normaliseWhatsApp('971', '+971 50 123 4567')).toEqual({ ok: true, number: '971501234567' })
    expect(formatWhatsApp('923001234567', '92')).toBe('+92 300 1234567')
  })

  it('gives no number while ordering is off or the saved number is invalid', () => {
    store.whatsapp = '923001234567'
    store.whatsappOrdering = true
    expect(orderingNumber()).toBe('923001234567')
    store.whatsappOrdering = false
    expect(orderingNumber()).toBeNull()
    store.whatsappOrdering = true
    store.whatsapp = ''
    expect(orderingNumber()).toBeNull()
    store.whatsapp = '0300'
    expect(orderingNumber()).toBeNull()
  })
})

describe('Buy now message', () => {
  it('lists the product, choices, quantity and subtotal', () => {
    expect(productMessage(lavender)).toBe(
      [
        "Hi! I'm interested in purchasing this product.",
        '',
        'Product: Lavender Scented Candle',
        'Size: 220 g',
        'Price: Rs. 1,200',
        'Quantity: 2',
        'Subtotal: Rs. 2,400',
        'Product Link: https://candles.example/products/lavender',
        '',
        'Please let me know how I can place my order.',
      ].join('\n'),
    )
    expect(productMessage(vanilla)).toContain('Colour: Ivory')
  })

  it('uses the greeting set in the dashboard', () => {
    store.whatsappOrderMessage = 'Assalam o alaikum!'
    expect(productMessage(lavender).split('\n')[0]).toBe('Assalam o alaikum!')
  })

  it('encodes the message for the link', () => {
    const link = whatsappLink('923001234567', productMessage({ ...lavender, name: 'Rose & Oud #2?' }))
    expect(link.startsWith('https://wa.me/923001234567?text=')).toBe(true)
    // No raw space, &, # or ? may survive in the text, or the link would cut the message short
    expect(link.split('?text=')[1]).not.toMatch(/[\s&#?]/)
    const text = decodeURIComponent(link.split('?text=')[1])
    expect(text).toContain('Product: Rose & Oud #2?')
    expect(new URL(link).searchParams.get('text')).toBe(text)
  })
})

describe('cart message', () => {
  it('includes every line and the totals', () => {
    const text = cartMessage([lavender, vanilla], '923001234567')
    expect(text).toContain("Hi! I'd like to purchase the following products:")
    expect(text).toContain('1. Lavender Scented Candle')
    expect(text).toContain('2. Vanilla Candle')
    expect(text).toContain('Subtotal: Rs. 2,400')
    expect(text).toContain('Subtotal: Rs. 1,500')
    expect(text).toContain('Total Items: 3')
    expect(text).toContain('Total Product Value: Rs. 3,900')
    expect(text).toContain('Please confirm product availability and let me know the delivery charges.')
  })

  it('switches large carts to one line per item without losing any', () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({ ...lavender, name: `Candle ${i + 1}`, qty: i + 1 }))
    const full = cartMessage(lines.slice(0, 2), '923001234567')
    expect(full).toContain('Link:')
    const text = cartMessage(lines, '923001234567')
    expect(text).not.toContain('Link:')
    for (let i = 1; i <= 40; i++) expect(text).toContain(`${i}. Candle ${i} (220 g): ${i} x Rs. 1,200`)
    const items = (40 * 41) / 2
    expect(text).toContain(`Total Items: ${items}`)
    expect(text).toContain(`Total Product Value: Rs. ${(items * 1200).toLocaleString('en-US')}`)
    expect(whatsappLink('923001234567', full).length).toBeLessThanOrEqual(COMPACT_AFTER)
  })

  it('takes prices from the catalogue, not from the saved cart', () => {
    // A tampered cart can only carry ids and quantities; prices are looked up again
    const totals = computeTotals([{ productId: 'p01', variantId: 'p01-220', qty: 2, unitPrice: 1 } as never])
    expect(totals.lines[0].unitPrice).toBeGreaterThan(1)
  })
})
