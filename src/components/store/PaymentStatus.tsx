'use client'

import { useSearchParams } from 'next/navigation'
import { orderAccess } from '@/lib/orders'
import EasypaisaPayment from './EasypaisaPayment'
import type { Order } from '@/types'

/**
 * The Easypaisa payment inside an order's details: where it stands and, until
 * it is verified, how to pay and send the transaction ID. Works on the
 * confirmation page (secret link), the account (signed in) and Track order
 * (mobile number).
 */
export default function PaymentStatus({ order, onSubmitted }: { order: Order; onSubmitted?: () => void }) {
  const token = useSearchParams().get('t')
  if (order.paymentMethod !== 'Easypaisa' || order.status === 'Cancelled') return null
  return (
    <div className="mt-6">
      <EasypaisaPayment order={order} token={token ?? orderAccess(order.number)} onSubmitted={onSubmitted} />
    </div>
  )
}
