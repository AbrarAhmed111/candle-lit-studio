'use server'

import type { AdminOrder } from '@/data/admin'
import { fail, friendly, ok, type ActionResult } from '../result'
import { notifyOrderStatus, notifyPaymentReviewed, resendOrderEmail, sendPaymentReminder } from '@/lib/email/notify'
import { cleanReference, validReference } from '@/lib/payments'
import { guard, refreshStore } from './shared'

// Orders

export async function adminUpdateOrder(
  number: string,
  patch: Partial<AdminOrder>,
  event?: string,
): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const db = g.supabase

  const columns: Record<string, unknown> = {}
  if (patch.status) columns.status = patch.status
  if (patch.paymentStatus) columns.payment_status = patch.paymentStatus
  if ('cancelReason' in patch) columns.cancel_reason = patch.cancelReason ?? null
  if (patch.cod) {
    Object.assign(columns, {
      cod_collected: patch.cod.collected ?? null,
      cod_charges: patch.cod.charges ?? 0,
      cod_reference: patch.cod.reference || null,
      cod_settled_at: patch.cod.settledAt || null,
      cod_notes: patch.cod.notes || null,
    })
  }
  if (patch.customer) {
    Object.assign(columns, {
      customer_name: patch.customer.name,
      customer_phone: patch.customer.phone,
      customer_email: patch.customer.email ?? null,
      city: patch.customer.city,
      area: patch.customer.area,
      address: patch.customer.address,
      landmark: patch.customer.landmark ?? null,
      customer_notes: patch.customer.notes ?? null,
    })
  }

  if (patch.shipment) {
    const { error } = await db.from('shipments').upsert({
      order_number: number,
      courier: patch.shipment.courier,
      tracking_id: patch.shipment.trackingId,
      tracking_url: patch.shipment.trackingUrl,
      dispatched_at: patch.shipment.dispatchedAt,
      notes: patch.shipment.notes || null,
    })
    if (error) return fail(friendly(error.message))
  }
  if (Object.keys(columns).length) {
    const { error } = await db.from('orders').update(columns).eq('number', number)
    if (error) return fail(friendly(error.message))
  }
  if (event) {
    await db.from('order_events').insert({ order_number: number, kind: 'history', text: event, actor: g.user.id })
  }
  // Cancelling returns stock to the shelf
  if (patch.status === 'Cancelled') refreshStore()
  // The customer hears about each step (the owner switches steps on and off in Messages)
  if (patch.status) await notifyOrderStatus(number, patch.status)
  return ok(null)
}

/**
 * Approves or rejects an Easypaisa payment. Approving confirms an order that
 * was waiting. The customer gets an email either way. Only the team can call
 * the database function behind this, and it approves a payment only once.
 */
export async function adminReviewPayment(
  number: string,
  approve: boolean,
  reason = '',
): Promise<ActionResult<{ confirmed: boolean }>> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { data, error } = await g.supabase.rpc('admin_review_payment', {
    order_number: number,
    approve,
    reason: reason.trim(),
  })
  if (error) return fail(friendly(error.message))
  const confirmed = Boolean((data as { confirmed?: boolean } | null)?.confirmed)
  await notifyPaymentReviewed(number, approve, reason.trim(), confirmed)
  return ok({ confirmed })
}

export type PaymentRecord = {
  verifiedBy?: string
  submissions: {
    id: number
    reference: string
    proof?: string
    source: 'customer' | 'team'
    status: 'Submitted' | 'Replaced' | 'Approved' | 'Rejected'
    rejectionReason?: string
    submittedAt: string
    reviewedAt?: string
    reviewedBy?: string
  }[]
  events: { kind: string; detail?: string; at: string; by?: string }[]
}

/** Every submission and payment step of one order, for its payment panel */
export async function adminPaymentRecord(number: string): Promise<ActionResult<PaymentRecord>> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { data, error } = await g.supabase.rpc('admin_payment_record', { order_number: number })
  if (error) return fail(friendly(error.message))
  return ok(data as PaymentRecord)
}

