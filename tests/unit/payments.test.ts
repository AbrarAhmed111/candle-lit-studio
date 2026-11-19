import { describe, expect, it } from 'vitest'
import {
  canSendPayment,
  customerPaymentStage,
  paymentNeeded,
  paymentPagePath,
  paymentStatusLabel,
  receiptMessage,
  reminderMessage,
  whatsappLink,
  whatsappNumber,
} from '@/lib/payments'
import type { Order } from '@/types'

const order = {
  number: 'CND-1050',
  customer: { name: 'Sana Malik', phone: '03001234567', city: 'Lahore', area: 'DHA', address: 'House 1' },
  total: 3750,
  paymentMethod: 'Easypaisa',
  status: 'Pending Confirmation',
} as Pick<Order, 'number' | 'customer' | 'total' | 'paymentMethod' | 'status'>

describe('Easypaisa payment helpers', () => {
  it('fills the WhatsApp receipt message with the order', () => {
    const text = receiptMessage('Candle Lit Studio', order)
    expect(text).toContain('Hello Candle Lit Studio,')
    expect(text).toContain('Order Number: CND-1050')
    expect(text).toContain('Customer Name: Sana Malik')
    expect(text).toContain('Payment Amount: PKR 3,750')
    expect(text).toContain('I am attaching my Easypaisa payment receipt.')
  })

  it('fills the team reminder message', () => {
    const text = reminderMessage('Candle Lit Studio', order)
    expect(text).toContain('Hello Sana Malik,')
    expect(text).toContain('order #CND-1050')
    expect(text).toContain('Order Amount: PKR 3,750')
  })

  it('builds wa.me links with digits only and an encoded message', () => {
    expect(whatsappNumber('0300 1234567')).toBe('923001234567')
    expect(whatsappNumber('+92 300 1234567')).toBe('923001234567')
    const link = whatsappLink('+92 300 1234567', 'Order #1 & more')
    expect(link).toBe('https://wa.me/923001234567?text=Order%20%231%20%26%20more')
  })

  it('links to the payment page with the secret only when there is one', () => {
    expect(paymentPagePath('CND-1050')).toBe('/order/CND-1050/pay')
    expect(paymentPagePath('CND-1050', 'abc')).toBe('/order/CND-1050/pay?t=abc')
  })

  it('knows when the customer still has to pay or can correct details', () => {
    const at = (paymentStatus: Order['paymentStatus'], status: Order['status'] = 'Pending Confirmation') => ({
      ...order,
      paymentStatus,
      status,
    })
    expect(paymentNeeded(at('Awaiting Payment'))).toBe(true)
    expect(paymentNeeded(at('Verification Required'))).toBe(true)
    expect(paymentNeeded(at('Payment Rejected'))).toBe(true)
    expect(paymentNeeded(at('Pending Verification'))).toBe(false)
    expect(canSendPayment(at('Pending Verification'))).toBe(true)
    expect(canSendPayment(at('Paid', 'Confirmed'))).toBe(false)
    expect(canSendPayment(at('Awaiting Payment', 'Cancelled'))).toBe(false)
    expect(paymentNeeded({ ...at('Pending Collection'), paymentMethod: 'Cash on Delivery' })).toBe(false)
  })

  it('uses one wording for each status and never calls an unchecked payment verified', () => {
    expect(customerPaymentStage['Awaiting Payment']?.title).toBe('Awaiting Easypaisa Payment')
    expect(customerPaymentStage['Pending Verification']?.title).toBe('Payment Submitted — Awaiting Verification')
    expect(customerPaymentStage.Paid?.title).toBe('Payment Verified')
    for (const s of ['Awaiting Payment', 'Pending Verification', 'Verification Required', 'Payment Rejected'] as const)
      expect(customerPaymentStage[s]?.title).not.toMatch(/^payment verified/i)
    expect(paymentStatusLabel('Pending Verification')).toBe('Submitted')
    expect(paymentStatusLabel('Paid')).toBe('Verified')
    expect(paymentStatusLabel('Settled to Business')).toBe('Settled to Business')
  })
})
