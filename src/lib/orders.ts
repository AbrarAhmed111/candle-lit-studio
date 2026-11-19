import { sampleOrders } from '@/data/store'
import type { Order } from '@/types'

// Dummy order storage: orders placed in this browser live in localStorage.

const KEY = 'cls_orders'

export const localOrders = (): Order[] => {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

export const saveOrder = (order: Order) => {
  try {
    window.localStorage.setItem(KEY, JSON.stringify([order, ...localOrders()]))
  } catch {
    // ignore
  }
}

export const nextOrderNumber = () => {
  const taken = [...sampleOrders, ...localOrders()].map(o => Number(o.number.replace('CND-', '')))
  return `CND-${Math.max(1031, ...taken) + 1}`
}

export const findOrder = (number: string, phone?: string) => {
  const wanted = number.trim().toUpperCase()
  const order = [...localOrders(), ...sampleOrders].find(o => o.number === wanted)
  if (!order) return null
  if (phone !== undefined && order.customer.phone !== phone) return null
  return order
}

// With Supabase connected, the confirmation page needs the secret the
// database returned when the order was placed. It stays in this browser.
const ACCESS_KEY = 'cls_order_access'

export const rememberOrderAccess = (number: string, token: string) => {
  try {
    const all = JSON.parse(window.localStorage.getItem(ACCESS_KEY) ?? '{}')
    window.localStorage.setItem(ACCESS_KEY, JSON.stringify({ ...all, [number]: token }))
  } catch {
    // ignore: the link in the URL still works
  }
}

export const orderAccess = (number: string): string | null => {
  try {
    return JSON.parse(window.localStorage.getItem(ACCESS_KEY) ?? '{}')[number] ?? null
  } catch {
    return null
  }
}

// One random key per checkout attempt. Retries of the same cart and details
// (double tap, refresh, a lost response) send the same key, so the database
// hands back the order it already made. Changing the cart starts a new key.
const CHECKOUT_KEY = 'cls_checkout_key'

export const checkoutKeyFor = (signature: string): string => {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(CHECKOUT_KEY) ?? 'null') as {
      signature: string
      key: string
    } | null
    if (saved?.signature === signature) return saved.key
    const key = crypto.randomUUID()
    window.sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ signature, key }))
    return key
  } catch {
    return crypto.randomUUID()
  }
}

export const forgetCheckoutKey = () => {
  try {
    window.sessionStorage.removeItem(CHECKOUT_KEY)
  } catch {
    // ignore
  }
}
