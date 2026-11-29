import { beforeAll, describe, expect, it } from 'vitest'
import { BUYER, OWNER, createDb, orderPayload } from './setup'

let t: Awaited<ReturnType<typeof createDb>>

const place = async (extra: Record<string, unknown> = {}, customer: Record<string, unknown> = {}) =>
  (
    await t.q<{ r: { number: string; accessToken: string; total: number } }>(`select place_order($1::jsonb) r`, [
      orderPayload(extra, customer),
    ])
  )[0].r

const stock = async (variant: string) =>
  (await t.q<{ stock: number }>(`select stock from variants where id = $1`, [variant]))[0].stock

const fails = async (sql: string, params: unknown[] = []) => {
  try {
    await t.q(sql, params)
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected an error')
}

beforeAll(async () => {
  t = await createDb()
  // A campaign that is running today, whatever today is
  await t.q(`update campaigns set starts_at = current_date - 1, ends_at = current_date + 5`)
})

describe('checkout', () => {
  it('recomputes prices and takes stock', async () => {
    const before = await stock('p01-220')
    const order = await place(
      {
        lines: [
          { variantId: 'p01-220', qty: 2 },
          { variantId: 'p02-220', qty: 1 },
        ],
      },
      { phone: '03000000001' },
    )
    const row = (
      await t.q<{ subtotal: number; shipping: number; total: number }>(
        `select subtotal, shipping, total from orders where number = $1`,
        [order.number],
      )
    )[0]
    // 2 x 1,850 + chai at 15% off 1,650 = 1,403
    expect(row.subtotal).toBe(5103)
    expect(row.shipping).toBe(0)
    expect(row.total).toBe(5103)
    expect(await stock('p01-220')).toBe(before - 2)
  })

  it('applies a running campaign but never stacks it with the product discount', async () => {
    const r = await t.q<{ id: string; eff: number | null }>(
      `select id, effective_discount(p) eff from products p where id in ('p02', 'p13') order by id`,
    )
    expect(r.find(x => x.id === 'p02')?.eff).toBe(15)
    expect(r.find(x => x.id === 'p13')?.eff).toBe(20)
  })

  it('needs an email address', async () => {
    for (const email of ['', 'not-an-email']) {
      expect(await fails(`select place_order($1::jsonb)`, [orderPayload({}, { phone: '03000000051', email })])).toMatch(
        /INVALID: email/,
      )
    }
  })

  it('refuses more than is in stock', async () => {
    expect(
      await fails(`select place_order($1::jsonb)`, [
        orderPayload({ lines: [{ variantId: 'p01-400', qty: 99 }] }, { phone: '03000000002' }),
      ]),
    ).toMatch(/OUT_OF_STOCK/)
  })

  it('charges city delivery fees', async () => {
    // Quetta costs Rs. 500 out of the box
    await t.q(`insert into shipping_rates (city, area, fee) values ('Quetta', 'Cantt', 0)`)
    const city = await place({}, { city: 'Quetta', area: 'Jinnah Town', phone: '03000000003' })
    const area = await place({}, { city: 'Quetta', area: 'Cantt', phone: '03000000004' })
    const other = await place({}, { city: 'Multan', phone: '03000000005' })
    const ship = async (n: string) =>
      (await t.q<{ shipping: number }>(`select shipping from orders where number = $1`, [n]))[0].shipping
    expect(await ship(city.number)).toBe(500)
    expect(await ship(area.number)).toBe(0)
    expect(await ship(other.number)).toBe(250)
  })

  it('keeps WELCOME10 to first orders', async () => {
    const first = await place({ couponCode: 'welcome10' }, { phone: '03000000006', email: 'new@example.com' })
    expect(first.total).toBeLessThan(1850 + 250)
    expect(
      await fails(`select place_order($1::jsonb)`, [
        orderPayload({ couponCode: 'WELCOME10' }, { phone: '03000000006', email: 'new@example.com' }),
      ]),
    ).toMatch(/first orders only/)
  })

  it('limits a coupon to its categories', async () => {
    await t.q(`insert into coupons (code, type, value, category_slugs) values ('GIFT15', 'percent', 15, '{gift-sets}')`)
    const r = (
      await t.q<{ r: { ok: boolean; message?: string } }>(`select validate_coupon('GIFT15', 1850, $1::jsonb) r`, [
        JSON.stringify([{ variantId: 'p01-220', qty: 1 }]),
      ])
    )[0].r
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/does not apply/)
  })

  it('blocks customers marked Blocked', async () => {
    await t.q(`insert into customer_notes (phone, status) values ('03000000009', 'Blocked')`)
    expect(await fails(`select place_order($1::jsonb)`, [orderPayload({}, { phone: '03000000009' })])).toMatch(
      /BLOCKED/,
    )
  })

  it('limits orders per phone', async () => {
    for (let i = 0; i < 5; i++) await place({}, { phone: '03000000010' })
    expect(await fails(`select place_order($1::jsonb)`, [orderPayload({}, { phone: '03000000010' })])).toMatch(
      /RATE_LIMIT/,
    )
  })
})

