-- WhatsApp ordering replaces checkout and online payment.
--
-- Customers browse, fill a cart and send their order to the business on
-- WhatsApp (click-to-chat). Nothing is ordered or paid on the website, and
-- delivery charges are agreed in the chat.
--
-- This migration:
--   * adds the WhatsApp ordering settings and the optional finance switch
--   * adds an optional, manually entered finance ledger (off by default)
--   * counts WhatsApp inquiry clicks, which are never orders or sales
--   * closes the public checkout and payment functions
--
-- Nothing is deleted: past orders, payments and their history stay readable
-- in the dashboard.

-- ---------- Settings ----------

alter table public.store_settings
  -- Buy now and the cart open WhatsApp only while this is on
  add column whatsapp_ordering boolean not null default true,
  -- Country calling code the WhatsApp number belongs to, digits only (92 for Pakistan)
  add column whatsapp_country_code text not null default '92'
    check (whatsapp_country_code ~ '^[1-9][0-9]{0,3}$'),
  -- Optional first line of every WhatsApp order message. Empty uses the built-in greeting.
  add column whatsapp_order_message text not null default ''
    check (char_length(whatsapp_order_message) <= 300),
  -- Optional finance records. Off until the owner switches it on.
  add column finance_enabled boolean not null default false;

-- The old announcement told customers to pay online
update public.store_settings
  set announcement = 'Order on WhatsApp. Delivery across Pakistan, charges confirmed in the chat.'
  where announcement ilike '%easypaisa%';

-- The starting FAQ and policies explained Easypaisa checkout. Text the owner
-- has rewritten (it no longer has that sentence) is left alone.
update public.site_content
  set value = '[{"q":"How do I order?","a":"Choose your candles and press Buy now, or add a few to your cart and press Continue with WhatsApp. WhatsApp opens with your order written out: check it and press send. We reply to confirm availability, the delivery charge and how to pay. Nothing is charged on this website."},{"q":"How long does delivery take?","a":"Orders leave our studio within 2 working days. Delivery takes 2 to 4 working days in major cities and up to 6 elsewhere."},{"q":"How much is delivery?","a":"It depends on your city and the size of your order. We tell you the exact delivery charge on WhatsApp before your order is confirmed."},{"q":"How do I track my order?","a":"When your order is dispatched we email you the courier name and tracking ID. Open that email, copy the tracking ID and paste it on the courier’s official website. Our Track order page links to every courier we use."},{"q":"Can I cancel or change my order?","a":"Yes, until it is dispatched. Message us on WhatsApp with your order number and we will sort it out."},{"q":"My candle arrived damaged. What now?","a":"Send us a photo on WhatsApp within 48 hours of delivery. We will replace it or refund you, whichever you prefer."},{"q":"What wax do you use?","a":"Most of our candles are soy wax with cotton or wooden wicks. Pillars and tapers use firmer blends so they hold their shape. Each product page lists exactly what is inside."},{"q":"Do you take custom or bulk orders?","a":"We do, for weddings, corporate gifts and Eid. Tell us the quantity and date on WhatsApp and we will send a quote."}]'::jsonb
  where key = 'faqs' and value::text ilike '%Every order is paid by Easypaisa%';

