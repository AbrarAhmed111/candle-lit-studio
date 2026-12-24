'use client'

import { FormEvent, useState } from 'react'
import toast from 'react-hot-toast'
import { useAdmin, type ContactMessage } from './AdminData'
import { done } from './ui'
import { adminReplyToMessage } from '@/lib/actions/admin'
import { replyProblem } from '@/lib/email/reply'

export type ReplyDraft = { subject: string; body: string }

type Props = {
  message: ContactMessage
  address: string
  /** What was typed before the window was closed without sending */
  draft?: ReplyDraft
  onDraft: (draft: ReplyDraft) => void
  /** After every try, sent or failed, so the list of sent emails can reload */
  onTried?: () => void
  onSent: () => void
}

/** Writes and sends an email reply to a Contact page message */
export default function MessageReply({ message, address, draft, onDraft, onTried, onSent }: Props) {
  const { settings, refresh } = useAdmin()
  const [values, setValues] = useState<ReplyDraft>(
    draft ?? {
      subject: `Your message to ${settings.name}`,
      body: `Assalam o alaikum ${message.name.split(' ')[0]},\n\nThank you for writing to us.\n\n`,
    },
  )
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  const edit = (patch: Partial<ReplyDraft>) => {
    const next = { ...values, ...patch }
    setValues(next)
    onDraft(next)
    setError('')
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const problem = replyProblem(values.subject, values.body)
    if (problem) return setError(problem)
    setSending(true)
    try {
      const result = await adminReplyToMessage(message.id, values.subject, values.body)
      onTried?.()
      if (!result.ok) return setError(result.error)
      done(`Reply emailed to ${message.name}`)
      if (!result.data.answered) toast.error('The reply was sent, but the message is still marked as waiting.')
      refresh()
      onSent()
    } catch {
      setError('We could not confirm that the reply was sent. Check Sent emails on this page before trying again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2 className="pr-10 text-3xl">Reply to {message.name}</h2>
      <p className="mt-1 break-all text-umber">{address}</p>

      <p className="mt-5 max-h-40 overflow-y-auto whitespace-pre-line rounded-xl bg-wax/50 p-4 text-[0.95rem] text-umber">
        {message.message}
      </p>

      <label htmlFor="reply-subject" className="field-label mt-5">
        Subject
      </label>
      <input
        id="reply-subject"
        value={values.subject}
        maxLength={150}
        onChange={e => edit({ subject: e.target.value })}
        className="field"
      />
      <label htmlFor="reply-body" className="field-label mt-4">
        Your reply
      </label>
      <textarea
        id="reply-body"
        rows={8}
        value={values.body}
        maxLength={5000}
        onChange={e => edit({ body: e.target.value })}
        className="field py-3"
      />
      <p className="mt-2 text-sm text-umber">
        Sent with your logo and their message below it. If they answer, it goes to{' '}
        {settings.email || 'the email account this store sends from'}.
      </p>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <button type="submit" disabled={sending} aria-busy={sending} className="btn-primary mt-5">
        {sending ? 'Sending…' : 'Send reply'}
      </button>
    </form>
  )
}
