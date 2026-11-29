import { isSupabaseConfigured } from '@/lib/supabase/config'
import { logWhatsAppInquiry } from '@/lib/actions/store'

// Clicks on Buy now and Continue with WhatsApp. Each one is an inquiry the
// customer started, not an order: nobody knows whether the message was sent.

export type Inquiry = { at: string; source: 'product' | 'cart'; productIds: string[]; items: number }

// Demo mode keeps the clicks in this browser so the dashboard can show them
const KEY = 'cls_wa_inquiries'

export function recordInquiry(inquiry: Omit<Inquiry, 'at'>) {
  if (isSupabaseConfigured) {
    logWhatsAppInquiry(inquiry).catch(() => {})
    return
  }
  try {
    const list = localInquiries()
    localStorage.setItem(KEY, JSON.stringify([{ ...inquiry, at: new Date().toISOString() }, ...list].slice(0, 500)))
  } catch {
    // Storage blocked: the click simply is not counted
  }
}

export function localInquiries(): Inquiry[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