describe('colours', () => {
  it('saves the chosen colour and takes stock per size across colours', async () => {
    const before = await stock('p09-s')
    const order = await place(
      {
        lines: [
          { variantId: 'p09-s', colour: 'Ivory', qty: 1 },
          { variantId: 'p09-s', colour: 'Sage', qty: 2 },
        ],
      },
      { phone: '03000000031' },
    )
    const lines = await t.q<{ colour: string; qty: number }>(
      `select colour, qty from order_lines where order_number = $1 order by colour`,
      [order.number],
    )
    expect(lines).toEqual([
      { colour: 'Ivory', qty: 1 },
      { colour: 'Sage', qty: 2 },
    ])
    expect(await stock('p09-s')).toBe(before - 3)
    // Cancelling puts back both colours of the size
    await t.q(`update orders set status = 'Cancelled' where number = $1`, [order.number])
    expect(await stock('p09-s')).toBe(before)
  })

  it('needs one of the product colours, and none for products without colours', async () => {
    const noColour = orderPayload({ lines: [{ variantId: 'p09-s', qty: 1 }] }, { phone: '03000000032' })
    expect(await fails(`select place_order($1::jsonb)`, [noColour])).toMatch(/COLOUR/)
    const unknown = orderPayload(
      { lines: [{ variantId: 'p09-s', colour: 'Purple', qty: 1 }] },
      { phone: '03000000032' },
    )
    expect(await fails(`select place_order($1::jsonb)`, [unknown])).toMatch(/COLOUR/)
    const extra = orderPayload({ lines: [{ variantId: 'p01-220', colour: 'Ivory', qty: 1 }] }, { phone: '03000000032' })
    expect(await fails(`select place_order($1::jsonb)`, [extra])).toMatch(/COLOUR/)
  })

  it('refuses more than the stock of a size, counting every colour', async () => {
    const left = await stock('p09-s')
    const tooMany = orderPayload(
      {
        lines: [
          { variantId: 'p09-s', colour: 'Amber', qty: left },
          { variantId: 'p09-s', colour: 'Ivory', qty: 1 },
        ],
      },
      { phone: '03000000033' },
    )
    expect(await fails(`select place_order($1::jsonb)`, [tooMany])).toMatch(/OUT_OF_STOCK/)
  })
})

