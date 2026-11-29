import { describe, expect, it } from 'vitest'
import { checkOrderCoupon, cleanCode, couponDiscountNow, samePhone, type CheckableCoupon } from '@/lib/coupons'
import { cartMessage, matchParsedItems, parseOrderMessage, productMessage } from '@/lib/whatsapp'

const coupons: CheckableCoupon[] = [
  {
    code: 'WELCOME10',
    type: 'percent',
    value: 10,
    maxDiscount: 500,
    description: '',
    firstOrderOnly: true,
    perCustomerLimit: 1,
    active: true,
    used: 3,
  },
  { code: 'FREESHIP', type: 'free_shipping', value: 0, minCart: 3000, description: '', active: true, used: 0 },
  { code: 'LAST', type: 'fixed', value: 200, description: '', active: true, used: 5, maxUses: 5 },
  { code: 'OLD', type: 'fixed', value: 200, description: '', active: true, used: 0, expiresAt: '2026-01-01' },
  { code: 'OFF', type: 'fixed', value: 200, description: '', active: false, used: 0 },
  { code: 'GIFTS', type: 'percent', value: 50, description: '', active: true, used: 0, categories: ['gift-sets'] },
]

const line = (lineTotal: number, categories: string[] = ['jar-candles']) => ({
  productId: 'p01',
  categories,
  lineTotal,
})
const order = (over: Partial<Parameters<typeof checkOrderCoupon>[2]> = {}) => ({
  lines: [line(2000)],
  phone: '03001112222',
  history: [],
  today: '2026-11-29',
  ...over,
})
const past = (phone: string, couponCode?: string, status: 'Delivered' | 'Cancelled' = 'Delivered') => ({
  status,
  couponCode,
  customer: { phone, name: 'X', city: '', area: '', address: '' },
})

describe('coupon checks in the dashboard', () => {
  it('works the discount out itself', () => {
    expect(checkOrderCoupon('welcome10', coupons, order())).toMatchObject({ ok: true, discount: 200 })
    expect(checkOrderCoupon('WELCOME10', coupons, order({ lines: [line(9000)] }))).toMatchObject({ discount: 500 })
  })

  it('refuses unknown, switched off, expired and used-up codes', () => {
    for (const code of ['NOPE', 'OFF', 'OLD', 'LAST']) expect(checkOrderCoupon(code, coupons, order()).ok).toBe(false)
  })

  it('stops a repeat customer, whatever way the number is written', () => {
    for (const phone of ['+92 300 1112222', '923001112222', '0300-1112222']) {
      const result = checkOrderCoupon('WELCOME10', coupons, order({ history: [past(phone)] }))
      expect(result.ok).toBe(false)
    }
    // A cancelled order does not count
    expect(
      checkOrderCoupon('WELCOME10', coupons, order({ history: [past('03001112222', 'WELCOME10', 'Cancelled')] })).ok,
    ).toBe(true)
    expect(samePhone('+92 300 1112222', '03001112222')).toBe(true)
  })

  it('checks the minimum and the candles a coupon covers', () => {
    expect(checkOrderCoupon('FREESHIP', coupons, order()).ok).toBe(false)
    expect(checkOrderCoupon('FREESHIP', coupons, order({ lines: [line(3000)] }))).toMatchObject({
      ok: true,
      freeShipping: true,
    })
    expect(checkOrderCoupon('GIFTS', coupons, order()).ok).toBe(false)
    expect(checkOrderCoupon('GIFTS', coupons, order({ lines: [line(2000), line(1000, ['gift-sets'])] }))).toMatchObject(
      { ok: true, discount: 500 },
    )
  })

  it('takes a coupon off an edited order that no longer qualifies', () => {
    expect(couponDiscountNow(coupons[1], [line(2000)])).toBeNull()
    expect(couponDiscountNow(coupons[0], [line(2000)])).toBe(200)
    expect(couponDiscountNow(undefined, [line(2000)])).toBeNull()
  })

  it('cleans what customers type', () => {
    expect(cleanCode(' welcome-10 ')).toBe('WELCOME10')
  })
})

describe('reading the customer’s WhatsApp message back', () => {
  const products = [
    { id: 'p01', slug: 'lavender', name: 'Lavender', variants: [{ id: 'p01-220', label: '220 g' }] },
    {
      id: 'p09',
      slug: 'amber-pillar',
      name: 'Amber Pillar',
      variants: [
        { id: 'p09-s', label: 'Short' },
        { id: 'p09-l', label: 'Tall, 15 cm' },
      ],
      colours: [{ name: 'Amber' }, { name: 'Ivory' }],
    },
  ]
  const lines = [
    { name: 'Lavender', size: '220 g', qty: 2, unitPrice: 1200, url: 'https://x.pk/products/lavender' },
    {
      name: 'Amber Pillar',
      size: 'Tall, 15 cm',
      colour: 'Ivory',
      qty: 1,
      unitPrice: 1750,
      url: 'https://x.pk/products/amber-pillar',
    },
  ]

  it('reads a cart message, coupon included', () => {
    const parsed = parseOrderMessage(cartMessage(lines, '923001234567', 'WELCOME10'))
    expect(parsed.coupon).toBe('WELCOME10')
    expect(matchParsedItems(parsed.items, products)).toEqual({
      matched: [
        { productId: 'p01', variantId: 'p01-220', qty: 2 },
        { productId: 'p09', variantId: 'p09-l', colour: 'Ivory', qty: 1 },
      ],
      missing: [],
    })
  })

  it('reads the compact layout of a large cart', () => {
    const many = Array.from({ length: 30 }, () => lines[1])
    const text = cartMessage([lines[0], ...many], '923001234567')
    expect(text).not.toContain('Link:')
    const { matched, missing } = matchParsedItems(parseOrderMessage(text).items, products)
    expect(missing).toEqual([])
    expect(matched[1]).toEqual({ productId: 'p09', variantId: 'p09-l', colour: 'Ivory', qty: 1 })
  })

  it('reads a Buy now message, and names what it cannot find', () => {
    const parsed = parseOrderMessage(productMessage(lines[1]) + '\n\nProduct: Old Candle\nQuantity: 3')
    const { matched, missing } = matchParsedItems(parsed.items, products)
    expect(matched).toEqual([{ productId: 'p09', variantId: 'p09-l', colour: 'Ivory', qty: 1 }])
    expect(missing).toEqual(['Old Candle'])
  })
})
