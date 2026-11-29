import type { Coupon, Order } from '@/types'
import { formatPKR, normalisePkMobile } from '@/lib/pricing'

// The coupon rules, for instant feedback in the dashboard while an order is
// entered. The database applies the same rules again when the order is saved
// (claim_coupon), so this check is a convenience, never the guard.

export type CheckableCoupon = Coupon & { active: boolean; used: number; maxUses?: number }

export type CouponLine = { productId: string; categories: string[]; lineTotal: number }

export type CouponResult =
  { ok: true; code: string; discount: number; freeShipping: boolean } | { ok: false; message: string }

/** 03XXXXXXXXX for any way a Pakistani mobile is written, digits otherwise */
export const samePhone = (a: string, b: string) => {
  const norm = (p: string) => normalisePkMobile(p) ?? p.replace(/\D/g, '')
  const x = norm(a)
  return x !== '' && x === norm(b)
}

export function checkOrderCoupon(
  code: string,
  coupons: CheckableCoupon[],
  order: {
    lines: CouponLine[]
    phone: string
    email?: string
    /** Every order already on record, to apply first-order and per-customer rules */
    history: Pick<Order, 'status' | 'couponCode' | 'customer'>[]
    /** yyyy-mm-dd in Pakistan time */
    today?: string
  },
): CouponResult {
  const wanted = code.trim().toUpperCase()
  const c = coupons.find(x => x.code === wanted)
  if (!c || !c.active) return { ok: false, message: `${wanted} does not exist or is switched off.` }
  const today = order.today ?? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
  if (c.expiresAt && c.expiresAt < today) return { ok: false, message: `${c.code} has expired.` }
  if (c.maxUses !== undefined && c.used >= c.maxUses) return { ok: false, message: `${c.code} has been fully used.` }

  const subtotal = order.lines.reduce((s, l) => s + l.lineTotal, 0)
  if (c.minCart && subtotal < c.minCart)
    return { ok: false, message: `${c.code} needs candles worth ${formatPKR(c.minCart)} or more.` }

  const products = c.productIds ?? []
  const categories = c.categories ?? []
  const scoped = products.length > 0 || categories.length > 0
  const base = scoped
    ? order.lines
        .filter(l => products.includes(l.productId) || l.categories.some(cat => categories.includes(cat)))
        .reduce((s, l) => s + l.lineTotal, 0)
    : subtotal
  if (scoped && base === 0) return { ok: false, message: `${c.code} does not cover any candle in this order.` }

  const email = order.email?.trim().toLowerCase()
  const theirs = order.history.filter(
    o =>
      o.status !== 'Cancelled' &&
      ((order.phone && samePhone(o.customer.phone, order.phone)) ||
        (email && o.customer.email?.toLowerCase() === email)),
  )
  if (c.firstOrderOnly && theirs.length > 0)
    return {
      ok: false,
      message: `${c.code} is for a customer's first order only, and this customer has ordered before.`,
    }
  if (c.perCustomerLimit && theirs.filter(o => o.couponCode === c.code).length >= c.perCustomerLimit)
    return { ok: false, message: `This customer has already used ${c.code}.` }

  const discount =
    c.type === 'percent'
      ? Math.min(c.maxDiscount ?? Infinity, Math.round((base * c.value) / 100))
      : c.type === 'fixed'
        ? Math.min(c.value, base)
        : 0
  return {
    ok: true,
    code: c.code,
    discount: Math.min(Math.max(0, discount), subtotal),
    freeShipping: c.type === 'free_shipping',
  }
}

/** A code as a customer might type it in a chat: letters and digits only */
export const cleanCode = (text: string) =>
  text
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 30)

/**
 * The discount a coupon gives an order's lines now, without the customer
 * rules or a new use: for editing an order that already has the coupon.
 * Null when the order no longer qualifies (the coupon then comes off).
 * Mirrors coupon_discount_now() in the database.
 */
export function couponDiscountNow(coupon: Coupon | undefined, lines: CouponLine[]): number | null {
  if (!coupon) return null
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0)
  if (coupon.minCart && subtotal < coupon.minCart) return null
  const products = coupon.productIds ?? []
  const categories = coupon.categories ?? []
  const scoped = products.length > 0 || categories.length > 0
  const base = scoped
    ? lines
        .filter(l => products.includes(l.productId) || l.categories.some(c => categories.includes(c)))
        .reduce((s, l) => s + l.lineTotal, 0)
    : subtotal
  if (scoped && base === 0) return null
  const discount =
    coupon.type === 'percent'
      ? Math.min(coupon.maxDiscount ?? Infinity, Math.round((base * coupon.value) / 100))
      : coupon.type === 'fixed'
        ? Math.min(coupon.value, base)
        : 0
  return Math.min(Math.max(0, discount), subtotal)
}