describe('WhatsApp ordering', () => {
  const PERMISSION = /permission denied/

  it('closes checkout and online payment to visitors and customers', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      const who = role === 'anon' ? null : BUYER
      await expect(t.asRole(role, who, `select place_order($1::jsonb)`, [orderPayload()])).rejects.toThrow(PERMISSION)
      await expect(
        t.asRole(role, who, `select submit_payment('CND-1', '03001234567', null, 'TID99990001', null)`),
      ).rejects.toThrow(PERMISSION)
      await expect(
        t.asRole(role, who, `select save_cart(gen_random_uuid(), 'a@example.com', null, null, '[]'::jsonb, 0)`),
      ).rejects.toThrow(PERMISSION)
    }
  })

  it('starts with WhatsApp ordering on and finance records off', async () => {
    const [s] = await t.q<{ whatsapp_ordering: boolean; finance_enabled: boolean; whatsapp_country_code: string }>(
      `select whatsapp_ordering, finance_enabled, whatsapp_country_code from store_settings where id = 1`,
    )
    expect(s).toEqual({ whatsapp_ordering: true, finance_enabled: false, whatsapp_country_code: '92' })
    const settings = await t.asRole<{ whatsapp: string }>('anon', null, `select whatsapp from store_settings`)
    expect(settings[0].whatsapp).toMatch(/^92\d{10}$/)
  })

  it('counts an inquiry from a visitor without any personal details, and only staff read them', async () => {
    await t.asRole('anon', null, `select log_whatsapp_inquiry('cart', array['p01', 'p02', 'not-a-product'], 3)`)
    const [row] = await t.q<{ source: string; product_ids: string[]; item_count: number }>(
      `select source, product_ids, item_count from whatsapp_inquiries order by id desc limit 1`,
    )
    expect(row.source).toBe('cart')
    expect([...row.product_ids].sort()).toEqual(['p01', 'p02'])
    expect(row.item_count).toBe(3)
    await expect(t.asRole('anon', null, `select log_whatsapp_inquiry('checkout', '{}', 1)`)).rejects.toThrow(/INVALID/)
    const visitor = await t.asRole<{ n: number }>('anon', null, `select count(*)::int n from whatsapp_inquiries`)
    expect(visitor[0].n).toBe(0)
    const owner = await t.asRole<{ n: number }>(
      'authenticated',
      OWNER,
      `select count(*)::int n from whatsapp_inquiries`,
    )
    expect(owner[0].n).toBeGreaterThan(0)
  })

  it('never turns an inquiry into an order or a finance record', async () => {
    const before = await t.q<{ orders: number; finance: number }>(
      `select (select count(*)::int from orders) orders, (select count(*)::int from finance_entries) finance`,
    )
    await t.asRole('anon', null, `select log_whatsapp_inquiry('product', array['p01'], 2)`)
    const after = await t.q<{ orders: number; finance: number }>(
      `select (select count(*)::int from orders) orders, (select count(*)::int from finance_entries) finance`,
    )
    expect(after).toEqual(before)
  })

  it('keeps finance records to the team, entered by hand', async () => {
    await t.asRole(
      'authenticated',
      OWNER,
      `insert into finance_entries (entry_date, kind, category, amount, note) values
        (current_date, 'Revenue', 'Sales', 3900, '3 candles'), (current_date, 'Expense', 'Packaging', 600, '')`,
    )
    const rows = await t.asRole<{ n: number }>('authenticated', OWNER, `select count(*)::int n from finance_entries`)
    expect(rows[0].n).toBe(2)
    for (const [role, who] of [
      ['anon', null],
      ['authenticated', BUYER],
    ] as const) {
      const seen = await t.asRole<{ n: number }>(role, who, `select count(*)::int n from finance_entries`)
      expect(seen[0].n).toBe(0)
      await expect(
        t.asRole(role, who, `insert into finance_entries (kind, category, amount) values ('Revenue', 'Sales', 1)`),
      ).rejects.toThrow()
    }
    // A category must belong to its type, and amounts are positive
    expect(
      await fails(`insert into finance_entries (kind, category, amount) values ('Revenue', 'Packaging', 100)`),
    ).toMatch(/category/)
    expect(
      await fails(`insert into finance_entries (kind, category, amount) values ('Expense', 'Courier', 0)`),
    ).toMatch(/amount/)
  })

  it('enters hand-made orders as agreed on WhatsApp, and lets older unpaid orders move on', async () => {
    const [{ n }] = await t.asRole<{ n: string }>('authenticated', OWNER, `select admin_create_order($1::jsonb) n`, [
      JSON.stringify({
        status: 'Confirmed',
        customer: { name: 'Sara', phone: '03000000090', city: 'Lahore', area: 'DHA', address: 'House 1' },
        lines: [
          {
            productId: 'p01',
            variantId: 'p01-220',
            name: 'Desi Gulab',
            variant: '220 g',
            qty: 1,
            unitPrice: 1850,
            originalPrice: 1850,
          },
        ],
        subtotal: 1850,
        shipping: 0,
        total: 1850,
      }),
    ])
    const [order] = await t.q<{ payment_method: string }>(`select payment_method from orders where number = $1`, [n])
    expect(order.payment_method).toBe('WhatsApp')
    // An Easypaisa order from the old checkout no longer waits for a verified payment
    const old = await place({}, { phone: '03000000091' })
    await t.q(`update orders set status = 'Confirmed' where number = $1`, [old.number])
    const [moved] = await t.q<{ status: string }>(`select status from orders where number = $1`, [old.number])
    expect(moved.status).toBe('Confirmed')
  })
})