update public.site_content
  set value = '{"shipping":{"title":"Shipping policy","intro":"We deliver across Pakistan through trusted courier companies.","sections":[{"heading":"Delivery charges","body":["Delivery charges depend on your city and order. We confirm the exact charge on WhatsApp before your order is confirmed."]},{"heading":"Delivery time","body":["We confirm every order by phone or WhatsApp before packing it.","Orders are dispatched within 2 working days of confirmation and usually arrive 2 to 4 working days after that."]},{"heading":"Tracking","body":["Once your order is dispatched we send you the courier name and tracking number. Use that number on the courier’s official website to follow your parcel."]}]},"returns":{"title":"Returns and refunds","intro":"We want you to be happy with every candle you light.","sections":[{"heading":"Damaged or wrong items","body":["If your order arrives damaged or incorrect, send us a photo on WhatsApp within 48 hours of delivery.","We will send a replacement at no cost, or refund the amount you paid."]},{"heading":"Change of mind","body":["Unused candles in their original packaging can be returned within 7 days. Return delivery is paid by the customer.","Candles that have been lit cannot be returned."]},{"heading":"Refunds","body":["Refunds are sent by bank transfer, JazzCash or Easypaisa within 5 working days of us receiving the return."]}]},"privacy":{"title":"Privacy policy","intro":"We collect only what we need to deliver your order.","sections":[{"heading":"What we collect","body":["Your name, phone number and delivery address, and your email address if you choose to give it."]},{"heading":"How we use it","body":["To confirm, deliver and support your order.","We send marketing emails only if you opt in, and you can unsubscribe at any time."]},{"heading":"Who we share it with","body":["Only the courier company delivering your parcel. We never sell customer information."]}]},"terms":{"title":"Terms and conditions","intro":"The basics of ordering from Candle Lit Studio.","sections":[{"heading":"Orders","body":["An order is confirmed once we have verified it with you by phone or WhatsApp.","We may cancel orders we cannot verify, or that we cannot fulfil because of stock."]},{"heading":"Prices","body":["All prices are in Pakistani Rupees and include applicable taxes. Delivery charges are confirmed separately on WhatsApp."]},{"heading":"Payment","body":["Orders are placed on WhatsApp. Nothing is paid on this website.","When we confirm your order we agree the total, delivery included, and how you will pay."]}]}}'::jsonb
  where key = 'policies' and value::text ilike '%Every order is paid by Easypaisa%';

-- ---------- Finance records (optional, entered by hand) ----------

create table public.finance_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null default current_date,
  kind text not null check (kind in ('Revenue', 'Expense')),
  category text not null,
  -- Whole rupees
  amount integer not null check (amount > 0 and amount <= 100000000),
  note text not null default '' check (char_length(note) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  constraint finance_entries_category_check check (
    (kind = 'Revenue' and category in ('Sales', 'Other income'))
    or (kind = 'Expense' and category in ('Product costs', 'Packaging', 'Courier', 'Marketing', 'Other expenses'))
  )
);

create index finance_entries_date_idx on public.finance_entries (entry_date desc);

alter table public.finance_entries enable row level security;

-- Administrators, and managers given the Finance module
create policy "staff manage finance" on public.finance_entries for all
  using (public.staff_can('Finance')) with check (public.staff_can('Finance'));

-- ---------- WhatsApp inquiry clicks ----------

-- One row each time a customer opens WhatsApp from Buy now or the cart.
-- An inquiry is not an order: the customer may never send the message.
-- No personal details are kept.
create table public.whatsapp_inquiries (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null check (source in ('product', 'cart')),
  product_ids text[] not null default '{}',
  item_count integer not null check (item_count between 1 and 100000)
);

create index whatsapp_inquiries_at_idx on public.whatsapp_inquiries (at desc);

alter table public.whatsapp_inquiries enable row level security;

create policy "staff read inquiries" on public.whatsapp_inquiries for select using (public.is_staff());

