'use client'

import { FormEvent, useEffect, useId, useRef, useState } from 'react'
import clsx from 'clsx'
import { Check, CheckCircle2, Clock, Copy, ImageUp, LoaderCircle, TriangleAlert } from 'lucide-react'
import { FaWhatsapp } from 'react-icons/fa'
import toast from 'react-hot-toast'
import EasypaisaLogo from './EasypaisaLogo'
import { store } from '@/data/store'
import { formatDate, formatPKR } from '@/lib/pricing'
import {
  PROOF_MAX_BYTES,
  PROOF_TYPES,
  canSendPayment,
  cleanReference,
  customerPaymentStage,
  paymentNeeded,
  receiptMessage,
  validReference,
  whatsappLink,
} from '@/lib/payments'
import { isSupabaseConfigured } from '@/lib/supabase/config'
import { logPaymentActivity, submitPayment } from '@/lib/actions/store'
import { localOrders } from '@/lib/orders'
import type { Order } from '@/types'

/** Puts the screenshot in private storage and returns its path. Only the team can open it. */
async function uploadProof(file: File): Promise<string> {
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `checkout/${crypto.randomUUID()}.${ext}`
  if (!isSupabaseConfigured) return path
  // The Supabase client loads only when a screenshot is uploaded, keeping the page light
  const { createClient } = await import('@/lib/supabase/client')
  const { error } = await createClient().storage.from('payment-proofs').upload(path, file, { contentType: file.type })
  if (error) throw error
  return path
}

