import { store } from '@/data/store'
import { formatPKR } from '@/lib/pricing'

// WhatsApp ordering through click-to-chat links (https://wa.me/<number>?text=…).
// The customer reviews the prefilled message in WhatsApp and sends it
// themselves. Opening WhatsApp is an inquiry, never an order or a sale.

/** Digits only, country code first, no plus or leading zeros: what wa.me expects */
export const isWhatsAppNumber = (digits: string) => /^[1-9]\d{7,14}$/.test(digits)

export type NumberCheck = { ok: true; number: string } | { ok: false; error: string }

/**
 * Builds the click-to-chat number from a country calling code and the number
 * as the owner typed it. Accepts spaces, dashes, brackets, a leading 0 and a
 * number that already starts with the country code (+92 300…, 0092 300…).
 */
export function normaliseWhatsApp(countryCode: string, input: string): NumberCheck {
  const code = countryCode.replace(/\D/g, '')
  if (!/^[1-9]\d{0,3}$/.test(code)) return { ok: false, error: 'Choose the country calling code, for example 92.' }
  const raw = input.trim()
  if (!raw) return { ok: false, error: 'Enter the WhatsApp number customers will message.' }
  if (/[^\d\s\-().+]/.test(raw)) return { ok: false, error: 'Use digits only, like 0300 1234567.' }
  let digits = raw.replace(/\D/g, '')
  // International forms: +92…, 0092… or 92… already include the code
  if (raw.startsWith('+') || digits.startsWith('00')) {
    digits = digits.replace(/^00/, '')
    if (!digits.startsWith(code))
      return {
        ok: false,
        error: `That number does not start with +${code}. Pick its country code, or leave out the +.`,
      }
    digits = digits.slice(code.length)
  } else if (digits.startsWith(code) && digits.length > code.length + 7) {
    digits = digits.slice(code.length)
  }
  // The trunk 0 used inside the country (0300 1234567) is not dialled from abroad
  digits = digits.replace(/^0+/, '')
  if (code === '92' && !/^3\d{9}$/.test(digits))
    return { ok: false, error: 'Enter a Pakistani mobile number, like 0300 1234567.' }
  const number = code + digits
  if (digits.length < 6 || !isWhatsAppNumber(number))
    return { ok: false, error: 'That number looks too short or too long. Check it and try again.' }
  return { ok: true, number }
}

/** The number without its country code, as the owner would type it */
export const localPart = (number: string, countryCode: string) =>
  number.startsWith(countryCode) ? number.slice(countryCode.length) : number

/** Shows a stored number like +92 300 1234567 */
export const formatWhatsApp = (number: string, countryCode = store.whatsappCountryCode) => {
  if (!number) return ''
  const local = localPart(number, countryCode)
  return local === number ? `+${number}` : `+${countryCode} ${local.replace(/^(\d{3})(\d+)$/, '$1 $2')}`
}

/**
 * The business number to open, or null while WhatsApp ordering is switched
 * off or no valid number is saved. Buy now and the cart both read this, so
 * they always use the same number.
 */
export const orderingNumber = (): string | null => {
  if (!store.whatsappOrdering) return null
  const number = store.whatsapp.replace(/\D/g, '')
  return isWhatsAppNumber(number) ? number : null
}

/** Any chat with the business, ordering or not */
export const chatNumber = (): string | null => {
  const number = store.whatsapp.replace(/\D/g, '')
  return isWhatsAppNumber(number) ? number : null
}

export const whatsappLink = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`

/** Public address of a product page. Uses the configured site address when there is one. */
export const productUrl = (slug: string) => {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL ?? '').trim().replace(/\/$/, '')
  const origin = configured || (typeof window === 'undefined' ? '' : window.location.origin)
  return `${origin}/products/${slug}`
}

export type MessageLine = {
  name: string
  /** Size label, for example 220 g */
  size?: string
  colour?: string
  qty: number
  unitPrice: number
  url: string
}

// Plain spaces in chat text: the non-breaking space formatPKR uses can paste oddly
const money = (amount: number) => formatPKR(amount).replace(/ /g, ' ')

const greetingOr = (fallback: string, greeting = store.whatsappOrderMessage) => greeting.trim() || fallback

const options = (l: MessageLine) =>
  [l.size && `Size: ${l.size}`, l.colour && `Colour: ${l.colour}`].filter(Boolean) as string[]

/** Buy now: one product, with the size, colour and quantity the customer chose */
export function productMessage(line: MessageLine, greeting?: string) {
  return [
    greetingOr("Hi! I'm interested in purchasing this product.", greeting),
    '',
    `Product: ${line.name}`,
    ...options(line),
    `Price: ${money(line.unitPrice)}`,
    `Quantity: ${line.qty}`,
    `Subtotal: ${money(line.unitPrice * line.qty)}`,
    `Product Link: ${line.url}`,
    '',
    'Please let me know how I can place my order.',
  ].join('\n')
}

/**
 * Links longer than this switch to the compact layout: one line per item and
 * no product links. Every item is always included.
 */
export const COMPACT_AFTER = 2000

/** How a coupon is mentioned: the team checks it when they confirm the order */
const couponLine = (coupon?: string) => (coupon ? [`Coupon code: ${coupon} (please apply it if I'm eligible)`] : [])

/** The cart: every line, then the item count and the value of the products */
export function cartMessage(lines: MessageLine[], number = '', coupon?: string) {
  const items = lines.reduce((n, l) => n + l.qty, 0)
  const value = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0)
  const head = [greetingOr("Hi! I'd like to purchase the following products:"), '']
  const tail = [
    '',
    `Total Items: ${items}`,
    `Total Product Value: ${money(value)}`,
    ...couponLine(coupon),
    '',
    'Please confirm product availability and let me know the delivery charges.',
  ]
  const full = [
    ...head,
    ...lines.flatMap((l, i) => [
      ...(i ? [''] : []),
      `${i + 1}. ${l.name}`,
      ...options(l),
      `Price: ${money(l.unitPrice)}`,
      `Quantity: ${l.qty}`,
      `Subtotal: ${money(l.unitPrice * l.qty)}`,
      `Link: ${l.url}`,
    ]),
    ...tail,
  ].join('\n')
  if (whatsappLink(number, full).length <= COMPACT_AFTER) return full

  // Large carts: still every item, one readable line each
  return [
    ...head,
    ...lines.map((l, i) => {
      const opts = [l.size, l.colour].filter(Boolean).join(', ')
      return `${i + 1}. ${l.name}${opts ? ` (${opts})` : ''}: ${l.qty} x ${money(l.unitPrice)} = ${money(l.unitPrice * l.qty)}`
    }),
    ...tail,
  ].join('\n')
}

