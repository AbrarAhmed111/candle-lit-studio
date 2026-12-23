import { formatPKR, todayInPakistan } from '@/lib/pricing'
import type { Coupon } from '@/types'

/** Plain words for the discount screens */

export const today = () => todayInPakistan()

export const describe = (c: Coupon) =>
  c.type === 'free_shipping'
    ? 'Free delivery'
    : c.type === 'percent'
      ? `${c.value}% off${c.maxDiscount ? `, up to ${formatPKR(c.maxDiscount)}` : ''}`
      : `${formatPKR(c.value)} off`

/** An empty box means no limit */
export const whole = (text: string) => (text.trim() === '' ? undefined : Number(text))
