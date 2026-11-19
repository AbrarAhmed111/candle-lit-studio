import type { Order, PaymentStatus } from '@/types'

/*
 * Payment rules. Every new order is paid by Easypaisa, in every city.
 * The order is placed first. The customer then sends the money to the
 * shop's account and gives the transaction ID (and, if they like, a
 * screenshot) on their payment page. The team checks it in the dashboard
 * and approves it, which confirms the order. The database applies the same
 * rules in place_order, submit_payment and admin_review_payment.
 *
 * Orders placed before Easypaisa may still be cash on delivery, so the
 * dashboard keeps the cash statuses for them.
 */

export type PaymentMethod = Order['paymentMethod']

/** Transaction IDs are compared without spaces or dashes, in capitals */
export const cleanReference = (text: string) => text.replace(/[^A-Za-z0-9]/g, '').toUpperCase()

export const validReference = (text: string) => /^[A-Z0-9]{6,30}$/.test(cleanReference(text))

/** Statuses of each payment method, in the order they usually happen */
export const easypaisaStatuses: PaymentStatus[] = [
  'Awaiting Payment',
  'Pending Verification',
  'Verification Required',
  'Paid',
  'Payment Rejected',
]
export const codStatuses: PaymentStatus[] = [
  'Pending Collection',
  'Collected by Courier',
  'Settled to Business',
  'Reconciliation Required',
  'Disputed',
  'Adjusted',
]

/** Short names for the Easypaisa statuses, used on badges and filters */
export const paymentStatusLabel = (status: PaymentStatus): string =>
  ({
    'Awaiting Payment': 'Awaiting Payment',
    'Pending Verification': 'Submitted',
    'Verification Required': 'Verification Required',
    Paid: 'Verified',
    'Payment Rejected': 'Rejected',
  })[status as string] ?? status

/** True while an Easypaisa order is waiting for its payment, so it cannot be confirmed */
export const awaitingPayment = (order: Pick<Order, 'paymentMethod' | 'paymentStatus'>) =>
  order.paymentMethod === 'Easypaisa' && order.paymentStatus !== 'Paid'

/** True while the customer can (still) send payment details */
export const canSendPayment = (order: Pick<Order, 'paymentMethod' | 'paymentStatus' | 'status'>) =>
  order.paymentMethod === 'Easypaisa' &&
  order.paymentStatus !== 'Paid' &&
  !['Cancelled', 'Returned'].includes(order.status)

/** True when the customer still has to act: nothing sent yet, or the team asked again */
export const paymentNeeded = (order: Pick<Order, 'paymentMethod' | 'paymentStatus' | 'status'>) =>
  canSendPayment(order) && order.paymentStatus !== 'Pending Verification'

/** Accepted screenshot files */
export const PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const PROOF_MAX_BYTES = 5 * 1024 * 1024

/** What customers read about their Easypaisa payment. One wording everywhere. */
export const customerPaymentStage: Partial<Record<PaymentStatus, { title: string; text: string; tone: Tone }>> = {
  'Awaiting Payment': {
    title: 'Awaiting Easypaisa Payment',
    text: 'Your order has been received. Please complete your payment to allow us to proceed.',
    tone: 'action',
  },
  'Pending Verification': {
    title: 'Payment Submitted — Awaiting Verification',
    text: 'We have received your payment details. Our team will verify your transaction shortly.',
    tone: 'waiting',
  },
  'Verification Required': {
    title: 'More Payment Details Needed',
    text: 'We could not verify your payment from the details we have. Please check your transaction ID and add your Easypaisa receipt.',
    tone: 'action',
  },
  Paid: {
    title: 'Payment Verified',
    text: 'Your Easypaisa payment has been verified. Your order is now confirmed.',
    tone: 'done',
  },
  'Payment Rejected': {
    title: 'Payment Not Verified',
    text: 'We could not verify your Easypaisa payment. Please send the correct details below. Your order stays open until then.',
    tone: 'problem',
  },
}

type Tone = 'action' | 'waiting' | 'done' | 'problem'

/** Wording for the checkout's payment method */
export const easypaisaCheckoutText =
  'Pay securely through Easypaisa after placing your order. Your payment instructions will be displayed immediately after checkout.'

/** Plain words for each payment status, shown to customers in short lists */
export const paymentStatusText: Partial<Record<PaymentStatus, string>> = Object.fromEntries(
  Object.entries(customerPaymentStage).map(([k, v]) => [k, v!.title]),
)

/** Link to an order's payment page. With the secret, it opens for guests too. */
export const paymentPagePath = (number: string, token?: string | null) =>
  `/order/${encodeURIComponent(number)}/pay${token ? `?t=${encodeURIComponent(token)}` : ''}`

/** Amounts in WhatsApp messages and emails: PKR 1,234 */
export const pkr = (amount: number) => `PKR ${Math.round(amount).toLocaleString('en-US')}`

/** wa.me link: digits only, so the number is 92XXXXXXXXXX */
export const whatsappLink = (number: string, text: string) =>
  `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`

/** Turns a Pakistani mobile (03XXXXXXXXX) into the 92XXXXXXXXXX WhatsApp uses */
export const whatsappNumber = (phone: string) => {
  const digits = phone.replace(/\D/g, '')
  return digits.startsWith('0') ? `92${digits.slice(1)}` : digits
}

/** The customer's message when they send their receipt on WhatsApp */
export const receiptMessage = (storeName: string, order: Pick<Order, 'number' | 'customer' | 'total'>) =>
  [
    `Hello ${storeName},`,
    '',
    'I have placed an order and would like to share my Easypaisa payment receipt.',
    '',
    `Order Number: ${order.number}`,
    '',
    `Customer Name: ${order.customer.name}`,
    '',
    `Payment Amount: ${pkr(order.total)}`,
    '',
    'I am attaching my Easypaisa payment receipt.',
    '',
    'Thank you.',
  ].join('\n')

/** The team's reminder when a payment confirmation is missing */
export const reminderMessage = (storeName: string, order: Pick<Order, 'number' | 'customer' | 'total'>) =>
  [
    `Hello ${order.customer.name},`,
    '',
    `Thank you for placing your order with ${storeName}!`,
    '',
    `We have received your order #${order.number}, but we still need your Easypaisa payment confirmation.`,
    '',
    `Order Amount: ${pkr(order.total)}`,
    '',
    'Please send us:',
    '',
    '- Your Easypaisa transaction ID.',
    '- Your Easypaisa payment receipt or screenshot.',
    '',
    'You can simply reply to this message with your payment details.',
    '',
    `Thank you for shopping with ${storeName}.`,
  ].join('\n')