describe('coupons on orders entered from WhatsApp', () => {
  beforeAll(() => t.q(`update variants set stock = stock + 100 where id = 'p01-220'`))

  const create = (phone: string, extra: Record<string, unknown> = {}, qty = 1, email?: string) =>
    t
      .asRole<{ n: string }>('authenticated', OWNER, `select admin_create_order($1::jsonb) n`, [
        JSON.stringify({
          status: 'Confirmed',
          customer: { name: 'Coupon Tester', phone, email, city: 'Lahore', area: 'DHA', address: 'House 9' },
          lines: [{ productId: 'p01', variantId: 'p01-220', qty, unitPrice: 1, originalPrice: 1 }],
          shipping: 250,
          ...extra,
        }),
      ])
      .then(r => r[0].n)
  const order = async (n: string) =>
    (
      await t.q<{
        subtotal: number
        coupon_code: string | null
        coupon_discount: number
        shipping: number
        total: number
      }>(`select subtotal, coupon_code, coupon_discount, shipping, total from orders where number = $1`, [n])
    )[0]
  const used = async (code: string) =>
    (await t.q<{ used: number }>(`select used from coupons where code = $1`, [code]))[0].used
  const price = async () =>
    (
      await t.q<{ p: number }>(
        `select sale_price(va.price, effective_discount(p)) p from variants va join products p on p.id = va.product_id where va.id = 'p01-220'`,
      )
    )[0].p

  it('prices hand-entered orders from the catalogue, not from the dashboard', async () => {
    const n = await create('03000000100')
    const o = await order(n)
    expect(o.subtotal).toBe(await price())
    expect(o.total).toBe(o.subtotal + 250)
  })

  it('works out the discount itself and ignores the one sent with the order', async () => {
    const before = await used('WELCOME10')
    const n = await create('03000000101', { couponCode: 'welcome10', couponDiscount: 99999 }, 2)
    const o = await order(n)
    expect(o.coupon_code).toBe('WELCOME10')
    expect(o.coupon_discount).toBe(Math.min(500, Math.round(o.subtotal * 0.1)))
    expect(o.total).toBe(o.subtotal - o.coupon_discount + o.shipping)
    expect(await used('WELCOME10')).toBe(before + 1)
  })

  it('stops the same customer using a first-order or one-per-customer code again, however the number is written', async () => {
    for (const phone of ['+92 300 0000101', '923000000101', '0300-0000101']) {
      await expect(create(phone, { couponCode: 'WELCOME10' })).rejects.toThrow(/first order|already used/)
    }
    // Matched by email too
    await create('03000000102', {}, 1, 'same@example.com')
    await expect(create('03000000103', { couponCode: 'WELCOME10' }, 1, 'Same@Example.com')).rejects.toThrow(
      /first order/,
    )
  })

  it('refuses unknown, switched off and expired codes, and saves nothing when it does', async () => {
    const orders = async () => (await t.q<{ n: number }>(`select count(*)::int n from orders`))[0].n
    const before = await orders()
    const eid = await used('EID20')
    await expect(create('03000000110', { couponCode: 'EID20' })).rejects.toThrow(/expired/)
    await expect(create('03000000111', { couponCode: 'NOPE' })).rejects.toThrow(/does not exist/)
    await t.q(
      `insert into coupons (code, type, value, description, active) values ('OFFCODE', 'fixed', 300, 'off', false)`,
    )
    await expect(create('03000000112', { couponCode: 'OFFCODE' })).rejects.toThrow(/switched off/)
    expect(await orders()).toBe(before)
    expect(await used('EID20')).toBe(eid)
  })

  it('never gives more uses than the limit', async () => {
    await t.q(
      `insert into coupons (code, type, value, description, max_uses, used) values ('LASTONE', 'fixed', 200, 'last', 5, 4)`,
    )
    await create('03000000120', { couponCode: 'LASTONE' })
    await expect(create('03000000121', { couponCode: 'LASTONE' })).rejects.toThrow(/fully used/)
    expect(await used('LASTONE')).toBe(5)
  })

  it('checks the minimum and only discounts the candles a coupon covers', async () => {
    await expect(create('03000000130', { couponCode: 'FREESHIPPING' }, 1)).rejects.toThrow(/Rs\. 3,000/)
    const n = await create('03000000131', { couponCode: 'FREESHIPPING' }, 2)
    expect((await order(n)).shipping).toBe(0)
    await t.q(
      `insert into coupons (code, type, value, description, product_ids) values ('OTHERONLY', 'percent', 50, 'other', array['p02'])`,
    )
    await expect(create('03000000132', { couponCode: 'OTHERONLY' })).rejects.toThrow(/does not cover/)
  })

  it('gives a use back when the order is cancelled, and takes it again if that is undone', async () => {
    await t.q(`insert into coupons (code, type, value, description, max_uses) values ('ONCE', 'fixed', 100, 'once', 1)`)
    const n = await create('03000000140', { couponCode: 'ONCE' })
    expect(await used('ONCE')).toBe(1)
    await t.q(`update orders set status = 'Cancelled' where number = $1`, [n])
    expect(await used('ONCE')).toBe(0)
    // Cancelling twice gives back only once
    await t.q(`update orders set status = 'Cancelled' where number = $1`, [n])
    expect(await used('ONCE')).toBe(0)
    // The freed use can go to someone else
    const other = await create('03000000141', { couponCode: 'ONCE' })
    await t.q(`update orders set status = 'Cancelled' where number = $1`, [other])
    await t.q(`update orders set status = 'Confirmed' where number = $1`, [n])
    expect(await used('ONCE')).toBe(1)
  })

  it('works the discount out again on edit, and takes the coupon off when the order no longer qualifies', async () => {
    const n = await create('03000000150', { couponCode: 'FREESHIPPING' }, 2)
    const before = await used('FREESHIPPING')
    // A typed discount cannot replace the coupon's
    await t.asRole('authenticated', OWNER, `select admin_edit_order($1, $2::jsonb, 250, 5000, 'more')`, [
      n,
      JSON.stringify([{ variantId: 'p01-220', qty: 3 }]),
    ])
    let o = await order(n)
    expect(o).toMatchObject({ coupon_code: 'FREESHIPPING', coupon_discount: 0, shipping: 0 })
    await t.asRole('authenticated', OWNER, `select admin_edit_order($1, $2::jsonb, 250, 0, 'less')`, [
      n,
      JSON.stringify([{ variantId: 'p01-220', qty: 1 }]),
    ])
    o = await order(n)
    expect(o).toMatchObject({ coupon_code: null, coupon_discount: 0, shipping: 250 })
    expect(await used('FREESHIPPING')).toBe(before - 1)
  })

  it('keeps codes away from visitors', async () => {
    await expect(t.asRole('anon', null, `select validate_coupon('WELCOME10', 5000)`)).rejects.toThrow(
      /permission denied/,
    )
    await expect(t.asRole('anon', null, `select claim_coupon('WELCOME10', 'CND-1')`)).rejects.toThrow(
      /permission denied/,
    )
    const rows = await t.asRole<{ n: number }>('anon', null, `select count(*)::int n from coupons`)
    expect(rows[0].n).toBe(0)
  })
})

