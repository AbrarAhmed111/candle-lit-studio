'use client'

import { FormEvent, useEffect, useState } from 'react'
import { FaWhatsapp } from 'react-icons/fa'
import { useAdmin } from './AdminData'
import { card, done } from './ui'
import Switch from '@/components/ui/Switch'
import { formatWhatsApp, isWhatsAppNumber, localPart, normaliseWhatsApp, productMessage } from '@/lib/whatsapp'

// Common calling codes first. Any other code can be typed in.
const codes = [
  ['92', 'Pakistan'],
  ['971', 'United Arab Emirates'],
  ['966', 'Saudi Arabia'],
  ['44', 'United Kingdom'],
  ['1', 'United States or Canada'],
] as const

const MESSAGE_MAX = 300

/**
 * The business WhatsApp number that Buy now and the cart open, and whether
 * WhatsApp ordering is on. Both buttons read the same saved number.
 */
export default function WhatsAppSettings() {
  const { settings, setShop, orders } = useAdmin()
  const loaded = orders !== null
  const fromSettings = () => ({
    code: settings.whatsappCountryCode || '92',
    number: settings.whatsapp ? localPart(settings.whatsapp, settings.whatsappCountryCode || '92') : '',
    message: settings.whatsappOrderMessage,
  })
  const [values, setValues] = useState(fromSettings)
  const [error, setError] = useState('')

  // Saved settings arrive after the first render
  useEffect(() => {
    if (loaded) setValues(fromSettings())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])

  const saved = fromSettings()
  const changed = values.code !== saved.code || values.number !== saved.number || values.message !== saved.message
  const configured = isWhatsAppNumber(settings.whatsapp)
  const listed = codes.some(([c]) => c === values.code)

  const save = (e: FormEvent) => {
    e.preventDefault()
    const check = normaliseWhatsApp(values.code, values.number)
    if (!check.ok) return setError(check.error)
    const message = values.message.trim()
    if (message.length > MESSAGE_MAX) return setError(`Keep the greeting to ${MESSAGE_MAX} characters.`)
    const code = values.code.replace(/\D/g, '')
    setShop('settings', s => ({
      ...s,
      whatsapp: check.number,
      whatsappCountryCode: code,
      whatsappOrderMessage: message,
    }))
    setValues({ code, number: localPart(check.number, code), message })
    setError('')
    done(`WhatsApp number saved: ${formatWhatsApp(check.number, code)}`)
  }

  const toggle = () => {
    const on = !settings.whatsappOrdering
    setShop('settings', s => ({ ...s, whatsappOrdering: on }))
    done(on ? 'WhatsApp ordering switched on' : 'WhatsApp ordering switched off')
  }

  return (
    <section className={`${card} p-5 sm:p-6`} aria-labelledby="whatsapp-h">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="whatsapp-h" className="flex items-center gap-2 text-2xl">
            <FaWhatsapp className="text-[#1F8A4C]" aria-hidden /> WhatsApp ordering
          </h2>
          <p className="mt-1 text-umber">
            Buy now and Continue with WhatsApp open a chat with this number, with the order written out. The customer
            sends it, and you agree delivery and payment in the chat.
          </p>
        </div>
        <Switch checked={settings.whatsappOrdering} onChange={toggle} label="WhatsApp ordering" />
      </div>

      {!configured ? (
        <p role="alert" className="mt-3 rounded-xl bg-wine/5 p-3 text-sm text-wine">
          No WhatsApp number yet. Customers see that ordering is unavailable until you add one.
        </p>
      ) : !settings.whatsappOrdering ? (
        <p role="status" className="mt-3 rounded-xl bg-ember/20 p-3 text-sm text-toffee">
          Ordering is switched off. The order buttons stay disabled on the website.
        </p>
      ) : (
        <p role="status" className="mt-3 rounded-xl bg-sage/10 p-3 text-sm text-sage">
          Customers order on {formatWhatsApp(settings.whatsapp, settings.whatsappCountryCode)}.
        </p>
      )}

      <form onSubmit={save} noValidate className="mt-5 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,14rem)_1fr]">
          <div>
            <label htmlFor="wa-code" className="field-label">
              Country code
            </label>
            <select
              id="wa-code"
              value={listed ? values.code : 'other'}
              onChange={e => {
                setValues(v => ({ ...v, code: e.target.value === 'other' ? '' : e.target.value }))
                setError('')
              }}
              className="field"
            >
              {codes.map(([code, name]) => (
                <option key={code} value={code}>
                  +{code} {name}
                </option>
              ))}
              <option value="other">Another country</option>
            </select>
            {!listed && (
              <input
                aria-label="Country calling code"
                inputMode="numeric"
                placeholder="Code, like 974"
                value={values.code}
                onChange={e => {
                  setValues(v => ({ ...v, code: e.target.value.replace(/\D/g, '').slice(0, 4) }))
                  setError('')
                }}
                className="field mt-2"
              />
            )}
          </div>
          <div>
            <label htmlFor="wa-number" className="field-label">
              WhatsApp business number
            </label>
            <input
              id="wa-number"
              inputMode="tel"
              autoComplete="off"
              placeholder={values.code === '92' ? '0300 1234567' : 'Number without the country code'}
              value={values.number}
              onChange={e => {
                setValues(v => ({ ...v, number: e.target.value }))
                setError('')
              }}
              aria-invalid={!!error}
              className="field"
            />
          </div>
        </div>
        <div>
          <label htmlFor="wa-message" className="field-label">
            Greeting at the start of order messages <span className="font-normal text-umber">(optional)</span>
          </label>
          <input
            id="wa-message"
            value={values.message}
            maxLength={MESSAGE_MAX}
            placeholder="Hi! I'm interested in purchasing this product."
            onChange={e => {
              setValues(v => ({ ...v, message: e.target.value }))
              setError('')
            }}
            className="field"
          />
          <p className="mt-1.5 text-sm text-umber">
            Leave it empty for the standard greeting. The product details, quantities and totals are always added after
            it.
          </p>
        </div>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={!changed} className="btn-primary">
          {changed ? 'Save WhatsApp settings' : 'Saved'}
        </button>
      </form>

      <details className="mt-5 text-sm">
        <summary className="cursor-pointer text-umber hover:text-espresso">Preview a Buy now message</summary>
        <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-wax/50 p-4 font-sans text-[0.9rem] text-espresso">
          {productMessage(
            {
              name: 'Lavender Scented Candle',
              size: '220 g',
              qty: 2,
              unitPrice: 1200,
              url: 'https://your-website/products/lavender-scented-candle',
            },
            values.message,
          )}
        </pre>
      </details>
    </section>
  )
}

/** Optional finance records. Switching it off hides them but deletes nothing. */
export function FinanceSettings() {
  const { settings, setShop } = useAdmin()
  const toggle = () => {
    const on = !settings.financeEnabled
    setShop('settings', s => ({ ...s, financeEnabled: on }))
    done(on ? 'Finance records switched on' : 'Finance records switched off')
  }
  return (
    <section className={`${card} p-5 sm:p-6`} aria-labelledby="finance-h">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="finance-h" className="text-2xl">
            Finance records <span className="font-sans text-base font-normal text-umber">(optional)</span>
          </h2>
          <p className="mt-1 text-umber">
            Keep your own record of sales and expenses, and see an estimated profit. Every figure is one you type in:
            WhatsApp inquiries are never counted as sales.
          </p>
        </div>
        <Switch checked={settings.financeEnabled} onChange={toggle} label="Finance records" />
      </div>
      <p className="mt-3 text-sm text-umber">
        {settings.financeEnabled
          ? 'Finance is in the menu under Store. Switching it off hides it and keeps what you recorded.'
          : 'Off. The website and the rest of the dashboard work the same either way.'}
      </p>
    </section>
  )
}
