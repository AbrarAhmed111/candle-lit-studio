'use client'

import { useState } from 'react'
import { Tag, X } from 'lucide-react'
import type { CartLine } from '@/lib/pricing'
import { cleanCode } from '@/lib/coupons'
import { useAppDispatch, useAppSelector } from '@/store/store'
import { setCoupon } from '@/store/cart/CartSlice'
import { formatPKR } from '@/lib/pricing'
import { cartMessage, orderingNumber, productUrl } from '@/lib/whatsapp'
import { recordInquiry } from '@/lib/inquiries'
import { DeliveryNote, WhatsAppOrderButton, WhatsAppUnavailable } from './WhatsAppOrder'

/**
 * Continue with WhatsApp: one message with every line in the cart. Prices
 * come from the catalogue, never from what the browser saved. The cart is
 * kept, so the customer can come back and change it.
 */
export function CartWhatsAppButton({ lines, className }: { lines: CartLine[]; className?: string }) {
  const number = orderingNumber()
  const coupon = useAppSelector(s => s.cart.couponCode) ?? undefined
  const items = lines.reduce((n, l) => n + l.qty, 0)
  return (
    <>
      <WhatsAppOrderButton
        number={number}
        disabled={lines.length === 0}
        className={className}
        message={() =>
          cartMessage(
            lines.map(l => ({
              name: l.product.name,
              size: l.variant.label,
              colour: l.colour,
              qty: l.qty,
              unitPrice: l.unitPrice,
              url: productUrl(l.product.slug),
            })),
            number ?? '',
            coupon,
          )
        }
        onOpen={() => recordInquiry({ source: 'cart', productIds: [...new Set(lines.map(l => l.product.id))], items })}
      >
        Continue with WhatsApp
      </WhatsAppOrderButton>
      {number ? <DeliveryNote className="mt-3 text-center" /> : <WhatsAppUnavailable className="mt-3" />}
    </>
  )
}

/** Cart page summary: what the products come to. Delivery is agreed on WhatsApp. */
export default function CartSummary({ lines, children }: { lines: CartLine[]; children?: React.ReactNode }) {
  const items = lines.reduce((n, l) => n + l.qty, 0)
  const value = lines.reduce((s, l) => s + l.lineTotal, 0)
  const original = lines.reduce((s, l) => s + l.lineOriginal, 0)
  return (
    <div className="bg-wax/60 p-6 sm:p-8">
      <h2 className="text-2xl">Summary</h2>
      <dl className="mt-6 space-y-2.5 text-[0.95rem]">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-umber">Total items</dt>
          <dd>{items}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-umber">Delivery</dt>
          <dd className="text-right">Confirmed on WhatsApp</dd>
        </div>
      </dl>
      <div className="mt-5 flex items-baseline justify-between border-t border-espresso pt-5">
        <span className="font-medium">Product value</span>
        <span className="font-display text-3xl">{formatPKR(value)}</span>
      </div>
      {original > value && (
        <p className="mt-1 text-right text-sm text-sage">You save {formatPKR(original - value)} on these candles</p>
      )}
      <CouponCode />
      <div className="mt-6">
        <CartWhatsAppButton lines={lines} className="w-full" />
        {children}
      </div>
    </div>
  )
}

/**
 * A code the customer wants to use. It is only added to the WhatsApp message:
 * the team checks it against the coupon's rules and the customer's past orders
 * when they confirm, so nothing is discounted or promised here.
 */
function CouponCode() {
  const dispatch = useAppDispatch()
  const saved = useAppSelector(s => s.cart.couponCode)
  const [code, setCode] = useState('')

  if (saved) {
    return (
      <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-hairline bg-linen px-3.5 py-2.5 text-sm">
        <span className="flex items-center gap-2">
          <Tag size={15} className="text-caramel" aria-hidden />
          <span>
            <span className="font-semibold">{saved}</span> will be sent with your order.{' '}
            <span className="text-umber">We apply it if you are eligible.</span>
          </span>
        </span>
        <button
          type="button"
          onClick={() => dispatch(setCoupon(null))}
          aria-label={`Remove coupon ${saved}`}
          className="grid h-9 w-9 shrink-0 place-items-center hover:text-wine"
        >
          <X size={16} />
        </button>
      </div>
    )
  }
  return (
    <form
      className="mt-5"
      onSubmit={e => {
        e.preventDefault()
        const clean = cleanCode(code)
        if (clean.length >= 3) dispatch(setCoupon(clean))
        setCode('')
      }}
    >
      <label htmlFor="cart-coupon" className="field-label">
        Coupon code <span className="font-normal text-umber">(optional)</span>
      </label>
      <div className="flex gap-2">
        <input
          id="cart-coupon"
          value={code}
          onChange={e => setCode(cleanCode(e.target.value))}
          placeholder="WELCOME10"
          autoComplete="off"
          aria-describedby="cart-coupon-note"
          className="field"
        />
        <button type="submit" disabled={cleanCode(code).length < 3} className="btn-outline shrink-0 px-5">
          Add
        </button>
      </div>
      <p id="cart-coupon-note" className="mt-1.5 text-sm text-umber">
        We check it when we confirm your order on WhatsApp.
      </p>
    </form>
  )
}
