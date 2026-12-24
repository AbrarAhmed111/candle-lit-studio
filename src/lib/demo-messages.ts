import type { ContactMessage } from '@/components/admin/AdminData'

// Without a database, messages from the Contact page stay in this browser so
// the demo dashboard can show them, the same way WhatsApp clicks do.
const KEY = 'cls_contact_messages'

export function demoMessages(): ContactMessage[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/** False when the browser blocks storage, so the form never claims a message was sent when it was not */
export function keepDemoMessage(message: Pick<ContactMessage, 'name' | 'contact' | 'message'>): boolean {
  try {
    const entry: ContactMessage = {
      ...message,
      id: `demo-${Date.now()}`,
      createdAt: new Date().toISOString(),
      handled: false,
    }
    localStorage.setItem(KEY, JSON.stringify([entry, ...demoMessages()].slice(0, 100)))
    return true
  } catch {
    return false
  }
}

/** Adds messages the inbox does not have yet. Ones already there keep their answered mark. */
export function mergeMessages(inbox: ContactMessage[], added: ContactMessage[]): ContactMessage[] {
  const known = new Set(inbox.map(m => m.id))
  return [...added.filter(m => !known.has(m.id)), ...inbox]
}