// ---------- Reading an order message back ----------

export type ParsedItem = {
  name: string
  slug?: string
  size?: string
  colour?: string
  /** Size and colour together, as the compact layout writes them: "220 g, Ivory" */
  options?: string
  qty: number
}

export type ParsedOrder = { items: ParsedItem[]; coupon?: string }

/**
 * Reads a Buy now or cart message the customer sent, so the team can paste it
 * into a new order. Prices in the text are ignored: the order is priced from
 * the catalogue.
 */
export function parseOrderMessage(text: string): ParsedOrder {
  const items: ParsedItem[] = []
  let coupon: string | undefined
  let current: ParsedItem | null = null
  const push = () => {
    if (current?.name) items.push(current)
    current = null
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const compact = line.match(/^\d+\.\s+(.+?)(?:\s+\(([^)]*)\))?:\s*(\d+)\s*x\s/i)
    if (compact) {
      push()
      items.push({ name: compact[1].trim(), options: compact[2]?.trim(), qty: Number(compact[3]) })
      continue
    }
    const start = line.match(/^(?:Product:\s*|\d+\.\s+)(.+)$/i)
    if (start) {
      push()
      current = { name: start[1].trim(), qty: 1 }
      continue
    }
    const field = line.match(/^([A-Za-z ]+):\s*(.+)$/)
    if (!field) continue
    const key = field[1].trim().toLowerCase()
    const value = field[2].trim()
    if (key === 'coupon code' || key === 'coupon') {
      coupon =
        value
          .split(/\s/)[0]
          .replace(/[^A-Za-z0-9]/g, '')
          .toUpperCase() || undefined
      continue
    }
    if (!current) continue
    const item: ParsedItem = current
    if (key === 'size') item.size = value
    else if (key === 'colour' || key === 'color') item.colour = value
    else if (key === 'quantity' || key === 'qty') item.qty = Math.max(1, parseInt(value, 10) || 1)
    else if (key === 'link' || key === 'product link') item.slug = value.match(/\/products\/([a-z0-9-]+)/i)?.[1]
  }
  push()
  return { items, coupon }
}

type MatchProduct = {
  id: string
  slug: string
  name: string
  variants: { id: string; label: string }[]
  colours?: { name: string }[]
}

/**
 * Finds the catalogue size and colour for each parsed item. Returns the
 * matches (variant id, colour, quantity) and the names it could not place.
 */
export function matchParsedItems(items: ParsedItem[], products: MatchProduct[]) {
  const lower = (s?: string) => s?.trim().toLowerCase() ?? ''
  const matched: { productId: string; variantId: string; colour?: string; qty: number }[] = []
  const missing: string[] = []
  for (const item of items) {
    const product =
      (item.slug && products.find(p => p.slug === item.slug)) || products.find(p => lower(p.name) === lower(item.name))
    let found: { variantId: string; colour?: string } | undefined
    if (product) {
      const colours = product.colours?.map(c => c.name) ?? []
      const combos = product.variants.flatMap(v =>
        (colours.length ? colours : [undefined]).map(colour => ({ v, colour })),
      )
      found = combos
        .filter(({ v, colour }) =>
          item.options !== undefined
            ? lower(colour ? `${v.label}, ${colour}` : v.label) === lower(item.options)
            : (!item.size || lower(v.label) === lower(item.size)) &&
              (!colour || !item.colour || lower(colour) === lower(item.colour)) &&
              (!colour || item.colour !== undefined || colours.length === 1),
        )
        .map(({ v, colour }) => ({ variantId: v.id, colour }))[0]
      // One size and no colour to choose: the product alone is enough
      if (!found && item.options === undefined && !item.size && product.variants.length === 1 && !colours.length)
        found = { variantId: product.variants[0].id }
    }
    if (product && found) matched.push({ productId: product.id, ...found, qty: item.qty })
    else missing.push(item.name)
  }
  return { matched, missing }
}
