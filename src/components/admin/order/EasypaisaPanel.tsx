'use client'

import { FormEvent, useCallback, useEffect, useState } from 'react'
import { ExternalLink, ImageIcon, Mail, ReceiptText } from 'lucide-react'
import { FaWhatsapp } from 'react-icons/fa'
import toast from 'react-hot-toast'
import { useAdmin } from '../AdminData'
import { card, dateTime, done, PaymentBadge } from '../ui'
import { Field } from './parts'
import EasypaisaLogo from '@/components/store/EasypaisaLogo'
import {
  adminEmailPaymentReminder,
  adminLogWhatsAppReminder,
  adminPaymentProof,
  adminPaymentRecord,
  adminRecordPayment,
  type PaymentRecord,
} from '@/lib/actions/admin'
import { formatPKR } from '@/lib/pricing'
import { reminderMessage, validReference, whatsappLink, whatsappNumber } from '@/lib/payments'
import type { AdminOrder } from '@/data/admin'

// Ready-made reasons, so a rejection takes one tap
const reasons = [
  'We have not received this payment in our Easypaisa account.',
  'The amount received is less than the order total.',
  'The transaction ID does not match the screenshot.',
  'The screenshot is not clear enough to read.',
]

const help: Record<string, string> = {
  'Awaiting Payment':
    'The customer has not sent payment details yet. If it has been a while, ask them on WhatsApp or by email.',
  'Pending Verification':
    'Open your Easypaisa app and look for this transaction ID and amount. A screenshot alone is not proof: approve only once you see the money in your account.',
  'Verification Required':
    'You asked the customer for more details. Their answer appears here, or record what they send you on WhatsApp.',
  Paid: 'The payment reached your account and the order is confirmed. Prepare it as usual.',
  'Payment Rejected': 'The customer was emailed the reason and can send new details from their payment page.',
}

/** Each payment step, in words for the history */
const eventText: Record<string, string> = {
  order_created: 'Order placed, waiting for payment',
  instructions_viewed: 'Customer opened the payment page',
  details_submitted: 'Customer submitted payment details',
  details_resubmitted: 'Customer sent new payment details',
  screenshot_uploaded: 'Customer uploaded a screenshot',
  whatsapp_receipt_opened: 'Customer opened the WhatsApp receipt link (not proof a receipt was sent)',
  details_recorded: 'Details from WhatsApp recorded by the team',
  whatsapp_link_opened: 'WhatsApp reminder opened (sending is done in WhatsApp)',
  email_reminder_sent: 'Email reminder sent',
  email_reminder_failed: 'Email reminder failed',
  details_requested: 'More payment details requested',
  payment_rejected: 'Payment rejected',
  payment_approved: 'Payment verified',
  order_confirmed: 'Order confirmed',
}

const submissionTone: Record<string, string> = {
  Submitted: 'text-toffee',
  Replaced: 'text-umber',
  Approved: 'text-sage',
  Rejected: 'text-wine',
}

