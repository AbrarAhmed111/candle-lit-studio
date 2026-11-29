import { sampleOrders } from '@/data/store'
import type { Order } from '@/types'

// Demo order storage: orders saved in this browser before checkout was retired.

const KEY = 'cls_orders'

export const localOrders = (): Order[] => {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

export const findOrder = (number: string, phone?: string) => {
  const wanted = number.trim().toUpperCase()
  const order = [...localOrders(), ...sampleOrders].find(o => o.number === wanted)
  if (!order) return null
  if (phone !== undefined && order.customer.phone !== phone) return null
  return order
}

// Secret links of orders placed through the old checkout, kept in this browser.
// They still let the customer ask to cancel those orders.
const ACCESS_KEY = 'cls_order_access'

export const orderAccess = (number: string): string | null => {
  try {
    return JSON.parse(window.localStorage.getItem(ACCESS_KEY) ?? '{}')[number] ?? null
  } catch {
    return null
  }
}
