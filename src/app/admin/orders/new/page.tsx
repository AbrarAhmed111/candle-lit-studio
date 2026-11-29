'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { FormEvent, useState } from 'react'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAdmin } from '@/components/admin/AdminData'
import { card, done, Loading } from '@/components/admin/ui'
import { cities } from '@/data/store'
import { formatPKR, normalisePkMobile, salePrice } from '@/lib/pricing'
import { checkOrderCoupon, cleanCode } from '@/lib/coupons'
import { matchParsedItems, parseOrderMessage } from '@/lib/whatsapp'

type Line = { key: number; variantId: string; qty: string }

/** Enter an order agreed with a customer on WhatsApp (or by phone). */
export default function NewOrderPage() {
  const router = useRouter()
  const { orders, products, coupons, settings, addOrder, shippingRates } = useAdmin()
  const [customer, setCustomer] = useState({
    name: '',
    phone: '',
    email: '',
    city: cities[0],
    area: '',
    address: '',
    notes: '',
  })
  const [lines, setLines] = useState<Line[]>([{ key: 1, variantId: '', qty: '1' }])
  const [code, setCode] = useState('')
  // The delivery charge agreed in the chat. Empty uses the fee from Settings.
  const [delivery, setDelivery] = useState('')
  const [pasted, setPasted] = useState('')
  const [pasteNote, setPasteNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  if (!orders) return <Loading />

  // Every size that can be sold right now, once per colour for products that come in colours
  const options = products
    .filter(p => p.active)
    .flatMap(p =>
      p.variants.flatMap(v =>
        (p.colours?.length ? p.colours.map(c => c.name) : [undefined]).map(colour => ({
          id: colour ? `${v.id}|${colour}` : v.id,
          product: p,
          variant: v,
          colour,
          price: salePrice(p, v),
          text: `${p.name}, ${v.label}${colour ? `, ${colour}` : ''}`,
        })),
      ),
    )
  const find = (id: string) => options.find(o => o.id === id)

  const picked = lines
    .map(l => ({ ...l, option: find(l.variantId), count: Number(l.qty) }))
    .filter(l => l.option && Number.isInteger(l.count) && l.count > 0)
  const subtotal = picked.reduce((sum, l) => sum + l.option!.price * l.count, 0)

  // Same rules the database applies when the order is saved
  const phoneTyped = normalisePkMobile(customer.phone) ?? customer.phone
  const check = code
    ? checkOrderCoupon(code, coupons, {
        lines: picked.map(l => ({
          productId: l.option!.product.id,
          categories: l.option!.product.categories,
          lineTotal: l.option!.price * l.count,
        })),
        phone: phoneTyped,
        email: customer.email,
        history: orders,
      })
    : null
  const couponProblem = check && !check.ok ? check.message : ''
  const usable = check?.ok ? check : undefined
  const couponDiscount = usable?.discount ?? 0
  // City delivery rules from Settings (Quetta has its own fee), else the standard fee
  const city = customer.city.toLowerCase()
  const area = customer.area.trim().toLowerCase()
  const rates = shippingRates.filter(r => r.active && r.city.toLowerCase() === city)
  const rule = rates.find(r => r.area && r.area.toLowerCase() === area) ?? rates.find(r => !r.area)
  const freeOver = rule?.freeOver ?? settings.freeShippingOver
  const freeDelivery = usable?.freeShipping || (freeOver > 0 && subtotal - couponDiscount >= freeOver)
  const suggested = picked.length === 0 || freeDelivery ? 0 : (rule?.fee ?? settings.shippingFee)
  const agreed = delivery.trim() === '' ? null : Number(delivery)
  // A free-delivery coupon always wins over a typed charge
  const shipping = usable?.freeShipping ? 0 : (agreed ?? suggested)
  const total = subtotal - couponDiscount + shipping

  const bind = (key: keyof typeof customer) => ({
    id: `o-${key}`,
    value: customer[key],
    'aria-invalid': !!errors[key],
    className: 'field',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setCustomer(c => ({ ...c, [key]: e.target.value }))
      setErrors(er => ({ ...er, [key]: '' }))
    },
  })

  const setLine = (key: number, patch: Partial<Line>) => {
    setLines(list => list.map(l => (l.key === key ? { ...l, ...patch } : l)))
    setErrors(er => ({ ...er, lines: '' }))
  }

  /** Fills the candles (and the coupon) from the message the customer sent */
  const fillFromMessage = () => {
    const parsed = parseOrderMessage(pasted)
    if (!parsed.items.length) {
      setPasteNote('No candles found. Paste the whole message the customer sent from the website.')
      return
    }
    const { matched, missing } = matchParsedItems(
      parsed.items,
      products.filter(p => p.active),
    )
    if (matched.length) {
      setLines(
        matched.map((m, i) => ({
          key: Date.now() + i,
          variantId: m.colour ? `${m.variantId}|${m.colour}` : m.variantId,
          qty: String(m.qty),
        })),
      )
    }
    if (parsed.coupon) setCode(parsed.coupon)
    setErrors(er => ({ ...er, lines: '', coupon: '' }))
    setPasteNote(
      [
        `${matched.length} of ${parsed.items.length} ${parsed.items.length === 1 ? 'candle' : 'candles'} filled in`,
        parsed.coupon && `coupon ${parsed.coupon} entered, check it below`,
        missing.length && `not found: ${missing.join(', ')}. Add ${missing.length === 1 ? 'it' : 'them'} by hand`,
      ]
        .filter(Boolean)
        .join('; ') + '.',
    )
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const found: Record<string, string> = {}
    const phone = normalisePkMobile(customer.phone)
    if (customer.name.trim().length < 3) found.name = 'Enter the customer’s full name.'
    if (!phone) found.phone = 'Enter a Pakistani mobile number like 0300 1234567.'
    if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email))
      found.email = 'Enter an email address like name@example.com, or leave it empty.'
    if (customer.address.trim().length < 5) found.address = 'Enter the house or flat number and street.'
    if (customer.area.trim().length < 2) found.area = 'Enter the area, sector or town.'

    if (lines.some(l => !l.variantId)) found.lines = 'Choose a candle for every line, or remove the empty line.'
    else if (lines.some(l => !Number.isInteger(Number(l.qty)) || Number(l.qty) < 1))
      found.lines = 'Enter each quantity as a whole number, 1 or more.'
    else if (new Set(lines.map(l => l.variantId)).size < lines.length)
      found.lines = 'The same candle, size and colour is listed twice. Raise the quantity on one line instead.'
    else {
      const short = picked.find(l => l.count > l.option!.variant.stock)
      if (short)
        found.lines = `Only ${short.option!.variant.stock} of ${short.option!.text} in stock. Lower the quantity.`
    }
    if (couponProblem) found.coupon = couponProblem
    if (agreed !== null && (!Number.isInteger(agreed) || agreed < 0 || agreed > 100000))
      found.delivery = 'Enter the delivery charge in whole rupees, or leave it empty.'

    setErrors(found)
    if (Object.keys(found).length > 0) {
      toast.error('Fix the highlighted fields, then save again.')
      return
    }

    const taken = orders.map(o => Number(o.number.replace('CND-', ''))).filter(Number.isFinite)
    const number = `CND-${Math.max(1031, ...taken) + 1}`
    const now = new Date().toISOString()
    setSaving(true)
    const result = await addOrder({
      number,
      placedAt: now,
      // The owner has already spoken to the customer
      status: 'Confirmed',
      customer: {
        name: customer.name.trim(),
        phone: phone!,
        email: customer.email.trim() || undefined,
        city: customer.city,
        area: customer.area.trim(),
        address: customer.address.trim(),
        notes: customer.notes.trim() || undefined,
      },
      lines: picked.map(l => ({
        productId: l.option!.product.id,
        variantId: l.option!.variant.id,
        name: l.option!.product.name,
        variant: l.option!.variant.label,
        colour: l.option!.colour,
        qty: l.count,
        unitPrice: l.option!.price,
        originalPrice: l.option!.variant.price,
      })),
      // The database prices the order and works the coupon out again; these are for display
      subtotal,
      couponCode: usable?.code,
      couponDiscount,
      shipping,
      total,
      // Payment is agreed with the customer on WhatsApp, not taken online
      paymentMethod: 'WhatsApp',
      paymentStatus: 'Pending Collection',
      history: [{ at: now, text: 'Order entered by hand in the dashboard, already confirmed with the customer' }],
      notes: [],
    })
    setSaving(false)
    if (!result.ok) {
      // For example the coupon was used up or the customer had ordered before
      setErrors(er => ({ ...er, form: result.error }))
      toast.error(result.error)
      return
    }
    done(`${number} created for ${customer.name.trim()}`)
    router.push(`/admin/orders/${number}`)
  }

  const section = `${card} p-5 sm:p-6`

  return (
    <form onSubmit={submit} noValidate>
      <Link
        href="/admin/orders"
        className="inline-flex min-h-11 items-center gap-2 text-sm text-umber hover:text-caramel"
      >
        <ArrowLeft size={16} /> All orders
      </Link>
      <h1 className="mt-2 text-4xl lg:text-5xl">New order</h1>
      <p className="mt-2 text-umber">
        For orders agreed with a customer on WhatsApp or by phone. It starts as confirmed.
      </p>

      <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <section className={section} aria-labelledby="paste-h">
            <h2 id="paste-h" className="text-2xl">
              Paste the WhatsApp message <span className="font-sans text-base font-normal text-umber">(optional)</span>
            </h2>
            <p className="mt-1 text-sm text-umber">
              Copy the order message the customer sent from the website and paste it here. The candles, sizes, colours,
              quantities and any coupon are filled in for you. Prices always come from your catalogue.
            </p>
            <textarea
              aria-label="WhatsApp message"
              value={pasted}
              onChange={e => {
                setPasted(e.target.value)
                setPasteNote('')
              }}
              rows={4}
              className="field mt-3 min-h-28"
            />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={fillFromMessage}
                disabled={!pasted.trim()}
                className="btn-outline min-h-11 px-5 text-sm"
              >
                Fill in from message
              </button>
              {pasteNote && (
                <p role="status" className="text-sm text-umber">
                  {pasteNote}
                </p>
              )}
            </div>
          </section>

          <section className={section} aria-labelledby="items-h">
            <div className="flex items-center justify-between gap-3">
              <h2 id="items-h" className="text-2xl">
                Candles
              </h2>
              <button
                type="button"
                onClick={() => setLines(list => [...list, { key: Date.now(), variantId: '', qty: '1' }])}
                className="btn-outline min-h-11 px-4 text-sm"
              >
                <Plus size={16} /> Add line
              </button>
            </div>
            <div className="mt-5 space-y-3">
              {lines.map((l, i) => {
                const option = find(l.variantId)
                return (
                  <div key={l.key} className="grid grid-cols-[1fr_5rem_auto] items-end gap-3 rounded-xl bg-wax/40 p-3">
                    <label className="text-sm text-umber">
                      Candle and size
                      <select
                        value={l.variantId}
                        onChange={e => setLine(l.key, { variantId: e.target.value })}
                        className="field mt-1"
                      >
                        <option value="">Choose a candle</option>
                        {options.map(o => (
                          <option key={o.id} value={o.id} disabled={o.variant.stock === 0}>
                            {o.text}, {formatPKR(o.price)}
                            {o.variant.stock === 0 ? ' (out of stock)' : ` (${o.variant.stock} left)`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-sm text-umber">
                      Qty
                      <input
                        inputMode="numeric"
                        value={l.qty}
                        onChange={e => setLine(l.key, { qty: e.target.value })}
                        className="field mt-1"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setLines(list => list.filter(x => x.key !== l.key))}
                      disabled={lines.length === 1}
                      aria-label={`Remove line ${i + 1}${option ? `, ${option.text}` : ''}`}
                      className="grid h-12 w-12 place-items-center rounded-xl text-wine hover:bg-wine/10 disabled:opacity-30"
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                )
              })}
            </div>
            {errors.lines && (
              <p role="alert" className="field-error">
                {errors.lines}
              </p>
            )}
          </section>

          <section className={section} aria-labelledby="cust-h">
            <h2 id="cust-h" className="text-2xl">
              Customer and delivery
            </h2>
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="o-name" label="Full name" error={errors.name}>
                <input {...bind('name')} autoComplete="off" />
              </Field>
              <Field id="o-phone" label="Mobile number" error={errors.phone}>
                <input {...bind('phone')} type="tel" inputMode="tel" autoComplete="off" />
              </Field>
              <Field id="o-email" label="Email, optional" error={errors.email}>
                <input {...bind('email')} type="email" autoComplete="off" />
              </Field>
              <Field id="o-city" label="City">
                <select {...bind('city')}>
                  {cities.map(c => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <div className="sm:col-span-2">
                <Field id="o-address" label="House or flat, street" error={errors.address}>
                  <input {...bind('address')} autoComplete="off" />
                </Field>
              </div>
              <Field id="o-area" label="Area, sector or town" error={errors.area}>
                <input {...bind('area')} autoComplete="off" />
              </Field>
              <Field id="o-notes" label="Delivery note, optional">
                <input {...bind('notes')} autoComplete="off" />
              </Field>
            </div>
          </section>
        </div>

        <section className={`${section} self-start xl:sticky xl:top-6`} aria-labelledby="sum-h">
          <h2 id="sum-h" className="text-2xl">
            Summary
          </h2>
          <label htmlFor="o-coupon" className="field-label mt-5">
            Coupon the customer mentioned, optional
          </label>
          <input
            id="o-coupon"
            value={code}
            onChange={e => {
              setCode(cleanCode(e.target.value))
              setErrors(er => ({ ...er, coupon: '', form: '' }))
            }}
            placeholder="WELCOME10"
            autoComplete="off"
            aria-invalid={!!couponProblem}
            aria-describedby="o-coupon-note"
            className="field"
          />
          <p id="o-coupon-note" className={couponProblem ? 'field-error' : 'mt-1.5 text-sm text-umber'}>
            {couponProblem ||
              (usable
                ? usable.freeShipping
                  ? `${usable.code} gives free delivery.`
                  : `${usable.code} takes ${formatPKR(usable.discount)} off.`
                : 'Checked against its limits, dates and this customer’s past orders. Enter the phone number first.')}
          </p>

          <label htmlFor="o-delivery" className="field-label mt-5">
            Delivery charge agreed (Rs.)
          </label>
          <input
            id="o-delivery"
            inputMode="numeric"
            value={usable?.freeShipping ? '0' : delivery}
            disabled={usable?.freeShipping}
            placeholder={String(suggested)}
            onChange={e => {
              setDelivery(e.target.value.replace(/[^\d]/g, ''))
              setErrors(er => ({ ...er, delivery: '' }))
            }}
            aria-invalid={!!errors.delivery}
            className="field"
          />
          <p className={errors.delivery ? 'field-error' : 'mt-1.5 text-sm text-umber'}>
            {errors.delivery || 'Leave empty to use the fee from Settings for this city.'}
          </p>

          <p className="mt-5 text-sm text-umber">
            Enter the order once you have agreed it with the customer on WhatsApp. It is not added to Finance on its
            own.
          </p>

          <dl className="mt-6 space-y-2">
            <Row label="Subtotal" value={formatPKR(subtotal)} />
            {couponDiscount > 0 && <Row label={`Coupon ${usable!.code}`} value={`− ${formatPKR(couponDiscount)}`} />}
            <Row
              label="Delivery"
              value={picked.length === 0 ? 'Add a candle' : shipping === 0 ? 'Free' : formatPKR(shipping)}
            />
            <div className="flex items-baseline justify-between border-t border-espresso pt-3">
              <dt className="font-medium">Total agreed</dt>
              <dd className="font-display text-3xl">{formatPKR(total)}</dd>
            </div>
          </dl>
          {errors.form && (
            <p role="alert" className="field-error mt-4">
              {errors.form}
            </p>
          )}
          <button type="submit" disabled={saving} className="btn-primary mt-6 w-full">
            {saving ? 'Saving…' : 'Create order'}
          </button>
        </section>
      </div>
    </form>
  )
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string
  label: string
  error?: string
  children: React.ReactNode
}) {
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children}
      {error && <p className="field-error">{error}</p>}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-umber">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}
