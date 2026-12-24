// A reply to a Contact page message, written by the team in the dashboard.

/** The address to answer, or null when the customer left a phone number */
export const replyAddress = (contact: string) => {
  const address = contact.trim()
  return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(address) ? address : null
}

/** What is wrong with the reply, or null when it can be sent */
export const replyProblem = (subject: string, body: string) => {
  if (subject.trim().length < 3) return 'Enter a subject line.'
  if (subject.length > 150) return 'Shorten the subject to 150 characters or fewer.'
  if (body.trim().length < 10) return 'Write your reply, at least 10 characters.'
  if (body.length > 5000) return 'Shorten the reply to 5,000 characters or fewer.'
  return null
}

/**
 * The reply, with the customer's own message quoted below it. Both texts go in
 * as values, so nothing typed in them is ever read as a placeholder.
 */
export const replyContent = (reply: { subject: string; body: string; original: string; writtenAt: string }) => ({
  override: {
    subject: '{{reply_subject}}',
    body: '{{reply_body}}\n\nOn {{reply_date}} you wrote:\n{{reply_original}}',
  },
  values: {
    // Line breaks in a subject could add extra headers to the email
    reply_subject: reply.subject.replace(/\s+/g, ' ').trim(),
    reply_body: reply.body.trim(),
    reply_original: reply.original.trim(),
    reply_date: new Date(reply.writtenAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Karachi',
    }),
  },
})
