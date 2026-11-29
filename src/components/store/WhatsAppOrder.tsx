'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { FaWhatsapp } from 'react-icons/fa'
import clsx from 'clsx'
import { whatsappLink } from '@/lib/whatsapp'

/**
 * Opens the business's WhatsApp chat in a new tab (or the app on phones) with
 * the order message filled in. The customer checks it and presses send. The
 * page and the cart stay as they are.
 */
export function WhatsAppOrderButton({
  number,
  message,
  disabled,
  onOpen,
  className,
  children,
}: {
  /** null while WhatsApp ordering is off or no number is saved */
  number: string | null
  message: () => string
  disabled?: boolean
  onOpen?: () => void
  className?: string
  children: ReactNode
}) {
  const classes = clsx('btn-whatsapp', className)
  if (!number || disabled) {
    return (
      <button type="button" disabled className={classes}>
        <FaWhatsapp size={20} aria-hidden /> {children}
      </button>
    )
  }
  return (
    <a
      // Built on click so it always carries the latest choices
      href={whatsappLink(number, '')}
      target="_blank"
      rel="noopener noreferrer"
      onClick={e => {
        e.currentTarget.href = whatsappLink(number, message())
        onOpen?.()
      }}
      className={classes}
    >
      <FaWhatsapp size={20} aria-hidden /> {children}
    </a>
  )
}

/** Shown in place of a working button when ordering is off or no number is saved */
export function WhatsAppUnavailable({ className }: { className?: string }) {
  return (
    <p role="status" className={clsx('text-sm text-wine', className)}>
      WhatsApp ordering is not available right now. Please{' '}
      <Link href="/contact" className="link">
        contact us
      </Link>{' '}
      and we will help you order.
    </p>
  )
}

/** The short note beside every ordering button */
export function DeliveryNote({ className }: { className?: string }) {
  return (
    <p className={clsx('text-sm text-umber', className)}>
      Delivery charges are confirmed by us on WhatsApp. Nothing is charged on this website.
    </p>
  )
}
