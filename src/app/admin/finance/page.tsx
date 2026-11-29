'use client'

import { FormEvent, useMemo, useState } from 'react'
import Link from 'next/link'
import { Download, Trash2 } from 'lucide-react'
import { financeCategories, useAdmin, type FinanceEntry, type FinanceKind } from '@/components/admin/AdminData'
import {
  card,
  done,
  doneWithUndo,
  downloadCsv,
  Empty,
  input,
  Kpi,
  Loading,
  PageHeader,
  shortDate,
  td,
  th,
} from '@/components/admin/ui'
import HowItWorks from '@/components/admin/HowItWorks'
import { formatPKR } from '@/lib/pricing'

const DAY = 86_400_000
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const periods = ['This month', 'Previous month', 'Last 90 days', 'This year', 'All time'] as const
type Period = (typeof periods)[number]

/** First and last day (yyyy-mm-dd, both included) of a period */
const range = (period: Period): [string, string] => {
  const now = new Date()
  const ymd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const y = now.getFullYear()
  const m = now.getMonth()
  switch (period) {
    case 'This month':
      return [ymd(new Date(y, m, 1)), ymd(now)]
    case 'Previous month':
      return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))]
    case 'Last 90 days':
      return [ymd(new Date(now.getTime() - 89 * DAY)), ymd(now)]
    case 'This year':
      return [ymd(new Date(y, 0, 1)), ymd(now)]
    case 'All time':
      return ['0000-01-01', '9999-12-31']
  }
}

const MAX_AMOUNT = 100_000_000

