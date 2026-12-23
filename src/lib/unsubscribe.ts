import { isSupabaseConfigured } from '@/lib/supabase/config'
import { createServiceClient } from '@/lib/supabase/server'

export const isUnsubscribeToken = (token: unknown): token is string =>
  typeof token === 'string' && /^[0-9a-f-]{36}$/i.test(token)

/** Stops newsletters for the subscriber behind this link. False when the link matches nobody. */
export async function unsubscribe(token: unknown): Promise<boolean> {
  const db = isSupabaseConfigured ? createServiceClient() : null
  if (!db || !isUnsubscribeToken(token)) return false
  const { data, error } = await db
    .from('subscribers')
    .update({ subscribed: false, unsubscribed_at: new Date().toISOString() })
    .eq('unsubscribe_token', token)
    .select('email')
    .maybeSingle()
  if (error) throw new Error(`Unsubscribe failed: ${error.message}`)
  return !!data
}
