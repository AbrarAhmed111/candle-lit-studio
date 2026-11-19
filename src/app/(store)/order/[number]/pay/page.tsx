'use client'

import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import EasypaisaPayment from '@/components/store/EasypaisaPayment'
import EasypaisaLogo from '@/components/store/EasypaisaLogo'
import { store } from '@/data/store'
import { localOrders, orderAccess, rememberOrderAccess } from '@/lib/orders'
import { isSupabaseConfigured } from '@/lib/supabase/config'
import { getPlacedOrder } from '@/lib/actions/store'
import { getMyOrders } from '@/lib/actions/account'
import { formatDate, formatPKR } from '@/lib/pricing'
import { canSendPayment, paymentStatusText } from '@/lib/payments'
import type { Order } from '@/types'

/*
 * The Easypaisa payment page of one order. Customers land here right after
 * checkout and can come back any time from the link in their order email.
 * It opens with the order's secret (the link, or this browser), or for the
 * signed-in customer who placed it. The order number alone opens nothing.
 */
export default function PaymentPage() {
  const { number } = useParams<{ number: string }>()
  const params = useSearchParams()
  const linkToken = params.get('t')
  const justPlaced = params.get('placed') === '1'
  const [order, setOrder] = useState<Order | null | undefined>(undefined)
  const [token, setToken] = useState<string | null>(null)

  const wanted = decodeURIComponent(number).toUpperCase()

  const load = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setOrder(localOrders().find(o => o.number === wanted) ?? null)
      return
    }
    const secret = linkToken ?? orderAccess(wanted)
    if (secret) {
      const result = await getPlacedOrder(wanted, secret)
      if (result.ok && result.data) {
        // Remember it, so this browser opens the page again without the link
        rememberOrderAccess(wanted, secret)
        setToken(secret)
        setOrder(result.data)
        return
      }
    }
    // A signed-in customer opening one of their own orders
    const mine = await getMyOrders()
    setOrder((mine.ok && mine.data.find(o => o.number === wanted)) || null)
  }, [linkToken, wanted])

  useEffect(() => {
    load()
  }, [load])

  if (order === undefined) {
    return <div className="page py-24 text-center text-umber">Loading your payment page…</div>
  }

  if (order === null) {
    return (
      <div className="page py-24 text-center">
        <h1 className="text-5xl italic">We need to check it is you</h1>
        <p className="mx-auto mt-4 max-w-md text-lg text-umber">
          Open this page from the link in your order email, or sign in to the account you ordered with. You can also
          find order {wanted} with the mobile number you used at checkout.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href={`/track-order?order=${encodeURIComponent(wanted)}`} className="btn-primary">
            Find my order
          </Link>
          <Link href="/signin" className="btn-outline">
            Sign in
          </Link>
        </div>
      </div>
    )
  }

  // Older cash on delivery orders have nothing to pay online
  if (order.paymentMethod !== 'Easypaisa') {
    return (
      <div className="page py-24 text-center">
        <h1 className="text-5xl italic">Nothing to pay online</h1>
        <p className="mx-auto mt-4 max-w-md text-lg text-umber">
          Order {order.number} is paid in cash on delivery. There is no Easypaisa payment for it.
        </p>
        <Link href={`/order/${order.number}${token ? `?t=${token}` : ''}`} className="btn-primary mt-8">
          View your order
        </Link>
      </div>
    )
  }

  const firstName = order.customer.name.split(' ')[0]
  const paying = canSendPayment(order) && order.paymentStatus !== 'Pending Verification'
  const heading =
    order.paymentStatus === 'Paid'
      ? `Thank you, ${firstName}. Your payment is verified.`
      : order.paymentStatus === 'Pending Verification'
        ? `Thank you, ${firstName}. We are verifying your payment.`
        : order.status === 'Cancelled'
          ? `Order ${order.number} was cancelled.`
          : 'Your order is placed. Now complete your Easypaisa payment.'

  return (
    <div className="page pt-8 lg:pt-12">
      <div className="bg-soot p-6 text-ivory sm:p-10">
        {(justPlaced || paying) && order.status !== 'Cancelled' && (
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-ember">Your order has been placed!</p>
        )}
        <h1 className="mt-3 max-w-3xl text-4xl italic sm:text-5xl">{heading}</h1>
        {paying && (
          <p className="mt-4 max-w-2xl text-wax/85">
            Thank you for shopping with {store.name}. Your order has been successfully received. To proceed with
            processing, please complete your payment through Easypaisa.
          </p>
        )}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold uppercase tracking-[0.18em] text-wax/80">Payment method:</span>
          <EasypaisaLogo height={26} chip />
        </div>
      </div>

      <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-[1fr_22rem] lg:gap-16">
        <div>
          <EasypaisaPayment order={order} token={token} onSubmitted={load} />
        </div>

        <aside aria-labelledby="summary-h" className="lg:sticky lg:top-36 lg:self-start">
          <div className="rounded-xl border border-hairline bg-linen p-5 sm:p-6">
            <h2 id="summary-h" className="text-2xl">
              Order summary
            </h2>
            <dl className="mt-4 space-y-3 text-[0.95rem]">
              <SummaryRow
                label="Order number"
                value={<span className="font-medium tabular-nums">{order.number}</span>}
              />
              <SummaryRow label="Name" value={order.customer.name} />
              <SummaryRow label="Placed" value={formatDate(order.placedAt)} />
              <SummaryRow
                label="Payment method"
                value={
                  <span className="inline-flex items-center gap-2">
                    <EasypaisaLogo height={18} decorative />
                    <span className="sr-only">Easypaisa</span>
                  </span>
                }
              />
              <SummaryRow
                label="Payment status"
                value={
                  <span className="font-medium">{paymentStatusText[order.paymentStatus] ?? order.paymentStatus}</span>
                }
              />
            </dl>
            <ul className="mt-5 divide-y divide-hairline border-y border-hairline">
              {order.lines.map(l => (
                <li
                  key={l.name + l.variant + (l.colour ?? '')}
                  className="flex items-baseline justify-between gap-3 py-3"
                >
                  <span className="min-w-0 text-sm">
                    <span className="font-medium">{l.name}</span>
                    <span className="block text-umber">
                      {l.variant}
                      {l.colour && `, ${l.colour}`}, qty {l.qty}
                    </span>
                  </span>
                  <span className="text-sm">{formatPKR(l.unitPrice * l.qty)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-4 space-y-1.5 text-sm">
              <SummaryRow label="Subtotal" value={formatPKR(order.subtotal)} />
              {order.couponDiscount > 0 && (
                <SummaryRow label={`Coupon ${order.couponCode}`} value={`− ${formatPKR(order.couponDiscount)}`} />
              )}
              <SummaryRow label="Delivery" value={order.shipping === 0 ? 'Free' : formatPKR(order.shipping)} />
            </dl>
            <div className="mt-3 flex items-baseline justify-between border-t border-espresso pt-3">
              <span className="font-medium">Order total</span>
              <span className="font-display text-2xl">{formatPKR(order.total)}</span>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href={`/order/${order.number}${token ? `?t=${token}` : ''}`}
              className="btn-outline min-h-11 px-5 text-sm"
            >
              Full order details
            </Link>
            <Link href="/shop" className="btn-outline min-h-11 px-5 text-sm">
              Keep shopping
            </Link>
          </div>
          <p className="mt-4 text-sm text-umber">
            Keep this page&apos;s link. You can come back to it from your order email at any time.
          </p>
        </aside>
      </div>
    </div>
  )
}

function SummaryRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-umber">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  )
}