describe('after checkout', () => {
  it('restocks a cancelled order once and writes the stock history', async () => {
    const order = await place({ lines: [{ variantId: 'p03-220', qty: 2 }] }, { phone: '03000000011' })
    const afterOrder = await stock('p03-220')
    await t.q(`update orders set status = 'Cancelled' where number = $1`, [order.number])
    expect(await stock('p03-220')).toBe(afterOrder + 2)
    await t.q(`update orders set payment_status = 'Paid', status = 'Confirmed' where number = $1`, [order.number])
    await t.q(`update orders set status = 'Cancelled' where number = $1`, [order.number])
    expect(await stock('p03-220')).toBe(afterOrder + 2)
    const history = await t.q<{ reason: string; change: number }>(
      `select reason, change from stock_movements where order_number = $1 order by id`,
      [order.number],
    )
    expect(history.map(h => `${h.reason} ${h.change}`)).toEqual(['Order placed -2', 'Order cancelled 2'])
  })

  it('restocks a returned order', async () => {
    const order = await place({ lines: [{ variantId: 'p03-220', qty: 1 }] }, { phone: '03000000012' })
    const before = await stock('p03-220')
    await t.q(`update orders set status = 'Returned' where number = $1`, [order.number])
    expect(await stock('p03-220')).toBe(before + 1)
  })

  it('lets the customer ask to cancel before dispatch only', async () => {
    const order = await place({}, { phone: '03000000013' })
    expect(
      (
        await t.q<{ n: string }>(`select request_cancellation($1, '03000000013', null, 'Ordered twice') n`, [
          order.number,
        ])
      )[0].n,
    ).toBe(order.number)
    const row = (await t.q<{ status: string }>(`select status from orders where number = $1`, [order.number]))[0]
    expect(row.status).toBe('Cancellation Requested')
    expect(await fails(`select request_cancellation($1, '03009999999')`, [order.number])).toMatch(/INVALID/)
    await t.q(`update orders set payment_status = 'Paid', status = 'Dispatched' where number = $1`, [order.number])
    expect(await fails(`select request_cancellation($1, '03000000013')`, [order.number])).toMatch(/TOO_LATE/)
  })

  it('edits an order and moves the stock with it', async () => {
    const order = await place({ lines: [{ variantId: 'p01-220', qty: 1 }] }, { phone: '03000000014' })
    const rose = await stock('p01-220')
    const chai = await stock('p02-220')
    await t.q(`update auth.ctx set uid = $1, email = $2`, [OWNER.id, OWNER.email])
    await t.db.query(`select admin_edit_order($1, $2::jsonb, 200, 0, 'Swapped on WhatsApp')`, [
      order.number,
      JSON.stringify([{ variantId: 'p02-220', qty: 2 }]),
    ])
    expect(await stock('p01-220')).toBe(rose + 1)
    expect(await stock('p02-220')).toBe(chai - 2)
    const row = (
      await t.q<{ subtotal: number; total: number }>(`select subtotal, total from orders where number = $1`, [
        order.number,
      ])
    )[0]
    expect(row.subtotal).toBe(2 * 1403)
    expect(row.total).toBe(2 * 1403 + 200)
  })

  it('gives every order an invoice number', async () => {
    const order = await place({}, { phone: '03000000015' })
    const json = (
      await t.q<{ r: { invoiceNumber: number } }>(`select get_order($1, $2::uuid) r`, [order.number, order.accessToken])
    )[0].r
    expect(json.invoiceNumber).toBeGreaterThan(1000)
  })

  it('remembers carts and marks them recovered', async () => {
    const cart = '33333333-3333-3333-3333-333333333333'
    await t.q(`select save_cart($1::uuid, 'cart@example.com', 'Cart Person', null, $2::jsonb, 1850)`, [
      cart,
      JSON.stringify([{ productId: 'p01', variantId: 'p01-220', qty: 1 }]),
    ])
    expect((await t.q<{ items: unknown[] }>(`select get_cart($1::uuid) items`, [cart]))[0].items).toHaveLength(1)
    await place({ cartId: cart }, { phone: '03000000016', email: 'cart@example.com' })
    expect((await t.q<{ items: unknown }>(`select get_cart($1::uuid) items`, [cart]))[0].items).toBeNull()
  })
})

