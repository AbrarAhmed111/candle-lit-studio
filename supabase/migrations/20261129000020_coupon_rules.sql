-- Coupons, enforced in the database.
--
-- With WhatsApp ordering, customers mention a code in the chat and the team
-- enters the order by hand. Before this migration the dashboard decided the
-- discount itself and the database simply counted a use, so a code could be
-- used after it expired, past its limit, twice by the same customer, on a
-- non-first order, or with a discount larger than the coupon allows.
--
-- Now:
--   * claim_coupon() checks every rule and works out the discount itself,
--     inside the same transaction that saves the order. The coupon row is
--     locked, so two orders cannot both take the last use.
--   * Customers are matched by mobile number in any format (0300…, +92 300…,
--     92300…) and by email, so the same person cannot slip past a per-customer
--     or first-order rule by writing their number differently.
--   * Hand-entered orders are priced from the catalogue, not from the browser.
--   * A cancelled order gives its use back. Undoing the cancellation takes it again.
--   * Editing an order with a coupon works the discount out again; if the
--     order no longer qualifies, the coupon comes off and its use is returned.
--   * validate_coupon() is closed to visitors: the storefront no longer checks
--     codes, so nobody can probe for valid ones.

-- ---------- Phone numbers in one form ----------

-- 03XXXXXXXXX for Pakistani mobiles in any common format, digits otherwise
create or replace function public.normal_phone(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when d ~ '^(0092|92|0)?3[0-9]{9}$' then '0' || right(d, 10)
    else nullif(d, '')
  end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

create index if not exists orders_normal_phone_idx on public.orders (public.normal_phone(customer_phone));

-- ---------- Claiming a coupon for an order ----------

alter table public.orders
  -- Set once a cancelled order has given its coupon use back
  add column coupon_released boolean not null default false;

-- Checks every rule of a coupon against an order's saved lines and customer,
-- takes one use and returns { code, type, discount }. Raises COUPON: <reason>.
-- Internal: only the order functions call it.
create or replace function public.claim_coupon(p_code text, p_order text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.coupons;
  o public.orders;
  v_subtotal integer;
  v_base integer;
  v_discount integer := 0;
  v_prior integer;
  v_used_by_customer integer;
  v_phone text;
  v_today date := (now() at time zone 'Asia/Karachi')::date;
begin
  -- The lock makes a second order wait here until the first has finished
  select * into c from public.coupons where code = upper(trim(p_code)) for update;
  if not found or not c.active then
    raise exception 'COUPON: % does not exist or is switched off.', upper(trim(p_code));
  end if;
  if c.expires_at is not null and c.expires_at < v_today then
    raise exception 'COUPON: % expired on %.', c.code, to_char(c.expires_at, 'FMDD Mon YYYY');
  end if;
  if c.max_uses is not null and c.used >= c.max_uses then
    raise exception 'COUPON: % has been fully used.', c.code;
  end if;

  select * into o from public.orders where number = p_order;
  if not found then raise exception 'INVALID: order'; end if;
  v_phone := public.normal_phone(o.customer_phone);

  select coalesce(sum(l.unit_price * l.qty), 0) into v_subtotal
    from public.order_lines l where l.order_number = o.number;
  if c.min_cart is not null and v_subtotal < c.min_cart then
    raise exception 'COUPON: % needs candles worth Rs. % or more.', c.code, to_char(c.min_cart, 'FM999,999,999');
  end if;

  -- Only the candles the coupon covers count towards its discount
  if cardinality(c.product_ids) > 0 or cardinality(c.category_slugs) > 0 then
    select coalesce(sum(l.unit_price * l.qty), 0) into v_base
      from public.order_lines l
      join public.products p on p.id = l.product_id
      where l.order_number = o.number
        and (p.id = any (c.product_ids) or p.categories && c.category_slugs);
    if v_base = 0 then
      raise exception 'COUPON: % does not cover any candle in this order.', c.code;
    end if;
  else
    v_base := v_subtotal;
  end if;

  -- The same customer, however the number or email was written. Cancelled orders do not count.
  select count(*), count(*) filter (where x.coupon_code = c.code)
    into v_prior, v_used_by_customer
    from public.orders x
    where x.number <> o.number
      and x.status <> 'Cancelled'
      and (
        (v_phone is not null and public.normal_phone(x.customer_phone) = v_phone)
        or (o.customer_email is not null and lower(x.customer_email) = lower(o.customer_email))
      );
  if c.first_order_only and v_prior > 0 then
    raise exception 'COUPON: % is for a customer''s first order only, and % has ordered before.', c.code, o.customer_name;
  end if;
  if c.per_customer_limit is not null and v_used_by_customer >= c.per_customer_limit then
    raise exception 'COUPON: % has already used % (limit % per customer).', o.customer_name, c.code, c.per_customer_limit;
  end if;

  if c.type = 'percent' then
    v_discount := round(v_base * c.value / 100.0)::integer;
    if c.max_discount is not null then v_discount := least(v_discount, c.max_discount); end if;
  elsif c.type = 'fixed' then
    v_discount := least(c.value, v_base);
  end if;
  v_discount := least(greatest(v_discount, 0), v_subtotal);

  update public.coupons set used = used + 1 where code = c.code;
  return jsonb_build_object('code', c.code, 'type', c.type, 'discount', v_discount);
end;
$$;

revoke execute on function public.claim_coupon(text, text) from public, anon, authenticated;

-- The discount a coupon gives an order's current lines, without the
-- customer rules or a new use. Null when the order no longer qualifies.
create or replace function public.coupon_discount_now(p_code text, p_order text)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.coupons;
  v_subtotal integer;
  v_base integer;
  v_discount integer := 0;
begin
  select * into c from public.coupons where code = p_code;
  if not found then return null; end if;
  select coalesce(sum(l.unit_price * l.qty), 0) into v_subtotal from public.order_lines l where l.order_number = p_order;
  if c.min_cart is not null and v_subtotal < c.min_cart then return null; end if;
  if cardinality(c.product_ids) > 0 or cardinality(c.category_slugs) > 0 then
    select coalesce(sum(l.unit_price * l.qty), 0) into v_base
      from public.order_lines l join public.products p on p.id = l.product_id
      where l.order_number = p_order and (p.id = any (c.product_ids) or p.categories && c.category_slugs);
    if v_base = 0 then return null; end if;
  else
    v_base := v_subtotal;
  end if;
  if c.type = 'percent' then
    v_discount := round(v_base * c.value / 100.0)::integer;
    if c.max_discount is not null then v_discount := least(v_discount, c.max_discount); end if;
  elsif c.type = 'fixed' then
    v_discount := least(c.value, v_base);
  end if;
  return least(greatest(v_discount, 0), v_subtotal);
end;
$$;

revoke execute on function public.coupon_discount_now(text, text) from public, anon, authenticated;

-- ---------- Cancelling gives the use back ----------

create or replace function public.release_cancelled_coupon()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.coupon_code is null then return new; end if;
  if new.status = 'Cancelled' and old.status <> 'Cancelled' and not old.coupon_released then
    update public.coupons set used = greatest(0, used - 1) where code = new.coupon_code;
    new.coupon_released := true;
  elsif old.status = 'Cancelled' and new.status <> 'Cancelled' and old.coupon_released then
    -- The cancellation was undone: the order uses the coupon again
    update public.coupons set used = used + 1 where code = new.coupon_code;
    new.coupon_released := false;
  end if;
  return new;
end;
$$;

create trigger orders_release_coupon before update of status on public.orders
  for each row execute function public.release_cancelled_coupon();

-- Uses already counted by orders that were cancelled before this migration
with released as (
  select coupon_code, count(*)::integer as n
  from public.orders
  where status = 'Cancelled' and coupon_code is not null and not coupon_released
  group by coupon_code
)
update public.coupons c set used = greatest(0, c.used - r.n) from released r where c.code = r.coupon_code;

update public.orders set coupon_released = true where status = 'Cancelled' and coupon_code is not null;

-- ---------- The storefront no longer checks codes ----------

revoke execute on function public.validate_coupon(text, integer, jsonb, text, text) from public, anon, authenticated;

-- ---------- Orders entered by hand ----------

-- Prices come from the catalogue. The coupon is checked and its discount
-- worked out here, never taken from the dashboard. The delivery charge is the
-- one agreed with the customer on WhatsApp.
create or replace function public.admin_create_order(payload jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  cust jsonb := payload -> 'customer';
  v_number text;
  v_phone text := public.normal_phone(payload -> 'customer' ->> 'phone');
  v_subtotal integer;
  v_shipping integer := greatest(0, coalesce((payload ->> 'shipping')::integer, 0));
  v_coupon jsonb;
  v_discount integer := 0;
  line jsonb;
  v record;
  v_colour text;
begin
  if not public.staff_can('Orders') then raise exception 'FORBIDDEN'; end if;
  if v_phone is null or v_phone !~ '^03[0-9]{9}$' then raise exception 'INVALID: phone'; end if;
  if jsonb_typeof(payload -> 'lines') <> 'array' or jsonb_array_length(payload -> 'lines') = 0 then
    raise exception 'INVALID: lines';
  end if;

  insert into public.orders (
    number, source, placed_at, status, customer_name, customer_phone, customer_email, city, area,
    address, landmark, postal_code, customer_notes, subtotal, coupon_discount, shipping, total,
    payment_method, payment_status
  ) values (
    coalesce(nullif(payload ->> 'number', ''), 'CND-' || nextval('public.order_number_seq')),
    'manual',
    coalesce((payload ->> 'placedAt')::timestamptz, now()),
    coalesce((payload ->> 'status')::public.order_status, 'Confirmed'),
    trim(cust ->> 'name'),
    v_phone,
    nullif(lower(trim(cust ->> 'email')), ''),
    cust ->> 'city',
    coalesce(cust ->> 'area', ''),
    cust ->> 'address',
    nullif(cust ->> 'landmark', ''),
    nullif(cust ->> 'postalCode', ''),
    nullif(cust ->> 'notes', ''),
    0, 0, v_shipping, v_shipping,
    'WhatsApp',
    'Pending Collection'
  )
  returning number into v_number;

  for line in select * from jsonb_array_elements(payload -> 'lines') loop
    if coalesce((line ->> 'qty')::integer, 0) < 1 then raise exception 'INVALID: quantity'; end if;
    select va.id, va.label, va.price, p.id as product_id, p.name, p.colours, public.effective_discount(p) as discount
      into v
      from public.variants va join public.products p on p.id = va.product_id
      where va.id = coalesce(nullif(line ->> 'variantId', ''), (select x.id from public.variants x
        where x.product_id = line ->> 'productId' and x.label = line ->> 'variant' limit 1));
    if not found then raise exception 'NOT_AVAILABLE: %', coalesce(line ->> 'name', 'a candle'); end if;
    v_colour := nullif(trim(line ->> 'colour'), '');
    if (jsonb_array_length(v.colours) = 0 and v_colour is not null)
       or (jsonb_array_length(v.colours) > 0 and not exists (
         select 1 from jsonb_array_elements(v.colours) pc where pc ->> 'name' = v_colour)) then
      raise exception 'COLOUR: Choose one of the colours of %.', v.name;
    end if;
    insert into public.order_lines (order_number, product_id, variant_id, name, variant_label, colour, qty, unit_price, original_price)
    values (v_number, v.product_id, v.id, v.name, v.label, v_colour, (line ->> 'qty')::integer,
            public.sale_price(v.price, v.discount), v.price);
  end loop;

  select coalesce(sum(unit_price * qty), 0) into v_subtotal from public.order_lines where order_number = v_number;

  if nullif(trim(payload ->> 'couponCode'), '') is not null then
    v_coupon := public.claim_coupon(payload ->> 'couponCode', v_number);
    v_discount := (v_coupon ->> 'discount')::integer;
    if v_coupon ->> 'type' = 'free_shipping' then v_shipping := 0; end if;
  end if;

  update public.orders set
    subtotal = v_subtotal,
    coupon_code = v_coupon ->> 'code',
    coupon_discount = v_discount,
    shipping = v_shipping,
    total = v_subtotal - v_discount + v_shipping
  where number = v_number;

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

  insert into public.order_events (order_number, text, at, actor)
  select v_number, e ->> 'text', coalesce((e ->> 'at')::timestamptz, now()), auth.uid()
  from jsonb_array_elements(coalesce(payload -> 'history', '[]'::jsonb)) e;
  if v_coupon is not null then
    insert into public.order_events (order_number, text, actor)
    values (v_number, 'Coupon ' || (v_coupon ->> 'code') || ' applied: Rs. ' || to_char(v_discount, 'FM999,999,999') || ' off', auth.uid());
  end if;

  return v_number;
end;
$$;

-- ---------- Editing an order ----------

-- A coupon order's discount follows the coupon. Other orders keep the
-- discount the team typed.
create or replace function public.admin_edit_order(order_number text, lines jsonb, shipping integer, discount integer, note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_subtotal integer;
  v_discount integer;
  v_shipping integer := greatest(0, admin_edit_order.shipping);
  v_coupon_dropped boolean := false;
  c public.coupons;
begin
  if not public.staff_can('Orders') then raise exception 'FORBIDDEN'; end if;
  select * into o from public.orders where number = admin_edit_order.order_number for update;
  if not found then raise exception 'INVALID: order'; end if;
  if o.status in ('Dispatched', 'Delivered', 'Cancelled', 'Returned', 'Failed Delivery') then
    raise exception 'INVALID: order already dispatched or closed';
  end if;
  if jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0 then raise exception 'INVALID: lines'; end if;

  -- Put the old quantities back, then take the new ones
  perform set_config('app.stock_order', o.number, true);
  perform set_config('app.stock_reason', 'Order edited', true);
  update public.variants va set stock = va.stock + l.qty
    from (select ol.variant_id, sum(ol.qty)::integer as qty from public.order_lines ol
            where ol.order_number = o.number group by 1) l where l.variant_id = va.id;
  delete from public.order_lines l where l.order_number = o.number;

  insert into public.order_lines (order_number, product_id, variant_id, name, variant_label, colour, qty, unit_price, original_price)
  select o.number, p.id, va.id, p.name, va.label, nullif(trim(l ->> 'colour'), ''), (l ->> 'qty')::integer,
         greatest(0, coalesce((l ->> 'unitPrice')::integer, public.sale_price(va.price, public.effective_discount(p)))), va.price
  from jsonb_array_elements(lines) l
  join public.variants va on va.id = l ->> 'variantId'
  join public.products p on p.id = va.product_id
  where (l ->> 'qty')::integer > 0;

  if exists (
    select 1 from (select ol.variant_id, sum(ol.qty)::integer as qty from public.order_lines ol
                   where ol.order_number = o.number group by 1) l
    join public.variants va on va.id = l.variant_id
    where va.stock < l.qty
  ) then
    raise exception 'OUT_OF_STOCK: not enough stock for this change';
  end if;
  update public.variants va set stock = va.stock - l.qty
    from (select ol.variant_id, sum(ol.qty)::integer as qty from public.order_lines ol
            where ol.order_number = o.number group by 1) l where l.variant_id = va.id;
  perform set_config('app.stock_reason', '', true);
  perform set_config('app.stock_order', '', true);

  select coalesce(sum(unit_price * qty), 0) into v_subtotal from public.order_lines l where l.order_number = o.number;

  if o.coupon_code is not null then
    v_discount := public.coupon_discount_now(o.coupon_code, o.number);
    if v_discount is null then
      -- No longer qualifies: the coupon comes off and its use is returned
      update public.coupons set used = greatest(0, used - 1) where code = o.coupon_code;
      v_discount := 0;
      v_coupon_dropped := true;
    else
      select * into c from public.coupons where code = o.coupon_code;
      if c.type = 'free_shipping' then v_shipping := 0; end if;
    end if;
  else
    v_discount := least(greatest(0, admin_edit_order.discount), v_subtotal);
  end if;

  update public.orders set
    subtotal = v_subtotal,
    coupon_code = case when v_coupon_dropped then null else o.coupon_code end,
    coupon_discount = v_discount,
    shipping = v_shipping,
    total = v_subtotal - v_discount + v_shipping
  where number = o.number;

  insert into public.order_events (order_number, text, actor)
  values (o.number, 'Order edited' || coalesce(': ' || nullif(trim(note), ''), ''), auth.uid());
  if v_coupon_dropped then
    insert into public.order_events (order_number, text, actor)
    values (o.number, 'Coupon ' || o.coupon_code || ' removed: the order no longer qualifies', auth.uid());
  end if;
end;
$$;
