import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { isUnsubscribeToken, unsubscribe } from '@/lib/unsubscribe'

export const metadata: Metadata = { title: 'Unsubscribe', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

type Props = { searchParams: Promise<{ token?: string; done?: string }> }

async function confirm(form: FormData) {
  'use server'
  const found = await unsubscribe(form.get('token'))
  redirect(`/unsubscribe?done=${found ? '1' : '0'}`)
}

// Opened from the link at the bottom of every newsletter. Mail scanners open
// links by themselves, so nobody is removed until they press the button.
export default async function UnsubscribePage({ searchParams }: Props) {
  const { token, done } = await searchParams

  if (!done && isUnsubscribeToken(token)) {
    return (
      <div className="page py-24 text-center">
        <h1 className="text-5xl italic">Stop our newsletters?</h1>
        <p className="mx-auto mt-4 max-w-md text-lg text-umber">
          You will no longer hear about new scents and offers. Order emails still arrive when you buy.
        </p>
        <form action={confirm} className="mt-8 flex flex-wrap justify-center gap-3">
          <input type="hidden" name="token" value={token} />
          <button type="submit" className="btn-primary">
            Unsubscribe
          </button>
          <Link href="/" className="btn-outline">
            Keep me subscribed
          </Link>
        </form>
      </div>
    )
  }

  return (
    <div className="page py-24 text-center">
      <h1 className="text-5xl italic">{done === '1' ? 'You are unsubscribed' : 'This link has expired'}</h1>
      <p className="mx-auto mt-4 max-w-md text-lg text-umber">
        {done === '1'
          ? 'We will not send you newsletters again. Order emails still arrive when you buy.'
          : 'We could not find this subscription. If emails keep arriving, reply to one and we will remove you by hand.'}
      </p>
      <Link href="/" className="btn-primary mt-8">
        Back to the shop
      </Link>
    </div>
  )
}