export default function AdminFinancePage() {
  const { settings, finance, orders, setShop } = useAdmin()
  const [period, setPeriod] = useState<Period>('This month')
  const [form, setForm] = useState({
    date: today(),
    kind: 'Expense' as FinanceKind,
    category: 'Product costs',
    amount: '',
    note: '',
  })
  const [error, setError] = useState('')

  const view = useMemo(() => {
    const [from, to] = range(period)
    const shown = finance
      .filter(e => e.date >= from && e.date <= to)
      .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1))
    const sum = (list: FinanceEntry[]) => list.reduce((t, e) => t + e.amount, 0)
    const revenue = sum(shown.filter(e => e.kind === 'Revenue'))
    const expenses = sum(shown.filter(e => e.kind === 'Expense'))
    const byCategory = (kind: FinanceKind) =>
      financeCategories[kind]
        .map(c => ({ category: c, amount: sum(shown.filter(e => e.kind === kind && e.category === c)) }))
        .filter(c => c.amount > 0)
    return {
      shown,
      revenue,
      expenses,
      profit: revenue - expenses,
      income: byCategory('Revenue'),
      costs: byCategory('Expense'),
    }
  }, [finance, period])

  if (!orders) {
    return (
      <>
        <PageHeader title="Finance" />
        <div className="mt-8">
          <Loading />
        </div>
      </>
    )
  }

  if (!settings.financeEnabled) {
    return (
      <>
        <PageHeader title="Finance" />
        <div className={`${card} mt-8`}>
          <Empty
            title="Finance records are switched off"
            text="They are optional. Switch them on to keep your own record of sales and expenses. Nothing is added automatically."
          >
            <button
              type="button"
              onClick={() => {
                setShop('settings', s => ({ ...s, financeEnabled: true }))
                done('Finance records switched on')
              }}
              className="btn-primary"
            >
              Switch on finance records
            </button>
            <Link href="/admin/settings#finance-h" className="btn-outline">
              Go to Settings
            </Link>
          </Empty>
        </div>
      </>
    )
  }

  const setKind = (kind: FinanceKind) => {
    setForm(f => ({ ...f, kind, category: financeCategories[kind][0] }))
    setError('')
  }

  const add = (e: FormEvent) => {
    e.preventDefault()
    const amount = Number(form.amount.replace(/[,\s]/g, ''))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return setError('Choose the date.')
    if (form.date > today()) return setError('The date cannot be in the future.')
    if (!financeCategories[form.kind].includes(form.category)) return setError('Choose a category.')
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT)
      return setError('Enter the amount in whole rupees, more than 0.')
    if (form.note.trim().length > 300) return setError('Keep the note to 300 characters.')
    const entry: FinanceEntry = {
      id: crypto.randomUUID(),
      date: form.date,
      kind: form.kind,
      category: form.category,
      amount,
      note: form.note.trim(),
    }
    setShop('finance', list => [entry, ...list])
    done(`${form.kind === 'Revenue' ? 'Revenue' : 'Expense'} of ${formatPKR(amount)} recorded`)
    setForm(f => ({ ...f, amount: '', note: '' }))
    setError('')
  }

  const remove = (entry: FinanceEntry) => {
    setShop('finance', list => list.filter(e => e.id !== entry.id))
    doneWithUndo(`${entry.category} of ${formatPKR(entry.amount)} deleted`, () =>
      setShop('finance', list => [entry, ...list]),
    )
  }

  const exportCsv = () =>
    downloadCsv('finance.csv', [
      ['Date', 'Type', 'Category', 'Amount (PKR)', 'Note'],
      ...view.shown.map(e => [e.date, e.kind, e.category, e.amount, e.note]),
    ])

  const maxCost = Math.max(1, ...view.costs.map(c => c.amount))

  return (
    <>
      <PageHeader title="Finance" text="Sales and expenses you record yourself, with an estimated profit.">
        <label htmlFor="fin-period" className="sr-only">
          Period
        </label>
        <select id="fin-period" value={period} onChange={e => setPeriod(e.target.value as Period)} className={input}>
          {periods.map(p => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={exportCsv}
          disabled={view.shown.length === 0}
          className="btn-outline min-h-11 px-5 text-sm"
        >
          <Download size={16} /> Export
        </button>
      </PageHeader>
      <HowItWorks id="finance">
        <p>
          Every figure here is one you entered. Orders, WhatsApp inquiries and website visits are never added on their
          own: when a customer has paid you, record the sale here. Profit is revenue minus expenses for the period.
        </p>
      </HowItWorks>

      <p className="mt-6 text-sm font-semibold text-umber">Recorded by you, {period.toLowerCase()}</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label="Revenue recorded" value={formatPKR(view.revenue)} hint="Sales and other income you entered" />
        <Kpi label="Expenses recorded" value={formatPKR(view.expenses)} hint="Costs you entered" />
        <Kpi
          strong
          label={view.profit < 0 ? 'Estimated loss' : 'Estimated profit'}
          value={formatPKR(Math.abs(view.profit))}
          hint="Revenue minus expenses"
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.4fr]">
        <section className={`${card} self-start p-5 sm:p-6`} aria-labelledby="add-h">
          <h2 id="add-h" className="text-2xl">
            Record an entry
          </h2>
          <form onSubmit={add} noValidate className="mt-5 space-y-4">
            <fieldset>
              <legend className="field-label">Type</legend>
              <div className="flex gap-2">
                {(['Revenue', 'Expense'] as const).map(k => (
                  <label
                    key={k}
                    className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border px-4 text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-caramel ${
                      form.kind === k
                        ? 'border-espresso bg-espresso text-ivory'
                        : 'border-hairline hover:border-espresso'
                    }`}
                  >
                    <input
                      type="radio"
                      name="fin-kind"
                      className="sr-only"
                      checked={form.kind === k}
                      onChange={() => setKind(k)}
                    />
                    {k}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="fin-category" className="field-label">
                  Category
                </label>
                <select
                  id="fin-category"
                  value={form.category}
                  onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                  className="field"
                >
                  {financeCategories[form.kind].map(c => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fin-date" className="field-label">
                  Date
                </label>
                <input
                  id="fin-date"
                  type="date"
                  value={form.date}
                  max={today()}
                  onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                  className="field"
                />
              </div>
            </div>
            <div>
              <label htmlFor="fin-amount" className="field-label">
                Amount (Rs.)
              </label>
              <input
                id="fin-amount"
                inputMode="numeric"
                value={form.amount}
                onChange={e => {
                  setForm(f => ({ ...f, amount: e.target.value }))
                  setError('')
                }}
                aria-invalid={!!error}
                className="field"
              />
            </div>
            <div>
              <label htmlFor="fin-note" className="field-label">
                Note <span className="font-normal text-umber">(optional)</span>
              </label>
              <input
                id="fin-note"
                value={form.note}
                maxLength={300}
                placeholder={
                  form.kind === 'Revenue' ? 'For example: 3 candles to Sara, paid in cash' : 'For example: 50 jars'
                }
                onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
                className="field"
              />
            </div>
            {error && (
              <p role="alert" className="field-error">
                {error}
              </p>
            )}
            <button type="submit" className="btn-primary w-full">
              Record {form.kind === 'Revenue' ? 'revenue' : 'expense'}
            </button>
          </form>

          {view.costs.length > 0 && (
            <div className="mt-8 border-t border-hairline pt-6">
              <h3 className="font-sans text-sm font-semibold tracking-normal">Expenses by category</h3>
              <ul className="mt-4 space-y-3">
                {view.costs.map(c => (
                  <li key={c.category}>
                    <span className="flex justify-between text-[0.95rem]">
                      <span>{c.category}</span>
                      <span className="tabular-nums">{formatPKR(c.amount)}</span>
                    </span>
                    <span className="mt-1.5 block h-1.5 rounded-full bg-wax">
                      <span
                        className="block h-full rounded-full bg-caramel"
                        style={{ width: `${(c.amount / maxCost) * 100}%` }}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className={card} aria-labelledby="entries-h">
          <h2 id="entries-h" className="p-5 pb-3 text-2xl sm:px-6">
            Entries
          </h2>
          {view.shown.length === 0 ? (
            <Empty title="Nothing recorded in this period" text="Entries you record appear here." />
          ) : (
            <div className="overflow-x-auto border-t border-hairline">
              <table className="w-full min-w-[32rem]">
                <thead className="bg-wax/40">
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Category</th>
                    <th className={`${th} text-right`}>Amount</th>
                    <th className={th}>
                      <span className="sr-only">Delete</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {view.shown.map(e => (
                    <tr key={e.id}>
                      <td className={`${td} whitespace-nowrap text-sm`}>{shortDate(`${e.date}T12:00:00`)}</td>
                      <td className={td}>
                        {e.category}
                        {e.note && <span className="block text-sm text-umber">{e.note}</span>}
                      </td>
                      <td
                        className={`${td} whitespace-nowrap text-right tabular-nums ${e.kind === 'Revenue' ? 'text-sage' : ''}`}
                      >
                        {e.kind === 'Revenue' ? '+' : '−'} {formatPKR(e.amount)}
                      </td>
                      <td className={`${td} w-12`}>
                        <button
                          type="button"
                          onClick={() => remove(e)}
                          aria-label={`Delete ${e.category} of ${formatPKR(e.amount)} on ${e.date}`}
                          className="grid h-10 w-10 place-items-center rounded-xl text-wine hover:bg-wine/10"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
