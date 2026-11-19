'use server'

import { revalidateTag } from 'next/cache'
import { isSupabaseConfigured } from '@/lib/supabase/config'
import { createClient } from '@/lib/supabase/server'
import { CATALOG_TAG } from '@/lib/catalog/server'
import { normalisePkMobile } from '@/lib/pricing'
import type { Coupon, Order } from '@/types'
import { fail, friendly, ok, NOT_CONNECTED, type ActionResult } from './result'
import {
  notifyCancelRequest,
  notifyInquiry,
  notifyNewSubscriber,
  notifyOrderPlaced,
  notifyPaymentSubmitted,
} from '@/lib/email/notify'
import { cleanReference, validReference } from '@/lib/payments'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PROOF_PATH = /^checkout\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/

export type CheckoutInput = {
  customer: {
    name: string
    phone: string
    email: string
    city: string
    area: string
    address: string
    landmark?: string
    postalCode?: string
    notes?: string
  }
  lines: { variantId: string; colour?: string; qty: number }[]
  couponCode?: string | null
  /** Random id kept for this checkout attempt, so a double tap or retry never makes a second order */
  checkoutKey?: string
  /** The browser's cart id, so a saved cart is marked as recovered */
  cartId?: string | null
  /** Join the newsletter with the checkout email */
  subscribe?: boolean
}

export type PlacedOrder = { number: string; accessToken: string; total: number; repeat?: boolean }

/**
 * Places an Easypaisa order, before it is paid. Prices, stock and the coupon
 * are checked again in the database. The customer pays on the payment page next.
 */
export async function placeOrder(input: CheckoutInput): Promise<ActionResult<PlacedOrder>> {
  if (!isSupabaseConfigured) return fail(NOT_CONNECTED)
  const phone = normalisePkMobile(input.customer.phone)
  if (!phone) return fail('Enter a Pakistani mobile number like 0300 1234567.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customer.email?.trim() ?? ''))
    return fail('Enter your email address, like name@example.com.')

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('place_order', {
    payload: {
      ...input,
      customer: { ...input.customer, phone },
      checkoutKey: input.checkoutKey && UUID.test(input.checkoutKey) ? input.checkoutKey : undefined,
    },
  })
  if (error) return fail(friendly(error.message))

  if (input.subscribe && input.customer.email) {
    await supabase.rpc('subscribe', { email: input.customer.email, name: input.customer.name, source: 'Checkout' })
  }
  // Stock and sold counts changed
  revalidateTag(CATALOG_TAG)
  const placed = data as PlacedOrder
  // Confirmation with the payment link, owner alert and low-stock alerts.
  // A failed email never fails the order. A repeated request was emailed the first time.
  if (!placed.repeat) await notifyOrderPlaced(placed.number)
  return ok(placed)
}

export async function validateCoupon(
  code: string,
  subtotal: number,
  lines?: { variantId: string; qty: number }[],
  customer?: { phone?: string; email?: string },
): Promise<ActionResult<Coupon>> {
  if (!isSupabaseConfigured) return fail(NOT_CONNECTED)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('validate_coupon', {
    code,
    subtotal: Math.round(subtotal),
    lines: lines ?? null,
    phone: (customer?.phone && normalisePkMobile(customer.phone)) || null,
    email: customer?.email?.trim() || null,
  })
  if (error) return fail(friendly(error.message))
  const result = data as { ok: boolean; coupon?: Coupon; message?: string }
  return result.ok && result.coupon ? ok(result.coupon) : fail(result.message ?? 'That code cannot be used.')
}

/** Confirmation page: needs the secret the browser got when it placed the order */
export async function getPlacedOrder(number: string, token: string): Promise<ActionResult<Order | null>> {
  if (!isSupabaseConfigured) return fail(NOT_CONNECTED)
  if (!/^[0-9a-f-]{36}$/i.test(token)) return ok(null)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('get_order', { order_number: number, token })
  if (error) return fail(friendly(error.message))
  return ok((data as Order) ?? null)
}

export async function trackOrder(number: string, phone: string): Promise<ActionResult<Order | null>> {
  if (!isSupabaseConfigured) return fail(NOT_CONNECTED)
  const mobile = normalisePkMobile(phone)
  if (!mobile) return ok(null)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('track_order', { order_number: number, phone: mobile })
  if (error) return fail(friendly(error.message))
  return ok((data as Order) ?? null)
}

/** A customer asks to cancel an order that has not left the studio */
export async function requestCancellation(
  number: string,
  phone: string,
  reason: string,
  token?: string | null,
): Promise<ActionResult> {
  if (!isSupabaseConfigured) return ok(null)
  const supabase = await createClient()
  const { error } = await supabase.rpc('request_cancellation', {
    order_number: number,
    phone: normalisePkMobile(phone) ?? '',
    token: token && /^[0-9a-f-]{36}$/i.test(token) ? token : null,
    reason: reason.trim(),
  })
  if (error) {
    if (error.message.includes('TOO_LATE'))
      return fail(
        'This order has already left the studio, so it can no longer be cancelled online. Please call or WhatsApp us.',
      )
    return fail(friendly(error.message))
  }
  await notifyCancelRequest(number, reason.trim())
  return ok(null)
}

/** Who may act on an order's payment: the secret link, the phone used at checkout, or the signed-in owner */
type OrderAccess = { number: string; phone?: string; token?: string | null }

const accessArgs = (a: OrderAccess) => ({
  order_number: a.number,
  phone: (a.phone && normalisePkMobile(a.phone)) || '',
  token: a.token && UUID.test(a.token) ? a.token : null,
})

/**
 * The customer sends their Easypaisa transaction ID and, if they like, a
 * screenshot. Allowed until the payment is verified, so they can correct or
 * replace it. Earlier details are kept for the team.
 */
export async function submitPayment(
  values: OrderAccess & { reference: string; proof?: string | null },
): Promise<ActionResult<{ resubmitted: boolean }>> {
  if (!isSupabaseConfigured) return fail(NOT_CONNECTED)
  const reference = cleanReference(values.reference)
  if (!validReference(reference)) return fail('Enter the transaction ID (TID) from your Easypaisa receipt.')
  if (values.proof && !PROOF_PATH.test(values.proof)) return fail('Choose the screenshot again, then send.')
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('submit_payment', {
    ...accessArgs(values),
    reference,
    proof: values.proof || null,
  })
  if (error) return fail(friendly(error.message))
  // The owner hears about every new set of details to check
  await notifyPaymentSubmitted(values.number)
  return ok({ resubmitted: Boolean((data as { resubmitted?: boolean })?.resubmitted) })
}

/** @deprecated Kept for older links. Use submitPayment. */
export async function resubmitPayment(values: OrderAccess & { reference: string; proof: string }) {
  return submitPayment(values)
}

/**
 * Notes that the customer opened their payment page or the WhatsApp receipt
 * link. Opening WhatsApp is recorded as just that: it does not mean a receipt
 * was sent, and it never changes the payment status.
 */
export async function logPaymentActivity(
  values: OrderAccess & { kind: 'instructions_viewed' | 'whatsapp_receipt_opened' },
): Promise<void> {
  if (!isSupabaseConfigured) return
  const supabase = await createClient()
  await supabase.rpc('log_payment_activity', { ...accessArgs(values), kind: values.kind })
}

/** Remembers a checkout cart so a reminder email can bring the customer back */
export async function saveCart(cart: {
  id: string
  email: string
  name?: string
  phone?: string
  items: { productId: string; variantId: string; colour?: string; qty: number }[]
  subtotal: number
}): Promise<ActionResult> {
  if (!isSupabaseConfigured) return ok(null)
  if (!/^[0-9a-f-]{36}$/i.test(cart.id) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cart.email.trim())) return ok(null)
  const supabase = await createClient()
  const { error } = await supabase.rpc('save_cart', {
    cart: cart.id,
    email: cart.email.trim(),
    name: cart.name?.trim() || null,
    phone: cart.phone ? normalisePkMobile(cart.phone) : null,
    items: cart.items,
    subtotal: Math.round(cart.subtotal),
  })
  return error ? fail(friendly(error.message)) : ok(null)
}