describe('reviews', () => {
  it('sends a review back to moderation after three reports', async () => {
    await t.q(`select report_review('r1', 'spam')`)
    await t.q(`select report_review('r1', 'rude')`)
    await t.q(`select report_review('r1', 'fake')`)
    const r = (await t.q<{ status: string; reports: number }>(`select status, reports from reviews where id = 'r1'`))[0]
    expect(r).toEqual({ status: 'Pending', reports: 3 })
  })
})

describe('row level security', () => {
  it('hides private tables from visitors', async () => {
    for (const table of [
      'coupons',
      'orders',
      'customer_notes',
      'stock_movements',
      'carts',
      'email_log',
      'whatsapp_log',
      'team_members',
    ]) {
      const rows = await t.asRole<{ n: number }>('anon', null, `select count(*)::int n from ${table}`)
      expect(rows[0].n, table).toBe(0)
    }
  })

  it('shows public content', async () => {
    const products = await t.asRole<{ n: number }>('anon', null, `select count(*)::int n from products`)
    expect(products[0].n).toBeGreaterThan(5)
    const content = await t.asRole<{ n: number }>('anon', null, `select count(*)::int n from site_content`)
    expect(content[0].n).toBeGreaterThan(0)
  })

  it('stops customers editing the shop', async () => {
    const rows = await t.asRole('authenticated', BUYER, `update store_settings set shipping_fee = 0 returning id`)
    expect(rows).toHaveLength(0)
    await expect(t.asRole('authenticated', BUYER, `select adjust_stock('p01-220', 999, 'hack')`)).rejects.toThrow(
      /FORBIDDEN/,
    )
  })

  it('lets the administrator adjust stock with a reason', async () => {
    await t.asRole('authenticated', OWNER, `select adjust_stock('p01-220', 40, 'New batch poured')`)
    expect(await stock('p01-220')).toBe(40)
    const last = (
      await t.q<{ reason: string }>(
        `select reason from stock_movements where variant_id = 'p01-220' order by id desc limit 1`,
      )
    )[0]
    expect(last.reason).toBe('New batch poured')
  })
})