/** Demo mode (no database): the order lives in this browser */
function saveLocalPayment(number: string, reference: string) {
  try {
    const all = localOrders().map(o =>
      o.number === number
        ? {
            ...o,
            paymentStatus: 'Pending Verification' as const,
            payment: { ...o.payment, reference, submittedAt: new Date().toISOString(), rejectionReason: undefined },
          }
        : o,
    )
    window.localStorage.setItem('cls_orders', JSON.stringify(all))
  } catch {
    // ignore
  }
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Copy failed. Select the text and copy it.')
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      className="btn-outline min-h-11 shrink-0 px-4 text-sm"
    >
      {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

const toneStyle = {
  action: 'border-caramel/50 bg-ember/10',
  waiting: 'border-hairline bg-linen',
  done: 'border-sage/40 bg-sage/10',
  problem: 'border-wine/30 bg-wine/5',
}
const toneIcon = {
  action: <Clock size={22} className="mt-0.5 shrink-0 text-caramel" />,
  waiting: <Clock size={22} className="mt-0.5 shrink-0 text-toffee" />,
  done: <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-sage" />,
  problem: <TriangleAlert size={22} className="mt-0.5 shrink-0 text-wine" />,
}

/** Where the Easypaisa payment stands, in the same words everywhere */
export function PaymentStageCard({ order, className }: { order: Order; className?: string }) {
  const stage = customerPaymentStage[order.paymentStatus]
  if (order.paymentMethod !== 'Easypaisa' || !stage) return null
  return (
    <div
      role="status"
      className={clsx('flex items-start gap-3 rounded-xl border p-4', toneStyle[stage.tone], className)}
    >
      {toneIcon[stage.tone]}
      <div className="min-w-0">
        <p className="font-medium">{stage.title}</p>
        <p className="mt-0.5 text-[0.95rem] text-umber">{stage.text}</p>
        {order.paymentStatus === 'Payment Rejected' && order.payment?.rejectionReason && (
          <p className="mt-2 text-[0.95rem] text-wine">Reason: {order.payment.rejectionReason}</p>
        )}
        {order.payment?.reference && order.paymentStatus !== 'Awaiting Payment' && (
          <p className="mt-2 text-sm text-umber">
            Transaction ID <span className="font-medium tabular-nums text-espresso">{order.payment.reference}</span>
            {order.payment.submittedAt && `, sent ${formatDate(order.payment.submittedAt)}`}
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * The Easypaisa payment for a placed order: who to pay and how much, then the
 * transaction ID and an optional screenshot, or the receipt on WhatsApp.
 * Used on the payment page, the order page, the account and Track order.
 */
export default function EasypaisaPayment({
  order,
  token,
  onSubmitted,
  showStage = true,
}: {
  order: Order
  /** The order's secret from the link, when there is one */
  token?: string | null
  /** Called after the details were saved, so the page can load the new status */
  onSubmitted?: () => void
  showStage?: boolean
}) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [reference, setReference] = useState('')
  const [referenceError, setReferenceError] = useState('')
  const [proof, setProof] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState<string | null>(null)
  const logged = useRef(false)

  const access = { number: order.number, phone: order.customer.phone, token }
  const needed = paymentNeeded(order)
  const open = canSendPayment(order) && (needed || editing) && state !== 'sent'
  const ready = Boolean(store.easypaisaNumber)

  useEffect(() => {
    if (!needed || logged.current) return
    logged.current = true
    logPaymentActivity({ ...access, kind: 'instructions_viewed' })
    // Log once per visit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed])

  if (order.paymentMethod !== 'Easypaisa' || order.status === 'Cancelled') return null

  const pick = async (file: File | undefined) => {
    if (!file) return
    setUploadError('')
    if (!PROOF_TYPES.includes(file.type) || file.size > PROOF_MAX_BYTES) {
      setUploadError('Use a JPG, PNG or WebP picture under 5 MB.')
      return
    }
    setUploading(true)
    setProof(null)
    try {
      setProof(await uploadProof(file))
      setFileName(file.name)
    } catch {
      setUploadError('The screenshot could not be uploaded. Check your internet and try again, or send it on WhatsApp.')
    } finally {
      setUploading(false)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (state === 'sending' || uploading) return
    if (!validReference(reference)) {
      setReferenceError(
        'Enter the transaction ID (TID) from your Easypaisa receipt. It has 6 to 30 letters or numbers.',
      )
      document.getElementById(`${id}-ref`)?.focus()
      return
    }
    setState('sending')
    setError(null)
    if (!isSupabaseConfigured) {
      saveLocalPayment(order.number, cleanReference(reference))
      setState('sent')
      onSubmitted?.()
      return
    }
    const result = await submitPayment({ ...access, reference, proof })
    if (!result.ok) {
      setState('idle')
      setError(result.error)
      return
    }
    setState('sent')
    setEditing(false)
    onSubmitted?.()
  }

  const receiptHref = whatsappLink(store.whatsapp, receiptMessage(store.name, order))
  const whatsappBox = (
    <div className="rounded-xl border border-hairline bg-ivory/60 p-4 sm:p-5">
      <p className="font-medium">Already paid? Send your receipt through WhatsApp.</p>
      <p className="mt-1 text-[0.95rem] text-umber">
        WhatsApp opens with your order number, name and amount filled in. Attach your Easypaisa receipt, then press
        send. Opening WhatsApp does not send anything by itself.
      </p>
      <a
        href={receiptHref}
        target="_blank"
        rel="noreferrer"
        onClick={() => logPaymentActivity({ ...access, kind: 'whatsapp_receipt_opened' })}
        className="btn mt-3 min-h-11 bg-[#1F8A4C] px-5 text-white before:bg-espresso"
      >
        <FaWhatsapp size={18} /> Send Receipt on WhatsApp
      </a>
    </div>
  )

  return (
    <div className="space-y-5">
      {state === 'sent' ? (
        <div role="status" className={clsx('flex items-start gap-3 rounded-xl border p-4', toneStyle.done)}>
          {toneIcon.done}
          <div>
            <p className="font-medium">Payment details submitted</p>
            <p className="mt-0.5 text-[0.95rem] text-umber">
              Your payment details have been submitted successfully. Our team will verify your Easypaisa payment and
              update your order status shortly.
            </p>
          </div>
        </div>
      ) : (
        showStage && <PaymentStageCard order={order} />
      )}

      {order.paymentStatus === 'Pending Verification' && !editing && state !== 'sent' && canSendPayment(order) && (
        <button type="button" onClick={() => setEditing(true)} className="link text-sm">
          Need to correct your transaction ID or add a screenshot?
        </button>
      )}

      {open &&
        (!ready ? (
          <p role="alert" className="rounded-xl border border-wine/30 bg-wine/5 p-4 text-wine">
            Our Easypaisa details are being updated. Please call or WhatsApp us on {store.phone} and we will share them
            with you.
          </p>
        ) : (
          <>
            <section aria-labelledby={`${id}-h`} className="rounded-xl border border-espresso bg-linen p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id={`${id}-h`} className="text-2xl">
                  Easypaisa Payment Instructions
                </h3>
                <EasypaisaLogo height={26} />
              </div>
              <p className="mt-2 text-[0.95rem] text-umber">
                Please transfer the exact order amount to the account below and submit your transaction details for
                verification.
              </p>

              <dl className="mt-4 divide-y divide-hairline border-y border-hairline">
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <dt className="text-sm text-umber">Account title</dt>
                    <dd className="text-lg font-medium">{store.easypaisaName || store.name}</dd>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <dt className="text-sm text-umber">Easypaisa account number</dt>
                    <dd className="text-xl font-medium tabular-nums tracking-wide">{store.easypaisaNumber}</dd>
                  </div>
                  <CopyButton value={store.easypaisaNumber} label="account number" />
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <dt className="text-sm text-umber">Exact amount to send, delivery included</dt>
                    <dd className="font-display text-3xl">{formatPKR(order.total)}</dd>
                  </div>
                  <CopyButton value={String(order.total)} label="amount" />
                </div>
              </dl>

              <ol className="mt-5 space-y-2.5 text-[0.95rem]">
                {[
                  'Open your Easypaisa app.',
                  `Send exactly ${formatPKR(order.total)} to the ${store.name} Easypaisa account above.`,
                  'Return to this page.',
                  'Enter your Easypaisa transaction ID below.',
                  'Upload your payment receipt, or send it through WhatsApp.',
                  'Our team will verify your payment and confirm your order.',
                ].map((step, i) => (
                  <li key={step} className="flex gap-3">
                    <span
                      aria-hidden
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-espresso text-xs font-semibold text-ivory"
                    >
                      {i + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </section>

            <form
              onSubmit={submit}
              noValidate
              aria-labelledby={`${id}-form-h`}
              className="rounded-xl border border-hairline bg-linen p-5 sm:p-6"
            >
              <h3 id={`${id}-form-h`} className="text-2xl">
                Submit your payment details
              </h3>
              <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${id}-ref`} className="field-label">
                    Easypaisa transaction ID (TID)
                  </label>
                  <input
                    id={`${id}-ref`}
                    name="reference"
                    value={reference}
                    onChange={e => {
                      setReference(e.target.value)
                      setReferenceError('')
                    }}
                    maxLength={40}
                    autoComplete="off"
                    placeholder="For example 41234567890"
                    aria-invalid={!!referenceError}
                    aria-describedby={`${id}-ref-help`}
                    className="field"
                  />
                  <p id={`${id}-ref-help`} className={referenceError ? 'field-error' : 'mt-1.5 text-sm text-umber'}>
                    {referenceError || 'It is on the payment receipt in your Easypaisa app.'}
                  </p>
                </div>
                <div>
                  <span className="field-label" id={`${id}-shot-label`}>
                    Payment screenshot <span className="font-normal text-umber">(optional)</span>
                  </span>
                  <label
                    htmlFor={`${id}-shot`}
                    className="field flex cursor-pointer items-center gap-2 overflow-hidden text-umber hover:border-espresso"
                  >
                    {uploading ? <LoaderCircle size={17} className="animate-spin" /> : <ImageUp size={17} />}
                    <span className="truncate">
                      {uploading ? 'Uploading…' : proof ? fileName || 'Screenshot added' : 'Choose a picture'}
                    </span>
                  </label>
                  <input
                    id={`${id}-shot`}
                    name="proof"
                    type="file"
                    accept={PROOF_TYPES.join(',')}
                    onChange={e => pick(e.target.files?.[0])}
                    aria-labelledby={`${id}-shot-label`}
                    aria-invalid={!!uploadError}
                    className="sr-only"
                  />
                  <p className={uploadError ? 'field-error' : 'mt-1.5 text-sm text-umber'}>
                    {uploadError ||
                      (proof
                        ? 'Added. Choose again to replace it.'
                        : 'JPG, PNG or WebP, up to 5 MB. Only our team sees it.')}
                  </p>
                </div>
              </div>
              {error && (
                <p role="alert" className="mt-4 rounded-xl border border-wine/30 bg-wine/5 p-3 text-sm text-wine">
                  {error}
                </p>
              )}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button type="submit" disabled={state === 'sending' || uploading} className="btn-primary">
                  {state === 'sending' ? 'Submitting…' : 'Submit Payment Details'}
                </button>
                {editing && (
                  <button type="button" onClick={() => setEditing(false)} className="btn-outline">
                    Keep what I sent
                  </button>
                )}
              </div>
            </form>
          </>
        ))}

      {canSendPayment(order) && state !== 'sent' && ready && whatsappBox}
    </div>
  )
}