/** Easypaisa: check the transfer against your account, then approve or reject it */
export default function EasypaisaPanel({ order }: { order: AdminOrder }) {
  const { reviewPayment, live, settings, refresh } = useAdmin()
  const [shots, setShots] = useState<Record<string, string>>({})
  const [shotError, setShotError] = useState('')
  const [loadingShot, setLoadingShot] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [recording, setRecording] = useState(false)
  const [recordRef, setRecordRef] = useState('')
  const [recordNote, setRecordNote] = useState('')
  const [recordError, setRecordError] = useState('')
  const [busy, setBusy] = useState<'email' | 'record' | null>(null)
  const [record, setRecord] = useState<PaymentRecord | null>(null)
  const closed = ['Dispatched', 'Delivered', 'Failed Delivery', 'Returned', 'Cancelled'].includes(order.status)
  const open = !closed && order.paymentStatus !== 'Paid'

  const loadRecord = useCallback(async () => {
    if (!live) return
    const result = await adminPaymentRecord(order.number)
    if (result.ok) setRecord(result.data)
  }, [live, order.number])

  // Reload the history whenever the payment changes (here, or from the customer's side)
  useEffect(() => {
    const timer = setTimeout(loadRecord, 600)
    return () => clearTimeout(timer)
  }, [loadRecord, order.paymentStatus, order.payment?.reference, order.payment?.submittedAt, order.status])

  const openShot = async (path?: string) => {
    setShotError('')
    if (!path || !live) return setShotError('There is no screenshot for this order.')
    setLoadingShot(path)
    const result = await adminPaymentProof(path)
    setLoadingShot(null)
    if (!result.ok) return setShotError(result.error)
    setShots(s => ({ ...s, [path]: result.data }))
  }

  const approve = () => {
    reviewPayment(order.number, true)
    done(
      order.status === 'Pending Confirmation'
        ? `${order.number}: payment verified, order confirmed`
        : `${order.number}: payment verified`,
    )
  }

  const reject = (e: FormEvent) => {
    e.preventDefault()
    if (reason.trim().length < 5) return setError('Tell the customer what went wrong, so they can fix it.')
    reviewPayment(order.number, false, reason.trim())
    done(`${order.number}: payment rejected, customer told why`)
    setRejecting(false)
    setReason('')
  }

  const remindWhatsApp = () => {
    // Opening WhatsApp is all this records: the team member still presses send
    if (live)
      adminLogWhatsAppReminder(order.number).then(r => {
        if (!r.ok) toast.error(r.error)
        else refresh()
      })
  }

  const remindEmail = async () => {
    if (!order.customer.email) return toast.error('This customer gave no email address.')
    if (!live) return toast.error('Emails are sent only when the store is connected to its database.')
    setBusy('email')
    const result = await adminEmailPaymentReminder(order.number)
    setBusy(null)
    if (!result.ok) {
      toast.error(result.error)
    } else {
      done(`Payment reminder emailed to ${order.customer.email}`)
      refresh()
    }
    loadRecord()
  }

  const recordPayment = async (e: FormEvent) => {
    e.preventDefault()
    if (!validReference(recordRef)) return setRecordError('Enter the transaction ID: 6 to 30 letters or numbers.')
    if (!live) return setRecordError('Recording needs the store to be connected to its database.')
    setBusy('record')
    const result = await adminRecordPayment(order.number, recordRef, recordNote)
    setBusy(null)
    if (!result.ok) return setRecordError(result.error)
    done(`${order.number}: transaction ID recorded. Verify it against your account next.`)
    setRecording(false)
    setRecordRef('')
    setRecordNote('')
    refresh()
  }

  const shotView = (path: string) =>
    shots[path] ? (
      <a href={shots[path]} target="_blank" rel="noreferrer" className="block w-fit">
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived private link */}
        <img
          src={shots[path]}
          alt={`Payment screenshot for ${order.number}`}
          className="max-h-96 rounded-xl border border-hairline"
        />
        <span className="mt-1 inline-flex items-center gap-1 text-sm text-umber">
          Open full size <ExternalLink size={13} />
        </span>
      </a>
    ) : (
      <button
        type="button"
        onClick={() => openShot(path)}
        disabled={loadingShot === path}
        className="btn-outline min-h-10 px-4 text-sm"
      >
        <ImageIcon size={16} /> {loadingShot === path ? 'Opening…' : 'View payment screenshot'}
      </button>
    )

  const whatsappHref = whatsappLink(whatsappNumber(order.customer.phone), reminderMessage(settings.name, order))
  const history = record?.events ?? []
  const submissions = record?.submissions ?? []

  return (
    <section className={`${card} p-5 sm:p-6`} aria-labelledby="pay-h">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="pay-h" className="flex items-center gap-3 text-2xl">
          <EasypaisaLogo height={24} decorative /> <span>payment</span>
          <span className="sr-only">Easypaisa</span>
        </h2>
        <PaymentBadge status={order.paymentStatus} />
      </div>
      <p className="mt-3 text-umber">{help[order.paymentStatus]}</p>

      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <Field label="Amount due" value={formatPKR(order.total)} />
        <Field label="Transaction ID" value={order.payment?.reference ?? '-'} />
        <Field label="Submitted" value={order.payment?.submittedAt ? dateTime(order.payment.submittedAt) : '-'} />
        {order.paymentStatus === 'Paid' && (
          <>
            <Field label="Verified" value={order.payment?.verifiedAt ? dateTime(order.payment.verifiedAt) : '-'} />
            <Field label="Verified by" value={record?.verifiedBy ?? '-'} />
          </>
        )}
      </dl>
      {order.paymentStatus === 'Payment Rejected' && order.payment?.rejectionReason && (
        <p className="mt-3 rounded-xl bg-wine/5 p-3 text-sm text-wine">Reason given: {order.payment.rejectionReason}</p>
      )}

      {order.payment?.proof && <div className="mt-4">{shotView(order.payment.proof)}</div>}
      {!order.payment?.proof && order.payment?.reference && (
        <p className="mt-4 text-sm text-umber">
          No screenshot with these details. Check the receipt on WhatsApp if one was sent.
        </p>
      )}
      {shotError && <p className="field-error">{shotError}</p>}

      {!closed && (
        <div className="mt-5 flex flex-wrap gap-2">
          {order.paymentStatus !== 'Paid' && (
            <button type="button" onClick={approve} className="btn-primary">
              Money received, approve
            </button>
          )}
          {order.paymentStatus !== 'Payment Rejected' && order.paymentStatus !== 'Awaiting Payment' && (
            <button type="button" onClick={() => setRejecting(r => !r)} className="btn-outline">
              {rejecting ? 'Close' : 'Reject payment'}
            </button>
          )}
        </div>
      )}

      {rejecting && (
        <form onSubmit={reject} noValidate className="mt-4 rounded-2xl border border-hairline p-4">
          <fieldset>
            <legend className="field-label">Why? The customer sees this in their email.</legend>
            <div className="flex flex-wrap gap-2">
              {reasons.map(r => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setReason(r)
                    setError('')
                  }}
                  className="rounded-full border border-hairline px-3 py-2 text-left text-sm hover:border-espresso"
                >
                  {r}
                </button>
              ))}
            </div>
          </fieldset>
          <label htmlFor="reject-reason" className="sr-only">
            Reason
          </label>
          <textarea
            id="reject-reason"
            rows={2}
            value={reason}
            onChange={e => {
              setReason(e.target.value)
              setError('')
            }}
            placeholder="Or write your own reason"
            className="field mt-3 py-3"
          />
          {error && <p className="field-error">{error}</p>}
          <p className="mt-2 text-sm text-umber">The order stays open, so the customer can send the right details.</p>
          <button type="submit" className="btn mt-3 bg-wine text-ivory before:bg-espresso">
            Reject and tell the customer
          </button>
        </form>
      )}

      {open && (
        <div className="mt-6 border-t border-hairline pt-5">
          <h3 className="font-sans text-sm font-semibold tracking-normal">Request payment confirmation</h3>
          <p className="mt-1 text-sm text-umber">
            For missing or unclear payment details. WhatsApp opens your chat with the customer and a ready message: you
            still press send. Email goes out straight away with their secure payment link.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noreferrer"
              onClick={remindWhatsApp}
              className="btn min-h-11 bg-[#1F8A4C] px-4 text-sm text-white before:bg-espresso"
            >
              <FaWhatsapp size={17} /> Request Confirmation via WhatsApp
            </a>
            <button
              type="button"
              onClick={remindEmail}
              disabled={busy === 'email' || !order.customer.email}
              title={order.customer.email ? undefined : 'This customer gave no email address'}
              className="btn-outline min-h-11 px-4 text-sm"
            >
              <Mail size={16} /> {busy === 'email' ? 'Sending…' : 'Request Confirmation via Email'}
            </button>
            <button type="button" onClick={() => setRecording(r => !r)} className="btn-outline min-h-11 px-4 text-sm">
              <ReceiptText size={16} /> {recording ? 'Close' : 'Record receipt from WhatsApp'}
            </button>
          </div>

          {recording && (
            <form onSubmit={recordPayment} noValidate className="mt-4 rounded-2xl border border-hairline p-4">
              <p className="text-sm text-umber">
                The customer sent their receipt on WhatsApp? Type the transaction ID from it. The payment then waits for
                you to verify it against your account.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="record-ref" className="field-label">
                    Transaction ID
                  </label>
                  <input
                    id="record-ref"
                    value={recordRef}
                    onChange={e => {
                      setRecordRef(e.target.value)
                      setRecordError('')
                    }}
                    maxLength={40}
                    autoComplete="off"
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="record-note" className="field-label">
                    Note <span className="font-normal text-umber">(optional)</span>
                  </label>
                  <input
                    id="record-note"
                    value={recordNote}
                    onChange={e => setRecordNote(e.target.value)}
                    maxLength={200}
                    placeholder="Receipt received on WhatsApp"
                    className="field"
                  />
                </div>
              </div>
              {recordError && <p className="field-error">{recordError}</p>}
              <button type="submit" disabled={busy === 'record'} className="btn-primary mt-3">
                {busy === 'record' ? 'Saving…' : 'Save transaction ID'}
              </button>
            </form>
          )}
        </div>
      )}

      {submissions.length > 0 && (
        <details className="mt-6 border-t border-hairline pt-5">
          <summary className="cursor-pointer font-sans text-sm font-semibold">
            Payment details sent ({submissions.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {submissions.map(s => (
              <li key={s.id} className="rounded-xl border border-hairline p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium tabular-nums">{s.reference}</span>
                  <span className={submissionTone[s.status]}>{s.status === 'Approved' ? 'Verified' : s.status}</span>
                </div>
                <p className="mt-1 text-umber">
                  {s.source === 'team' ? 'Recorded by the team' : 'From the customer'}, {dateTime(s.submittedAt)}
                  {s.reviewedAt && `. Reviewed ${dateTime(s.reviewedAt)}${s.reviewedBy ? ` by ${s.reviewedBy}` : ''}`}
                </p>
                {s.rejectionReason && <p className="mt-1 text-wine">Reason: {s.rejectionReason}</p>}
                {s.proof && s.proof !== order.payment?.proof && <div className="mt-2">{shotView(s.proof)}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {history.length > 0 && (
        <details className="mt-4 border-t border-hairline pt-5">
          <summary className="cursor-pointer font-sans text-sm font-semibold">
            Payment history ({history.length})
          </summary>
          <ol className="mt-3 space-y-2 text-sm">
            {history.map((e, i) => (
              <li key={i} className="flex flex-wrap gap-x-3">
                <span className="w-36 shrink-0 text-umber tabular-nums">{dateTime(e.at)}</span>
                <span className="min-w-0 flex-1">
                  {eventText[e.kind] ?? e.kind}
                  {e.detail && <span className="text-umber">: {e.detail}</span>}
                  {e.by && <span className="text-umber"> ({e.by})</span>}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}
