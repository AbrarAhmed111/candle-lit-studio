'use server'

import { isSupabaseConfigured } from '@/lib/supabase/config'
import { createClient } from '@/lib/supabase/server'
import { normalisePkMobile } from '@/lib/pricing'
import type { Order } from '@/types'
import { fail, friendly, ok, NOT_CONNECTED, type ActionResult } from './result'
import { notifyCancelRequest, notifyInquiry, notifyNewSubscriber } from '@/lib/email/notify'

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

/**
 * Counts a click on Buy now or Continue with WhatsApp. It is an inquiry, not an
 * order: the customer may never send the message. No personal details are kept.
 */
export async function logWhatsAppInquiry(inquiry: {
  source: 'product' | 'cart'
  productIds: string[]
  items: number
}): Promise<void> {
  if (!isSupabaseConfigured) return
  if (!['product', 'cart'].includes(inquiry.source)) return
  const items = Math.min(Math.max(1, Math.round(Number(inquiry.items) || 1)), 100000)
  const ids = [...new Set(inquiry.productIds.filter(id => typeof id === 'string' && id.length <= 64))].slice(0, 200)
  const supabase = await createClient()
  // A failed count never gets in the customer's way
  await supabase.rpc('log_whatsapp_inquiry', { source: inquiry.source, product_ids: ids, item_count: items })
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
