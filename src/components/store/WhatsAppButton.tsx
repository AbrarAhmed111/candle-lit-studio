'use client'

import { FaWhatsapp } from 'react-icons/fa'
import { chatNumber, whatsappLink } from '@/lib/whatsapp'

/** Floating chat button. Hidden until a valid WhatsApp number is saved in Settings. */
export default function WhatsAppButton() {
  const number = chatNumber()
  if (!number) return null

  return (
    <a
      href={whatsappLink(number, 'Hello, I have a question about your candles.')}
      target="_blank"
      rel="noreferrer"
      aria-label="Chat with us on WhatsApp"
      className="wa-btn fixed bottom-5 right-5 z-30 grid h-14 w-14 place-items-center rounded-full bg-[#1F8A4C] text-white shadow-[0_10px_24px_-8px_rgba(30,20,16,0.55)] transition-[transform,bottom] duration-300 hover:scale-105"
    >
      <FaWhatsapp size={28} />
    </a>
  )
}