/** The customer sent their receipt on WhatsApp: record the transaction ID they gave */
export async function adminRecordPayment(number: string, reference: string, note = ''): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  if (!validReference(reference)) return fail('Enter the transaction ID from the receipt: 6 to 30 letters or numbers.')
  const { error } = await g.supabase.rpc('admin_record_payment', {
    order_number: number,
    reference: cleanReference(reference),
    note: note.trim().slice(0, 200),
  })
  return error ? fail(friendly(error.message)) : ok(null)
}

/**
 * Records that the WhatsApp reminder was opened. The team member still has
 * to press send in WhatsApp, so this never claims the message was delivered.
 */
export async function adminLogWhatsAppReminder(number: string): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { error } = await g.supabase.rpc('admin_log_payment_request', {
    order_number: number,
    channel: 'whatsapp',
    delivered: false,
    detail: '',
  })
  return error ? fail(friendly(error.message)) : ok(null)
}

/** Emails the customer for their payment confirmation, with their secure payment link */
export async function adminEmailPaymentReminder(number: string): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  // Checks this person may handle payments before anything is sent
  const allowed = await g.supabase.rpc('admin_payment_record', { order_number: number })
  if (allowed.error) return fail(friendly(allowed.error.message))
  const sent = await sendPaymentReminder(number)
  const { error } = await g.supabase.rpc('admin_log_payment_request', {
    order_number: number,
    channel: 'email',
    delivered: sent.ok,
    detail: sent.ok ? '' : sent.error,
  })
  if (!sent.ok) return fail(sent.error)
  return error ? fail(friendly(error.message)) : ok(null)
}

/** A short-lived link to the payment screenshot (the files are private) */
export async function adminPaymentProof(path: string): Promise<ActionResult<string>> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  if (!/^checkout\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/.test(path))
    return fail('There is no screenshot for this order.')
  const { data, error } = await g.supabase.storage.from('payment-proofs').createSignedUrl(path, 60 * 10)
  if (error || !data) return fail('The screenshot could not be opened. Try again.')
  return ok(data.signedUrl)
}

/** Replaces the candles in an order. The database moves the stock and recomputes totals. */
export async function adminEditOrder(
  number: string,
  change: {
    lines: { variantId: string; colour?: string; qty: number; unitPrice?: number }[]
    shipping: number
    discount: number
    note: string
  },
): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { error } = await g.supabase.rpc('admin_edit_order', {
    order_number: number,
    lines: change.lines,
    shipping: change.shipping,
    discount: change.discount,
    note: change.note,
  })
  if (error) return fail(friendly(error.message))
  refreshStore()
  return ok(null)
}

/** Emails sent for one order */
export async function adminOrderMessages(
  number: string,
): Promise<ActionResult<{ at: string; templateId: string; to: string; status: string; error?: string }[]>> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { data } = await g.supabase
    .from('email_log')
    .select('*')
    .eq('order_number', number)
    .order('created_at', { ascending: false })
  return ok(
    (data ?? []).map((e: any) => ({
      at: e.created_at,
      templateId: e.template_id,
      to: e.to_email,
      status: e.status,
      error: e.error ?? undefined,
    })),
  )
}

export async function adminResendEmail(number: string, templateId: string): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const result = await resendOrderEmail(number, templateId)
  return result.ok ? ok(null) : fail('error' in result ? result.error : 'Not sent.')
}

export async function adminAddNote(number: string, text: string): Promise<ActionResult> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { error } = await g.supabase
    .from('order_events')
    .insert({ order_number: number, kind: 'note', text: text.trim(), actor: g.user.id })
  return error ? fail(friendly(error.message)) : ok(null)
}

export async function adminCreateOrder(order: AdminOrder): Promise<ActionResult<string>> {
  const g = await guard()
  if ('error' in g) return fail(g.error!)
  const { data, error } = await g.supabase.rpc('admin_create_order', { payload: order })
  if (error) return fail(friendly(error.message))
  refreshStore()
  await notifyOrderStatus(data as string, order.status)
  return ok(data as string)
}