/** The items of a saved cart, for the link in the reminder email */
export async function getSavedCart(
  id: string,
): Promise<ActionResult<{ productId: string; variantId: string; colour?: string; qty: number }[] | null>> {
  if (!isSupabaseConfigured || !/^[0-9a-f-]{36}$/i.test(id)) return ok(null)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('get_cart', { cart: id })
  if (error) return fail(friendly(error.message))
  return ok((data as { productId: string; variantId: string; colour?: string; qty: number }[] | null) ?? null)
}

export async function reportReview(id: string, reason: string): Promise<ActionResult> {
  if (!isSupabaseConfigured) return ok(null)
  const supabase = await createClient()
  const { error } = await supabase.rpc('report_review', { review: id, reason: reason.trim() })
  return error ? fail(friendly(error.message)) : ok(null)
}

export async function subscribeToNewsletter(
  email: string,
  source: 'Popup' | 'Footer' | 'Checkout',
  name?: string,
): Promise<ActionResult> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return fail('Enter an email address like name@example.com.')
  if (!isSupabaseConfigured) return ok(null) // demo: nothing to store
  const supabase = await createClient()
  const { error } = await supabase.rpc('subscribe', { email: email.trim(), name: name ?? null, source })
  if (error) return fail(friendly(error.message))
  await notifyNewSubscriber(email.trim())
  return ok(null)
}

export async function sendContactMessage(values: {
  name: string
  contact: string
  message: string
}): Promise<ActionResult> {
  const name = values.name.trim()
  const contact = values.contact.trim()
  const message = values.message.trim()
  if (name.length < 2 || contact.length < 6 || message.length < 10) return fail('Fill in every field, then send again.')
  if (!isSupabaseConfigured) return ok(null)
  const supabase = await createClient()
  const { error } = await supabase.from('contact_messages').insert({ name, contact, message })
  if (error) return fail(friendly(error.message))
  await notifyInquiry({ name, contact, message })
  return ok(null)
}

export async function submitReview(values: {
  productId: string
  rating: number
  title: string
  body: string
  city?: string
  images?: string[]
}): Promise<ActionResult> {
  if (!isSupabaseConfigured) return ok(null)
  const supabase = await createClient()
  const { error } = await supabase.rpc('submit_review', {
    product: values.productId,
    rating: values.rating,
    title: values.title,
    body: values.body,
    city: values.city ?? '',
    images: (values.images ?? []).filter(u => u.startsWith('https://')).slice(0, 4),
  })
  return error ? fail(friendly(error.message)) : ok(null)
}
