-- Order first, pay after.
--
-- Checkout now creates the order straight away, waiting for its Easypaisa
-- payment ("Awaiting Payment"). The customer then sends the money, and gives
-- the transaction ID (and, if they like, a screenshot) on their payment page.
-- The team checks it against the Easypaisa account and approves or rejects it.
-- Approving the payment confirms the order.
--
-- Every set of details a customer sends is kept in payment_submissions, and
-- every payment step (including reminders the team sends) in payment_events.
-- Payment eligibility is unchanged: every order, in every city, is Easypaisa.

-- ---------- Orders ----------

alter table public.orders
  -- Who approved the payment
  add column payment_verified_by uuid references auth.users (id) on delete set null,
  -- Random id the checkout page sends with each attempt, so a double tap,
  -- a refresh or a network retry returns the first order instead of a second one
  add column checkout_key uuid;

create unique index orders_checkout_key_idx on public.orders (checkout_key) where checkout_key is not null;

-- ---------- Payment details the customer sent, all of them ----------

create table public.payment_submissions (
  id bigint generated always as identity primary key,
  order_number text not null references public.orders (number) on delete cascade,
  reference text not null,
  -- Screenshot path in the private payment-proofs bucket, when one was added
  proof text,
  -- 'customer' from the payment page, 'team' when typed in from a WhatsApp receipt
  source text not null default 'customer' check (source in ('customer', 'team')),
  -- Submitted: waiting for the team. Replaced: the customer sent newer details.
  status text not null default 'Submitted' check (status in ('Submitted', 'Replaced', 'Approved', 'Rejected')),
  rejection_reason text,
  submitted_at timestamptz not null default now(),
  submitted_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null
);

create index payment_submissions_order_idx on public.payment_submissions (order_number, submitted_at);

alter table public.payment_submissions enable row level security;
-- Only the team reads them. Customers write through submit_payment.
create policy "staff read payment submissions" on public.payment_submissions for select
  using (public.staff_can('Orders') or public.staff_can('Payments'));

-- ---------- Payment history ----------

create table public.payment_events (
  id bigint generated always as identity primary key,
  order_number text not null references public.orders (number) on delete cascade,
  kind text not null check (kind in (
    'order_created',
    'instructions_viewed',
    'details_submitted',
    'details_resubmitted',
    'screenshot_uploaded',
    'whatsapp_receipt_opened',
    'details_recorded',
    'whatsapp_link_opened',
    'email_reminder_sent',
    'email_reminder_failed',
    'details_requested',
    'payment_rejected',
    'payment_approved',
    'order_confirmed'
  )),
  detail text not null default '',
  -- Team member, or the signed-in customer. Empty for guests.
  actor uuid references auth.users (id) on delete set null,
  at timestamptz not null default now()
);

create index payment_events_order_idx on public.payment_events (order_number, at);

alter table public.payment_events enable row level security;
create policy "staff read payment events" on public.payment_events for select
  using (public.staff_can('Orders') or public.staff_can('Payments'));

-- Orders that already have payment details keep them as their first submission
insert into public.payment_submissions (order_number, reference, proof, status, rejection_reason, submitted_at, reviewed_at)
select o.number, o.payment_reference, o.payment_proof,
       case o.payment_status when 'Paid' then 'Approved' when 'Payment Rejected' then 'Rejected' else 'Submitted' end,
       o.payment_rejection_reason,
       coalesce(o.payment_submitted_at, o.placed_at),
       o.payment_verified_at
from public.orders o
where o.payment_method = 'Easypaisa' and o.payment_reference is not null;

-- ---------- Checks ----------