-- The storefront records a click through this function only
create or replace function public.log_whatsapp_inquiry(source text, product_ids text[], item_count integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if source not in ('product', 'cart') or item_count < 1 or coalesce(cardinality(product_ids), 0) > 200 then
    raise exception 'INVALID';
  end if;
  -- Keeps a script from filling the table
  perform public.throttle('wa-inquiry:all', 3000, interval '1 hour');
  insert into public.whatsapp_inquiries (source, product_ids, item_count)
  values (
    log_whatsapp_inquiry.source,
    -- Only products that exist are kept
    coalesce((select array_agg(distinct p.id) from public.products p where p.id = any (log_whatsapp_inquiry.product_ids)), '{}'),
    least(log_whatsapp_inquiry.item_count, 100000)
  );
end;
$$;

revoke execute on function public.log_whatsapp_inquiry(text, text[], integer) from public;
grant execute on function public.log_whatsapp_inquiry(text, text[], integer) to anon, authenticated;

-- ---------- Checkout and online payment are retired ----------

-- Customers can no longer place or pay for orders through the website
revoke execute on function public.place_order(jsonb) from public, anon, authenticated;
revoke execute on function public.submit_payment(text, text, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.resubmit_payment(text, text, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.log_payment_activity(text, text, uuid, text) from public, anon, authenticated;
revoke execute on function public.save_cart(uuid, text, text, text, jsonb, integer) from public, anon, authenticated;

drop policy if exists "shoppers upload payment screenshots" on storage.objects;

-- Orders no longer wait for a verified online payment before they move on
drop trigger if exists orders_payment_gate on public.orders;

-- Payment emails have nothing left to send
update public.message_templates set active = false
  where id in ('e-payment-approved', 'e-payment-rejected', 'e-owner-payment', 'e-payment-reminder');

-- Orders the team enters by hand were agreed on WhatsApp, not paid online
create or replace function public.admin_create_order(payload jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  cust jsonb := payload -> 'customer';
  v_number text;
  line jsonb;
begin
  if not public.staff_can('Orders') then raise exception 'FORBIDDEN'; end if;

  insert into public.orders (
    number, source, placed_at, status, customer_name, customer_phone, customer_email, city, area,
    address, landmark, postal_code, customer_notes, subtotal, coupon_code, coupon_discount, shipping, total,
    payment_method, payment_status
  ) values (
    coalesce(nullif(payload ->> 'number', ''), 'CND-' || nextval('public.order_number_seq')),
    'manual',
    coalesce((payload ->> 'placedAt')::timestamptz, now()),
    coalesce((payload ->> 'status')::public.order_status, 'Confirmed'),
    trim(cust ->> 'name'),
    cust ->> 'phone',
    nullif(lower(trim(cust ->> 'email')), ''),
    cust ->> 'city',
    coalesce(cust ->> 'area', ''),
    cust ->> 'address',
    nullif(cust ->> 'landmark', ''),
    nullif(cust ->> 'postalCode', ''),
    nullif(cust ->> 'notes', ''),
    (payload ->> 'subtotal')::integer,
    nullif(payload ->> 'couponCode', ''),
    coalesce((payload ->> 'couponDiscount')::integer, 0),
    coalesce((payload ->> 'shipping')::integer, 0),
    (payload ->> 'total')::integer,
    'WhatsApp',
    'Pending Collection'
  )
  returning number into v_number;

  for line in select * from jsonb_array_elements(payload -> 'lines') loop
    insert into public.order_lines (order_number, product_id, variant_id, name, variant_label, colour, qty, unit_price, original_price)
    values (
      v_number,
      nullif(line ->> 'productId', ''),
      coalesce(nullif(line ->> 'variantId', ''), (select va.id from public.variants va
        where va.product_id = line ->> 'productId' and va.label = line ->> 'variant' limit 1)),
      line ->> 'name',
      line ->> 'variant',
      nullif(trim(line ->> 'colour'), ''),
      (line ->> 'qty')::integer,
      (line ->> 'unitPrice')::integer,
      (line ->> 'originalPrice')::integer
    );
  end loop;

  perform set_config('app.stock_reason', 'Manual order', true);
  perform set_config('app.stock_order', v_number, true);
  update public.variants va set stock = greatest(0, va.stock - l.qty)
    from (select ol.variant_id, sum(ol.qty)::integer as qty from public.order_lines ol
            where ol.order_number = v_number group by 1) l where l.variant_id = va.id;
  perform set_config('app.stock_reason', '', true);
  perform set_config('app.stock_order', '', true);
  update public.products p set sold = p.sold + s.qty
    from (select product_id, sum(qty) as qty from public.order_lines where order_number = v_number group by 1) s
    where p.id = s.product_id;
  if payload ->> 'couponCode' is not null then
    update public.coupons set used = used + 1 where code = payload ->> 'couponCode';
  end if;

  insert into public.order_events (order_number, text, at, actor)
  select v_number, e ->> 'text', coalesce((e ->> 'at')::timestamptz, now()), auth.uid()
  from jsonb_array_elements(coalesce(payload -> 'history', '[]'::jsonb)) e;

  return v_number;
end;
$$;