describe('team and dashboard access', () => {
  const MANAGER = { id: '33333333-3333-3333-3333-333333333333', email: 'payments@example.com' }

  it('links a team member to the account that already uses their email', async () => {
    await t.q(`insert into auth.users (id, email) values ($1, $2)`, [MANAGER.id, MANAGER.email])
    await t.asRole(
      'authenticated',
      OWNER,
      `insert into team_members (name, email, role, modules) values ('Pay Checker', $1, 'Manager', '{COD payments}')`,
      [MANAGER.email],
    )
    const row = (
      await t.q<{ user_id: string }>(`select user_id from team_members where email = $1`, [MANAGER.email])
    )[0]
    expect(row.user_id).toBe(MANAGER.id)
  })

  it('lets a Payments manager approve payments under either module name', async () => {
    const order = await place({}, { phone: '03000000041' })
    await t.asRole('authenticated', MANAGER, `select admin_review_payment($1, true)`, [order.number])
    const row = (
      await t.q<{ payment_status: string }>(`select payment_status from orders where number = $1`, [order.number])
    )[0]
    expect(row.payment_status).toBe('Paid')
    await t.q(`update team_members set modules = '{Payments}' where email = $1`, [MANAGER.email])
    const seen = await t.asRole<{ n: number }>('authenticated', MANAGER, `select count(*)::int n from orders`)
    expect(seen[0].n).toBeGreaterThan(0)
  })

  it('lets staff mark an inbox message as handled with an upsert', async () => {
    const [m] = await t.q<{ id: string }>(
      `insert into contact_messages (name, contact, message) values ('Rabia', '03001112222', 'Do you make wedding favours?') returning id`,
    )
    const saved = await t.asRole<{ handled: boolean }>(
      'authenticated',
      OWNER,
      `insert into contact_messages (id, name, contact, message, handled) values ($1, 'Rabia', '03001112222', 'Do you make wedding favours?', true)
       on conflict (id) do update set handled = excluded.handled returning handled`,
      [m.id],
    )
    expect(saved[0].handled).toBe(true)
  })
})
