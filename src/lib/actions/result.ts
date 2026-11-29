export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string }

export const ok = <T>(data: T): ActionResult<T> => ({ ok: true, data })
export const fail = (error: string): ActionResult<never> => ({ ok: false, error })

/** Shown when an action runs before Supabase is connected */
export const NOT_CONNECTED = 'This is not available right now. Please try again in a little while.'

/** Turns a database error into a sentence a customer can act on */
export const friendly = (message: string | undefined) => {
  const m = message ?? ''
  if (m.startsWith('OUT_OF_STOCK:'))
    return `Sorry, ${m.slice(13).trim()} has just sold out in the amount you chose. Lower the quantity and try again.`
  if (m.startsWith('UNAVAILABLE:'))
    return `${m.slice(12).trim()} is no longer available. Remove it from your cart and try again.`
  if (m.startsWith('COUPON:')) return m.slice(7).trim()
  if (m.startsWith('COLOUR:')) return m.slice(7).trim()
  if (m.startsWith('PAYMENT_UNVERIFIED'))
    return 'Check and approve the Easypaisa payment first. Then you can confirm the order.'
  if (m.startsWith('PAYMENT:')) return m.slice(8).trim()
  if (m.startsWith('ALREADY:')) return m.slice(8).trim()
  if (m.startsWith('INVALID: email')) return 'Enter your email address, like name@example.com.'
  if (m.startsWith('INVALID: order cancelled')) return 'This order is cancelled, so its payment cannot be approved.'
  if (m.startsWith('INVALID: order'))
    return 'We could not open this order. Use the link in your order email, or track it with your mobile number.'
  if (m.startsWith('INVALID: reason')) return 'Write a reason of at least a few words, so the customer can fix it.'
  if (m.startsWith('INVALID:')) return 'Some details are missing or not valid. Check the form and try again.'
  if (m.startsWith('SIGN_IN')) return 'Please sign in first.'
  if (m.startsWith('RATE_LIMIT')) return 'Too many tries in a short time. Please wait a few minutes and try again.'
  if (m.startsWith('DUPLICATE')) return 'You have already reviewed this candle. Thank you!'
  if (m.startsWith('FORBIDDEN') || /row-level security|permission denied/i.test(m))
    return 'Your account is not allowed to do that. Ask the store administrator for access.'
  return 'Something went wrong on our side. Please try again in a moment.'
}