-- Checks a transaction ID and an optional screenshot a customer or the team sends
create or replace function public.check_payment_details(p_reference text, p_proof text, p_order text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_reference is null or p_reference !~ '^[A-Z0-9]{6,30}$' then
    raise exception 'PAYMENT: Enter the transaction ID (TID) from your Easypaisa receipt. It has 6 to 30 letters or numbers.';
  end if;
  if p_proof is not null and (
       p_proof !~ '^checkout/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
       or not exists (select 1 from storage.objects so where so.bucket_id = 'payment-proofs' and so.name = p_proof)
     ) then
    raise exception 'PAYMENT: The screenshot did not upload. Choose it again, or send it to us on WhatsApp.';
  end if;
  if exists (
    select 1 from public.orders o
    where o.payment_reference = p_reference
      and o.payment_status <> 'Payment Rejected'
      and o.number is distinct from p_order
  ) then
    raise exception 'PAYMENT: This transaction ID was already used for another order. Check the ID on your receipt.';
  end if;
end;
$$;

revoke execute on function public.check_payment_details(text, text, text) from public, anon, authenticated;

-- ---------- Checkout: the order is created before the payment ----------

create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cust jsonb := payload -> 'customer';
  item record;
  v record;
  coupon_check jsonb;
  coupon jsonb;
  v_subtotal integer := 0;
  v_discount integer := 0;
  v_shipping integer := 0;
  v_base integer;
  v_number text;
  v_token uuid;
  v_total integer;
  v_phone text := cust ->> 'phone';
  v_email text := nullif(lower(trim(cust ->> 'email')), '');
  v_cart uuid := nullif(payload ->> 'cartId', '')::uuid;
  v_key uuid;
begin
  -- The same checkout attempt sent twice returns the order it already made
  if coalesce(payload ->> 'checkoutKey', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_key := (payload ->> 'checkoutKey')::uuid;
    -- A second request with this key waits here until the first one has finished
    perform pg_advisory_xact_lock(hashtext('checkout:' || v_key::text));
    select o.number, o.access_token, o.total into v_number, v_token, v_total
      from public.orders o where o.checkout_key = v_key;
    if found then
      return jsonb_build_object('number', v_number, 'accessToken', v_token, 'total', v_total, 'repeat', true);
    end if;
  end if;

  if coalesce(char_length(trim(cust ->> 'name')), 0) < 3 then raise exception 'INVALID: name'; end if;
  if v_phone is null or v_phone !~ '^03[0-9]{9}$' then raise exception 'INVALID: phone'; end if;
  if coalesce(char_length(trim(cust ->> 'address')), 0) < 8 then raise exception 'INVALID: address'; end if;
  if coalesce(trim(cust ->> 'city'), '') = '' then raise exception 'INVALID: city'; end if;
  -- Every order needs an email: confirmation, payment checks and tracking go there
  if v_email is null or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'INVALID: email'; end if;
  if jsonb_typeof(payload -> 'lines') <> 'array' or jsonb_array_length(payload -> 'lines') = 0 then
    raise exception 'INVALID: lines';
  end if;
  if exists (select 1 from public.customer_notes n where n.phone = v_phone and n.status = 'Blocked') then
    raise exception 'BLOCKED';
  end if;

  -- Every order is paid by Easypaisa. The customer needs an account to pay into.
  if coalesce((select s.easypaisa_number from public.store_settings s where s.id = 1), '') = '' then
    raise exception 'PAYMENT: Easypaisa payments are not set up yet. Please call or WhatsApp us to place your order.';
  end if;

  perform public.throttle('order:' || v_phone, 5, interval '1 hour');
  perform public.throttle('order:all', 300, interval '1 hour');

  drop table if exists pg_temp.cart_lines;
  create temporary table cart_lines on commit drop as
    select l ->> 'variantId' as variant_id, nullif(trim(l ->> 'colour'), '') as colour,
           sum((l ->> 'qty')::integer)::integer as qty
    from jsonb_array_elements(payload -> 'lines') l
    group by 1, 2;

  if exists (select 1 from cart_lines where qty is null or qty < 1 or qty > 100) then
    raise exception 'INVALID: quantity';
  end if;

  -- Prices and stock are checked per size, adding up every colour of it
  for item in select c.variant_id, sum(c.qty)::integer as qty from cart_lines c group by 1 order by 1 loop
    select va.id, va.label, va.price, va.stock, p.name, p.active, public.effective_discount(p) as discount
      into v
      from public.variants va
      join public.products p on p.id = va.product_id
      where va.id = item.variant_id
      for update of va;
    if not found then raise exception 'UNAVAILABLE: %', item.variant_id; end if;
    if not v.active then raise exception 'UNAVAILABLE: %', v.name; end if;
    if v.stock < item.qty then raise exception 'OUT_OF_STOCK: % %', v.name, v.label; end if;
    v_subtotal := v_subtotal + public.sale_price(v.price, v.discount) * item.qty;
  end loop;

  -- A product with colours needs one of them. A product without colours takes none.
  if exists (
    select 1 from cart_lines c
    join public.variants va on va.id = c.variant_id
    join public.products p on p.id = va.product_id
    where case
      when jsonb_array_length(p.colours) = 0 then c.colour is not null
      else c.colour is null or not exists (
        select 1 from jsonb_array_elements(p.colours) pc where pc ->> 'name' = c.colour
      )
    end
  ) then
    raise exception 'COLOUR: Choose one of the colours shown for each candle, then try again.';
  end if;

  if nullif(trim(payload ->> 'couponCode'), '') is not null then
    coupon_check := public.validate_coupon(payload ->> 'couponCode', v_subtotal, payload -> 'lines', v_phone, v_email);
    if not (coupon_check ->> 'ok')::boolean then
      raise exception 'COUPON: %', coupon_check ->> 'message';
    end if;
    coupon := coupon_check -> 'coupon';
    v_base := coalesce((coupon ->> 'eligibleSubtotal')::integer, v_subtotal);
    if coupon ->> 'type' = 'percent' then
      v_discount := round(v_base * (coupon ->> 'value')::integer / 100.0)::integer;
      if coupon ? 'maxDiscount' then v_discount := least(v_discount, (coupon ->> 'maxDiscount')::integer); end if;
    elsif coupon ->> 'type' = 'fixed' then
      v_discount := least((coupon ->> 'value')::integer, v_base);
    end if;
  end if;

  v_shipping := case
    when coupon ->> 'type' = 'free_shipping' then 0
    else public.shipping_fee_for(cust ->> 'city', cust ->> 'area', v_subtotal - v_discount)
  end;
  v_total := v_subtotal - v_discount + v_shipping;

  insert into public.orders (
    user_id, customer_name, customer_phone, customer_email, city, area, address, landmark, postal_code,
    customer_notes, subtotal, coupon_code, coupon_discount, shipping, total, whatsapp_opt_in, cart_id,
    payment_method, payment_status, checkout_key
  ) values (
    auth.uid(),
    trim(cust ->> 'name'),
    v_phone,
    v_email,
    trim(cust ->> 'city'),
    coalesce(trim(cust ->> 'area'), ''),
    trim(cust ->> 'address'),
    nullif(trim(cust ->> 'landmark'), ''),
    nullif(trim(cust ->> 'postalCode'), ''),
    nullif(trim(cust ->> 'notes'), ''),
    v_subtotal,
    coupon ->> 'code',
    v_discount,
    v_shipping,
    v_total,
    coalesce((payload ->> 'whatsappOptIn')::boolean, false),
    v_cart,
    'Easypaisa',
    'Awaiting Payment',
    v_key
  )
  returning number, access_token into v_number, v_token;

  insert into public.order_lines (order_number, product_id, variant_id, name, variant_label, colour, qty, unit_price, original_price)
  select v_number, p.id, va.id, p.name, va.label, c.colour, c.qty, public.sale_price(va.price, public.effective_discount(p)), va.price
  from cart_lines c
  join public.variants va on va.id = c.variant_id
  join public.products p on p.id = va.product_id;

  perform set_config('app.stock_reason', 'Order placed', true);
  perform set_config('app.stock_order', v_number, true);
  update public.variants va set stock = va.stock - c.qty
    from (select variant_id, sum(qty)::integer as qty from cart_lines group by 1) c where va.id = c.variant_id;
  perform set_config('app.stock_reason', '', true);
  perform set_config('app.stock_order', '', true);
  update public.products p set sold = p.sold + s.qty
    from (select va.product_id, sum(c.qty) as qty from cart_lines c join public.variants va on va.id = c.variant_id group by 1) s
    where p.id = s.product_id;

  if coupon is not null then
    update public.coupons set used = used + 1 where code = coupon ->> 'code';
  end if;
  if v_cart is not null then
    update public.carts set recovered_order = v_number where id = v_cart;
  end if;
  -- Any saved cart for this email is no longer abandoned
  if v_email is not null then
    update public.carts set recovered_order = v_number where email = v_email and recovered_order is null;
  end if;

  insert into public.order_events (order_number, text)
  values (v_number, 'Order placed on the website, waiting for the Easypaisa payment');
  insert into public.payment_events (order_number, kind, detail, actor)
  values (v_number, 'order_created', 'Amount due ' || v_total, auth.uid());

  return jsonb_build_object('number', v_number, 'accessToken', v_token, 'total', v_total);
end;
$$;

-- ---------- Customer: send payment details, any time before it is verified ----------

create or replace function public.submit_payment(order_number text, phone text, token uuid, reference text, proof text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_reference text := public.clean_payment_reference(submit_payment.reference);
  v_proof text := nullif(trim(coalesce(submit_payment.proof, '')), '');
  v_again boolean;
begin
  perform public.throttle('payment:' || upper(trim(submit_payment.order_number)), 8, interval '1 hour');
  -- The secret link, the phone used at checkout, or the customer's own account
  select * into o from public.orders x
    where x.number = upper(trim(submit_payment.order_number))
      and (
        (submit_payment.token is not null and x.access_token = submit_payment.token)
        or (coalesce(submit_payment.phone, '') <> '' and x.customer_phone = submit_payment.phone)
        or (auth.uid() is not null and (x.user_id = auth.uid()
            or (x.customer_email is not null and lower(x.customer_email) = public.current_email())))
      )
    for update;
  if not found then raise exception 'INVALID: order'; end if;
  if o.payment_method <> 'Easypaisa' or o.status in ('Cancelled', 'Returned') then
    raise exception 'PAYMENT: This order is not waiting for a payment.';
  end if;
  if o.payment_status = 'Paid' then
    raise exception 'PAYMENT: Your payment is already verified. There is nothing more to send.';
  end if;

  perform public.check_payment_details(v_reference, v_proof, o.number);
  -- Sending the same transaction ID again without a picture keeps the picture sent before
  if v_proof is null and o.payment_reference = v_reference then v_proof := o.payment_proof; end if;

  v_again := exists (select 1 from public.payment_submissions s where s.order_number = o.number);
  update public.payment_submissions s set status = 'Replaced'
    where s.order_number = o.number and s.status = 'Submitted';
  insert into public.payment_submissions (order_number, reference, proof, submitted_by)
  values (o.number, v_reference, v_proof, auth.uid());

  update public.orders set
    payment_status = 'Pending Verification',
    payment_reference = v_reference,
    payment_proof = v_proof,
    payment_submitted_at = now(),
    payment_verified_at = null,
    payment_rejection_reason = null
  where number = o.number;

  insert into public.payment_events (order_number, kind, detail, actor)
  values (o.number, case when v_again then 'details_resubmitted' else 'details_submitted' end,
          'Transaction ID ' || v_reference, auth.uid());
  if v_proof is not null and v_proof is distinct from o.payment_proof then
    insert into public.payment_events (order_number, kind, detail, actor)
    values (o.number, 'screenshot_uploaded', '', auth.uid());
  end if;
  insert into public.order_events (order_number, text)
  values (o.number, case when v_again then 'Customer sent new Easypaisa payment details, transaction ID '
                         else 'Customer sent Easypaisa payment details, transaction ID ' end || v_reference);

  return jsonb_build_object('number', o.number, 'resubmitted', v_again);
end;
$$;

grant execute on function public.submit_payment(text, text, uuid, text, text) to anon, authenticated;

-- Older pages called this after a rejection. It now does the same as submit_payment.
create or replace function public.resubmit_payment(order_number text, phone text, token uuid, reference text, proof text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.submit_payment(order_number, phone, token, reference, proof) ->> 'number';
end;
$$;

-- Records what the customer did on their payment page that the team may want to know
create or replace function public.log_payment_activity(order_number text, phone text, token uuid, kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  if log_payment_activity.kind not in ('instructions_viewed', 'whatsapp_receipt_opened') then
    raise exception 'INVALID: kind';
  end if;
  perform public.throttle('payment-log:' || upper(trim(log_payment_activity.order_number)), 30, interval '1 hour');
  select x.number into v_number from public.orders x
    where x.number = upper(trim(log_payment_activity.order_number))
      and x.payment_method = 'Easypaisa'
      and (
        (log_payment_activity.token is not null and x.access_token = log_payment_activity.token)
        or (coalesce(log_payment_activity.phone, '') <> '' and x.customer_phone = log_payment_activity.phone)
        or (auth.uid() is not null and (x.user_id = auth.uid()
            or (x.customer_email is not null and lower(x.customer_email) = public.current_email())))
      );
  if v_number is null then return; end if;
  -- One "viewed" an hour is enough to know they came back
  if exists (
    select 1 from public.payment_events e
    where e.order_number = v_number and e.kind = log_payment_activity.kind and e.at > now() - interval '1 hour'
  ) then
    return;
  end if;
  insert into public.payment_events (order_number, kind, actor) values (v_number, log_payment_activity.kind, auth.uid());
end;
$$;

grant execute on function public.log_payment_activity(text, text, uuid, text) to anon, authenticated;

-- ---------- Team: approve or reject ----------

drop function if exists public.admin_review_payment(text, boolean, text);

create or replace function public.admin_review_payment(order_number text, approve boolean, reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_confirmed boolean := false;
begin
  if not (public.staff_can('Orders') or public.staff_can('Payments')) then raise exception 'FORBIDDEN'; end if;
  -- Locked, so two people pressing approve at once approve it only once
  select * into o from public.orders x where x.number = admin_review_payment.order_number for update;
  if not found then raise exception 'INVALID: order'; end if;
  if o.payment_method <> 'Easypaisa' then raise exception 'INVALID: not an Easypaisa order'; end if;

  if approve then
    if o.payment_status = 'Paid' then raise exception 'ALREADY: This payment is already verified.'; end if;
    if o.status in ('Cancelled', 'Returned') then raise exception 'INVALID: order cancelled'; end if;
    v_confirmed := o.status = 'Pending Confirmation';
    update public.orders set
      payment_status = 'Paid',
      payment_verified_at = now(),
      payment_verified_by = auth.uid(),
      payment_rejection_reason = null,
      status = case when v_confirmed then 'Confirmed'::public.order_status else status end
    where number = o.number;
    update public.payment_submissions s set status = 'Approved', reviewed_at = now(), reviewed_by = auth.uid()
      where s.order_number = o.number and s.status = 'Submitted';
    insert into public.payment_events (order_number, kind, detail, actor)
    values (o.number, 'payment_approved', coalesce('Transaction ID ' || o.payment_reference, 'No transaction ID recorded'), auth.uid());
    insert into public.order_events (order_number, text, actor)
    values (o.number, 'Easypaisa payment approved' || coalesce(', transaction ID ' || o.payment_reference, ''), auth.uid());
    if v_confirmed then
      insert into public.payment_events (order_number, kind, actor) values (o.number, 'order_confirmed', auth.uid());
      insert into public.order_events (order_number, text, actor)
      values (o.number, 'Order confirmed once the payment was verified', auth.uid());
    end if;
  else
    if o.status in ('Dispatched', 'Delivered', 'Failed Delivery', 'Returned') then
      raise exception 'INVALID: order already dispatched';
    end if;
    if o.payment_status = 'Payment Rejected' then raise exception 'ALREADY: This payment is already rejected.'; end if;
    if coalesce(char_length(trim(reason)), 0) < 5 then raise exception 'INVALID: reason'; end if;
    -- The order stays open so the customer can send the right details. It is not cancelled.
    update public.orders set
      payment_status = 'Payment Rejected',
      payment_verified_at = null,
      payment_verified_by = null,
      payment_rejection_reason = left(trim(reason), 500),
      -- An order confirmed on a payment that turned out wrong waits again
      status = case when status = 'Confirmed' then 'Pending Confirmation'::public.order_status else status end
    where number = o.number;
    update public.payment_submissions s set
      status = 'Rejected', rejection_reason = left(trim(reason), 500), reviewed_at = now(), reviewed_by = auth.uid()
    where s.id = (
      select s2.id from public.payment_submissions s2
      where s2.order_number = o.number and s2.status in ('Submitted', 'Approved')
      order by s2.submitted_at desc limit 1
    );
    insert into public.payment_events (order_number, kind, detail, actor)
    values (o.number, 'payment_rejected', left(trim(reason), 500), auth.uid());
    insert into public.order_events (order_number, text, actor)
    values (o.number, 'Easypaisa payment rejected: ' || left(trim(reason), 200), auth.uid());
  end if;
  return jsonb_build_object('confirmed', v_confirmed);
end;
$$;

grant execute on function public.admin_review_payment(text, boolean, text) to authenticated;

-- The customer sent their receipt on WhatsApp: the team types in the transaction ID
create or replace function public.admin_record_payment(order_number text, reference text, note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_reference text := public.clean_payment_reference(admin_record_payment.reference);
begin
  if not (public.staff_can('Orders') or public.staff_can('Payments')) then raise exception 'FORBIDDEN'; end if;
  select * into o from public.orders x where x.number = admin_record_payment.order_number for update;
  if not found then raise exception 'INVALID: order'; end if;
  if o.payment_method <> 'Easypaisa' then raise exception 'INVALID: not an Easypaisa order'; end if;
  if o.payment_status = 'Paid' then raise exception 'ALREADY: This payment is already verified.'; end if;
  perform public.check_payment_details(v_reference, null, o.number);

  update public.payment_submissions s set status = 'Replaced'
    where s.order_number = o.number and s.status = 'Submitted';
  insert into public.payment_submissions (order_number, reference, source, submitted_by)
  values (o.number, v_reference, 'team', auth.uid());
  update public.orders set
    payment_status = 'Pending Verification',
    payment_reference = v_reference,
    payment_submitted_at = now(),
    payment_rejection_reason = null
  where number = o.number;
  insert into public.payment_events (order_number, kind, detail, actor)
  values (o.number, 'details_recorded',
          'Transaction ID ' || v_reference || coalesce(nullif(' (' || left(trim(admin_record_payment.note), 200) || ')', ' ()'), ''),
          auth.uid());
  insert into public.order_events (order_number, text, actor)
  values (o.number, 'Easypaisa details received on WhatsApp, transaction ID ' || v_reference, auth.uid());
end;
$$;

grant execute on function public.admin_record_payment(text, text, text) to authenticated;

-- A reminder the team sent. WhatsApp only records that the link was opened:
-- the team member still has to press send in WhatsApp.
create or replace function public.admin_log_payment_request(order_number text, channel text, delivered boolean, detail text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_kind text;
begin
  if not (public.staff_can('Orders') or public.staff_can('Payments')) then raise exception 'FORBIDDEN'; end if;
  select * into o from public.orders x where x.number = admin_log_payment_request.order_number for update;
  if not found then raise exception 'INVALID: order'; end if;
  v_kind := case
    when channel = 'whatsapp' then 'whatsapp_link_opened'
    when channel = 'email' and delivered then 'email_reminder_sent'
    when channel = 'email' then 'email_reminder_failed'
  end;
  if v_kind is null then raise exception 'INVALID: channel'; end if;
  insert into public.payment_events (order_number, kind, detail, actor)
  values (o.number, v_kind, left(coalesce(detail, ''), 300), auth.uid());

  -- Details were sent but need more: the customer is asked again
  if v_kind <> 'email_reminder_failed' and o.payment_status = 'Pending Verification' then
    update public.orders set payment_status = 'Verification Required' where number = o.number;
    insert into public.payment_events (order_number, kind, detail, actor)
    values (o.number, 'details_requested', 'Asked by ' || case when channel = 'email' then 'email' else 'WhatsApp' end, auth.uid());
  end if;
  if v_kind = 'email_reminder_sent' then
    insert into public.order_events (order_number, text, actor)
    values (o.number, 'Payment confirmation requested by email', auth.uid());
  elsif v_kind = 'whatsapp_link_opened' then
    insert into public.order_events (order_number, text, actor)
    values (o.number, 'WhatsApp payment reminder opened (sending is done in WhatsApp)', auth.uid());
  end if;
end;
$$;

grant execute on function public.admin_log_payment_request(text, text, boolean, text) to authenticated;

-- Everything about one order's payment, for the dashboard
create or replace function public.admin_payment_record(order_number text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o public.orders;
begin
  if not (public.staff_can('Orders') or public.staff_can('Payments')) then raise exception 'FORBIDDEN'; end if;
  select * into o from public.orders x where x.number = admin_payment_record.order_number;
  if not found then raise exception 'INVALID: order'; end if;
  return jsonb_build_object(
    'verifiedBy', (select public.person_name(o.payment_verified_by)),
    'submissions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'proof', s.proof,
        'source', s.source,
        'status', s.status,
        'rejectionReason', s.rejection_reason,
        'submittedAt', s.submitted_at,
        'reviewedAt', s.reviewed_at,
        'reviewedBy', public.person_name(s.reviewed_by)
      )) order by s.submitted_at desc, s.id desc)
      from public.payment_submissions s where s.order_number = o.number
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'kind', e.kind,
        'detail', nullif(e.detail, ''),
        'at', e.at,
        'by', public.person_name(e.actor)
      )) order by e.at desc, e.id desc)
      from public.payment_events e where e.order_number = o.number
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.admin_payment_record(text) to authenticated;

-- A team member's name, or the email of a signed-in customer
create or replace function public.person_name(person uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select t.name from public.team_members t where t.user_id = person limit 1),
    (select t.name from public.team_members t join auth.users u on lower(u.email) = t.email where u.id = person limit 1),
    (select u.email from auth.users u where u.id = person)
  )
$$;

revoke execute on function public.person_name(uuid) from public, anon, authenticated;

-- ---------- Emails ----------

insert into public.message_templates (id, channel, audience, name, trigger, subject, body, active) values
  ('e-payment-reminder', 'email', 'Customer', 'Payment confirmation needed',
   'When you press "Request confirmation via email" on an order',
   'Payment Confirmation Required — {{store_name}} Order #{{order_number}}',
   E'Hello {{customer_name}},\n\nThank you for placing your order with {{store_name}}.\n\nYour order has been received, but we still need your Easypaisa payment confirmation before proceeding.\n\nOrder Number: {{order_number}}\nOrder Amount: {{order_total}}\n\nPlease submit your Easypaisa transaction ID and payment receipt using your secure order payment page:\n{{payment_url}}\n\nAlternatively, you can share your receipt through our WhatsApp contact: {{store_whatsapp}}\n\nIf you have already provided your payment details, please disregard this reminder.\n\nThank you,\n{{store_name}}', true)
on conflict (id) do nothing;

-- The rejection email now points to the payment page, which needs no phone number
update public.message_templates
  set body = replace(body, 'Press the button below, enter your mobile number and send the correct transaction ID and screenshot.',
                           'Press the button below and send the correct transaction ID and screenshot.')
  where id = 'e-payment-rejected';

update public.message_templates
  set name = 'Payment verified',
      subject = 'Payment verified for order {{order_number}}',
      body = replace(body, 'We have received your Easypaisa payment of {{order_total}} for order {{order_number}}. Thank you.',
                           'Your Easypaisa payment of {{order_total}} for order {{order_number}} has been verified. Your order is now confirmed. Thank you.')
  where id = 'e-payment-approved';

-- The FAQ answer about paying, if the owner has not reworded it
update public.site_content
  set value = replace(value::text, 'Every order is paid by Easypaisa. At checkout we show our Easypaisa number and the exact amount, delivery included. Send it from your Easypaisa app or any bank app, then add the transaction ID and a screenshot. We check the payment and confirm your order, usually within a few hours.', 'Every order is paid by Easypaisa. Place your order first: the next page shows our Easypaisa account and the exact amount, delivery included. Send it from your Easypaisa app, then enter the transaction ID on that page (a screenshot is optional, or send your receipt on WhatsApp). We verify the payment and confirm your order, usually within a few hours. The link in your order email brings you back to the payment page any time.')::jsonb
  where key = 'faqs' and value::text like '%At checkout we show our Easypaisa number%';
