-- Pop & Pour v4 — run AFTER supabase-v3.sql (Supabase → SQL Editor → paste all → Run). Safe to re-run.
-- After running: Management → Settings → add a 6-digit PIN for each barista (old PIN 1234 stops working).
--
-- What this adds
--   Security : order changes only through checked functions · one 6-digit PIN per staff · lock-out after 5 wrong PINs
--              · barista login valid for the day only · owner 2FA support · promo list no longer public · audit log
--   Money    : paid-then-cancelled = refund (tracked) · free drink stamps taken when ordered · duplicate-order guard
--              · discounts split (promo / free soda / birthday) · 1 stamp per mobile per day, none on ₹0 orders
--   Customer : masked login · sugar & ice · queue + wait time · ratings · bill data · birthday treat · bestsellers · photos

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables & columns
alter table staff add column if not exists created_at timestamptz not null default now();

alter table customers drop column if exists pin_hash;
alter table customers add column if not exists consent_at timestamptz;
alter table customers add column if not exists birthday_year int;                 -- year the birthday treat was used
alter table customers drop constraint if exists customers_phone_chk;
alter table customers add constraint customers_phone_chk check (phone ~ '^[6-9][0-9]{9}$') not valid;

alter table orders add column if not exists paid_by text;
alter table orders add column if not exists payment_ref text;
alter table orders add column if not exists ready_at timestamptz;
alter table orders add column if not exists cancelled_at timestamptz;
alter table orders add column if not exists cancelled_by text;
alter table orders add column if not exists promo_discount numeric not null default 0;
alter table orders add column if not exists reward_discount numeric not null default 0;
alter table orders add column if not exists birthday_discount numeric not null default 0;
alter table orders add column if not exists birthday_treat boolean not null default false;
alter table orders add column if not exists stamp_earned boolean not null default false;
alter table orders add column if not exists request_id uuid unique;
alter table orders add column if not exists rating int check (rating between 1 and 5);
alter table orders add column if not exists rated_at timestamptz;
create index if not exists orders_customer_idx on orders (customer_id);
create index if not exists orders_paid_idx on orders (paid_at);

alter table menu_items add column if not exists photo_url text;
alter table menu_items drop constraint if exists menu_price_positive;
alter table menu_items add constraint menu_price_positive check (price_r > 0) not valid;

alter table promos drop constraint if exists promos_percent_max;
alter table promos add constraint promos_percent_max check (type <> 'percent' or value <= 100) not valid;

create table if not exists barista_pins (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  pin_hash text not null,
  created_at timestamptz not null default now()
);
alter table barista_pins enable row level security;     -- no policies: reachable only through the functions below

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text, tbl text, op text, ref text, changes jsonb
);
alter table audit_log enable row level security;

-- ---------------------------------------------------------------- helpers
create or replace function ist_today() returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- Owner counts only after 2FA when 2FA is switched on; a barista login is valid for the IST day it was made.
create or replace function staff_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when s.role = 'owner' and (coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
         or not exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified')) then 'owner'
    when s.role = 'barista' and (s.created_at at time zone 'Asia/Kolkata')::date = ist_today() then 'barista'
  end
  from staff s where s.user_id = auth.uid()
$$;

create or replace function _actor() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(name, role) from staff where user_id = auth.uid()),
    case when nullif(current_setting('request.jwt.claims', true), '') is null then 'system' else 'customer' end)
$$;

create or replace function _bday_ok(c customers) returns boolean
language sql stable set search_path = public as $$
  with d as (
    select ist_today() t,
           (c.birthday + make_interval(years => extract(year from ist_today())::int - extract(year from c.birthday)::int))::date b)
  select coalesce(c.birthday is not null and coalesce(c.birthday_year, 0) <> extract(year from d.t)::int
                  and d.t between d.b - 3 and d.b + 3, false)
  from d
$$;

-- What a customer sees after typing their number: masked name, stamps, birthday flag, last order (for "Order again")
create or replace function _cust_json(c customers) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('name', left(c.name, 2) || '***', 'phone', c.phone, 'stamps', c.stamps, 'birthday', _bday_ok(c),
    'last_items', (select o.items from orders o where o.customer_id = c.id and o.status <> 'cancelled' order by o.created_at desc limit 1))
$$;
revoke execute on function _cust_json(customers), _bday_ok(customers), _actor() from public, anon, authenticated;

-- ---------------------------------------------------------------- audit log
create or replace function audit_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; d jsonb;
begin
  if current_setting('pp.skip_audit', true) = '1' then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' then o := to_jsonb(old) - 'pin_hash' - 'items'; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - 'pin_hash' - 'items'; end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_array(o -> k, n -> k)) into d
      from jsonb_object_keys(n) k where (o -> k) is distinct from (n -> k);
    if d is null then return new; end if;
  else
    d := coalesce(n, o);
  end if;
  insert into audit_log (actor, tbl, op, ref, changes)
    values (_actor(), tg_table_name, lower(tg_op), coalesce(n, o) ->> tg_argv[0], d);
  return coalesce(new, old);
end $$;

drop trigger if exists audit on orders;
create trigger audit after update on orders for each row execute function audit_trg('order_no');
drop trigger if exists audit on menu_items;
create trigger audit after insert or update or delete on menu_items for each row execute function audit_trg('name');
drop trigger if exists audit on promos;
create trigger audit after insert or update or delete on promos for each row execute function audit_trg('code');
drop trigger if exists audit on barista_pins;
create trigger audit after insert or update or delete on barista_pins for each row execute function audit_trg('name');

drop policy if exists "owner reads audit" on audit_log;
create policy "owner reads audit" on audit_log for select to authenticated using (staff_role() = 'owner');

-- ---------------------------------------------------------------- access rules
drop policy if exists "anyone reads active promos" on promos;          -- codes are checked by check_promo() only
drop policy if exists "staff update orders" on orders;                 -- orders change only via set_order_status()
drop policy if exists "staff read orders" on orders;
create policy "staff read orders" on orders for select to authenticated
  using (staff_role() = 'owner' or (staff_role() = 'barista' and created_at > now() - interval '1 day'));

-- One-time reset: the old shared PIN (and anyone logged in with it) stops working
delete from settings where key = 'barista_pin_hash';
delete from staff where role = 'barista';

-- ---------------------------------------------------------------- old functions replaced
drop function if exists customer_orders(uuid);
drop function if exists complete_order(uuid);
drop function if exists set_barista_pin(text);
drop function if exists claim_barista(text);
drop function if exists customer_register(text, text, date);

-- ---------------------------------------------------------------- staff
create or replace function claim_barista(p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as $$  -- Supabase keeps crypt() in 'extensions'
declare v_name text; v_fails int; v_lock timestamptz;
begin
  if auth.uid() is null then return 'Not signed in'; end if;
  if not exists (select 1 from barista_pins) then return 'No staff PIN yet. Owner: add one in Management → Settings.'; end if;
  select value::timestamptz into v_lock from settings where key = 'pin_lock_until';
  if v_lock > now() then
    return 'Too many wrong PINs. Try again after ' || to_char(v_lock at time zone 'Asia/Kolkata', 'HH24:MI') || ' (owner can still log in).';
  end if;
  select name into v_name from barista_pins where pin_hash = crypt(coalesce(p_pin, ''), pin_hash) limit 1;
  if v_name is null then
    insert into settings (key, value) values ('pin_fails', '1')
      on conflict (key) do update set value = (coalesce(nullif(settings.value, ''), '0')::int + 1)::text
      returning value::int into v_fails;
    if v_fails >= 5 then
      insert into settings (key, value) values ('pin_lock_until', (now() + interval '15 minutes')::text)
        on conflict (key) do update set value = excluded.value;
      update settings set value = '0' where key = 'pin_fails';
      return 'Wrong PIN. Locked for 15 minutes.';
    end if;
    return 'Wrong PIN (' || (5 - v_fails) || ' tries left)';
  end if;
  update settings set value = '0' where key = 'pin_fails';
  insert into staff (user_id, role, name, created_at) values (auth.uid(), 'barista', v_name, now())
    on conflict (user_id) do update set name = excluded.name, created_at = now() where staff.role = 'barista';
  return 'ok';
end $$;

create or replace function list_staff_pins() returns json
language sql stable security definer set search_path = public as $$
  select case when staff_role() = 'owner' then
    coalesce((select json_agg(json_build_object('id', id, 'name', name, 'created_at', created_at) order by name) from barista_pins), '[]') end
$$;

create or replace function add_staff_pin(p_name text, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$  -- Supabase keeps crypt() in 'extensions'
begin
  if staff_role() is distinct from 'owner' then raise exception 'Not authorised'; end if;
  if coalesce(length(trim(p_name)), 0) not between 1 and 30 then raise exception 'Enter a name (max 30 letters)'; end if;
  if coalesce(p_pin, '') !~ '^\d{6}$' then raise exception 'PIN must be exactly 6 digits'; end if;
  if p_pin in ('000000', '111111', '123456', '654321', '121212', '999999', '112233', '123123') then raise exception 'That PIN is too easy to guess'; end if;
  if exists (select 1 from barista_pins where pin_hash = crypt(p_pin, pin_hash) and name <> trim(p_name)) then
    raise exception 'Another staff member already uses this PIN';
  end if;
  insert into barista_pins (name, pin_hash) values (trim(p_name), crypt(p_pin, gen_salt('bf', 8)))
    on conflict (name) do update set pin_hash = excluded.pin_hash;
  delete from staff where role = 'barista' and name = trim(p_name);     -- PIN changed: their devices log in again
end $$;

create or replace function remove_staff_pin(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if staff_role() is distinct from 'owner' then raise exception 'Not authorised'; end if;
  delete from barista_pins where id = p_id returning name into v_name;
  delete from staff where role = 'barista' and name = v_name;
end $$;

create or replace function set_sold_out(p_id text, p_sold_out boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if staff_role() is null then raise exception 'Not authorised'; end if;
  update menu_items set sold_out = p_sold_out where id = p_id;
end $$;

-- new → preparing (paid) → ready → completed;  cancel from any open state (paid = refund).  No going back.
create or replace function set_order_status(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; v_who text := _actor(); v_stamp boolean;
begin
  if staff_role() is null then raise exception 'Not authorised — please log in again'; end if;
  select * into o from orders where id = p_id for update;
  if not found then raise exception 'Order not found'; end if;

  if p_status = 'preparing' and o.status = 'new' then
    update orders set status = 'preparing', paid_at = now(), paid_by = v_who,
      payment_ref = left(nullif(trim(p_note), ''), 40) where id = p_id;
  elsif p_status = 'ready' and o.status = 'preparing' then
    update orders set status = 'ready', ready_at = now() where id = p_id;
  elsif p_status = 'completed' and o.status = 'ready' then
    v_stamp := o.customer_id is not null and o.total > 0 and not exists (
      select 1 from orders x where x.customer_id = o.customer_id and x.stamp_earned
        and (x.completed_at at time zone 'Asia/Kolkata')::date = ist_today());
    update orders set status = 'completed', completed_at = now(), stamp_earned = v_stamp where id = p_id;
    if v_stamp then update customers set stamps = stamps + 1 where id = o.customer_id; end if;
  elsif p_status = 'cancelled' and o.status in ('new', 'preparing', 'ready') then
    if coalesce(trim(p_note), '') = '' then raise exception 'Pick a cancel reason'; end if;
    update orders set status = 'cancelled', cancel_reason = left(p_note, 60), cancelled_at = now(), cancelled_by = v_who where id = p_id;
    if o.reward_redeemed and o.customer_id is not null then update customers set stamps = stamps + 8 where id = o.customer_id; end if;
    if o.birthday_treat and o.customer_id is not null then update customers set birthday_year = null where id = o.customer_id; end if;
  else
    raise exception 'Order #% is already %', o.order_no, o.status;
  end if;
end $$;

create or replace function delete_customer(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if staff_role() is distinct from 'owner' then raise exception 'Not authorised'; end if;
  perform set_config('pp.skip_audit', '1', true);                    -- don't copy their details into the audit log
  update orders set customer_id = null, customer_name = 'Deleted customer', customer_phone = null where customer_id = p_id;
  delete from customers where id = p_id returning name into v_name;
  if v_name is null then raise exception 'Customer not found'; end if;
  insert into audit_log (actor, tbl, op, ref) values (_actor(), 'customers', 'delete', left(v_name, 2) || '***');
end $$;

-- ---------------------------------------------------------------- customers
create or replace function customer_login(p_phone text) returns json
language sql stable security definer set search_path = public as $$
  select _cust_json(c) from customers c where c.phone = p_phone
$$;

create or replace function customer_register(p_name text, p_phone text, p_birthday date, p_consent boolean) returns json
language plpgsql security definer set search_path = public as $$
declare c customers;
begin
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number'; end if;
  if coalesce(length(trim(p_name)), 0) not between 1 and 40 then raise exception 'Enter your name (max 40 letters)'; end if;
  if p_birthday is not null and (p_birthday > ist_today() or p_birthday < date '1920-01-01') then raise exception 'Check your birthday'; end if;
  if not coalesce(p_consent, false) then raise exception 'Please tick the consent box to join'; end if;
  if exists (select 1 from customers where phone = p_phone) then raise exception 'This number is already registered.'; end if;
  insert into customers (name, phone, birthday, consent_at) values (trim(p_name), p_phone, p_birthday, now()) returning * into c;
  return _cust_json(c);
end $$;

create or replace function check_promo(p_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('code', code, 'type', type, 'value', value, 'min_order', min_order)
  from promos where code = upper(trim(p_code)) and active
$$;

-- ---------------------------------------------------------------- orders
-- Prices, discounts and rewards are worked out here; the browser's numbers are ignored.
create or replace function place_order(p jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  it jsonb; mi menu_items; v_cust customers; v_promo promos;
  v_unit numeric; v_add numeric; v_names text[]; v_qty int; v_size text; v_sugar text; v_ice text; v_line numeric;
  v_sub numeric := 0; v_items jsonb := '[]'; v_sodas numeric[] := '{}';
  v_pd numeric := 0; v_rd numeric := 0; v_bd numeric := 0; v_i int;
  v_total numeric; v_no bigint; v_id uuid; v_req uuid; v_name text; v_year int := extract(year from ist_today())::int;
begin
  v_req := nullif(p ->> 'request_id', '')::uuid;
  if v_req is not null then                                           -- same tap sent twice: return the first order
    select id, order_no, total into v_id, v_no, v_total from orders where request_id = v_req;
    if found then return json_build_object('id', v_id, 'order_no', v_no, 'total', v_total); end if;
  end if;
  if coalesce(jsonb_array_length(p -> 'items'), 0) = 0 then raise exception 'Cart is empty'; end if;
  if jsonb_array_length(p -> 'items') > 30 then raise exception 'Too many lines in one order'; end if;

  if nullif(p ->> 'phone', '') is not null then
    select * into v_cust from customers where phone = p ->> 'phone';
    if not found then raise exception 'Mobile number not registered'; end if;
  end if;

  for it in select * from jsonb_array_elements(p -> 'items') loop
    select * into mi from menu_items where id = it ->> 'id' and cat <> 'addon';
    if not found then raise exception 'Unknown item %', it ->> 'id'; end if;
    if mi.sold_out then raise exception '% is sold out', mi.name; end if;
    v_size := coalesce(it ->> 'size', 'R');
    if v_size not in ('R', 'L') then raise exception 'Invalid size'; end if;
    v_qty := coalesce((it ->> 'qty')::int, 1);
    if v_qty not between 1 and 20 then raise exception 'Quantity must be 1 to 20'; end if;
    v_unit := case when v_size = 'L' then mi.price_l else mi.price_r end;
    if v_unit is null then raise exception 'Size % not available for %', v_size, mi.name; end if;
    v_sugar := case when mi.cat in ('milktea', 'boba', 'matcha') then coalesce(nullif(it ->> 'sugar', ''), '100%') else '' end;
    if v_sugar not in ('', '100%', '75%', '50%', '25%', '0%') then raise exception 'Invalid sugar level'; end if;
    v_ice := coalesce(nullif(it ->> 'ice', ''), 'Normal ice');
    if v_ice not in ('Normal ice', 'Less ice', 'No ice') then raise exception 'Invalid ice level'; end if;
    if mi.cat in ('sparkling', 'milktea', 'matcha', 'sugarfree') then
      select coalesce(sum(price_r), 0), coalesce(array_agg(name order by sort), '{}') into v_add, v_names
        from menu_items where cat = 'addon' and id in (select jsonb_array_elements_text(coalesce(it -> 'addons', '[]')));
    else
      v_add := 0; v_names := '{}';
    end if;
    v_line := (v_unit + v_add) * v_qty;
    v_sub := v_sub + v_line;
    if mi.cat = 'sparkling' then v_sodas := v_sodas || array_fill(v_unit, array[v_qty]); end if;
    v_items := v_items || jsonb_build_object('id', mi.id, 'name', mi.name, 'cat', mi.cat, 'size', v_size, 'sugar', v_sugar,
      'ice', v_ice, 'addons', to_jsonb(v_names), 'qty', v_qty, 'unit', v_unit + v_add, 'line_total', v_line);
  end loop;
  select coalesce(array_agg(x order by x), '{}') into v_sodas from unnest(v_sodas) x;

  if nullif(p ->> 'promo_code', '') is not null then
    if v_cust.id is null then raise exception 'Enter your mobile number to use a promo code'; end if;
    select * into v_promo from promos where code = upper(trim(p ->> 'promo_code')) and active;
    if not found then raise exception 'Invalid or expired promo code'; end if;
    if v_sub < v_promo.min_order then raise exception 'Minimum order ₹% for this code', v_promo.min_order; end if;
    v_pd := round(least(v_sub, case when v_promo.type = 'percent' then v_sub * v_promo.value / 100 else v_promo.value end), 2);
  end if;

  if coalesce((p ->> 'reward_redeemed')::boolean, false) then
    if v_cust.id is null then raise exception 'Enter your mobile number to use your free drink'; end if;
    if v_sodas[1] is null then raise exception 'Add a Sparkling Soda to use your free drink'; end if;
    v_rd := least(v_sodas[1], v_sub - v_pd);
    if v_rd <= 0 then raise exception 'Total is already ₹0 — keep your free drink for next time'; end if;
    update customers set stamps = stamps - 8 where id = v_cust.id and stamps >= 8;
    if not found then raise exception 'Not enough stamps for a free drink'; end if;
  end if;

  if coalesce((p ->> 'birthday_treat')::boolean, false) then
    if v_cust.id is null or not _bday_ok(v_cust) then raise exception 'Birthday treat is not available on this number'; end if;
    v_i := case when v_rd > 0 then 2 else 1 end;
    if v_sodas[v_i] is null then raise exception 'Add a Sparkling Soda for your birthday treat'; end if;
    v_bd := least(v_sodas[v_i], v_sub - v_pd - v_rd);
    if v_bd <= 0 then raise exception 'Total is already ₹0 — keep your birthday treat'; end if;
    update customers set birthday_year = v_year where id = v_cust.id and coalesce(birthday_year, 0) <> v_year;
    if not found then raise exception 'Birthday treat already used this year'; end if;
  end if;

  v_name := left(coalesce(v_cust.name, nullif(trim(p ->> 'customer_name'), '')), 40);
  v_total := greatest(0, round(v_sub - v_pd - v_rd - v_bd));
  insert into orders (customer_id, customer_name, customer_phone, items, subtotal, discount, promo_code, promo_discount,
                      reward_redeemed, reward_discount, birthday_treat, birthday_discount, total, request_id)
  values (v_cust.id, v_name, v_cust.phone, v_items, v_sub, v_pd + v_rd + v_bd, v_promo.code, v_pd,
          v_rd > 0, v_rd, v_bd > 0, v_bd, v_total, v_req)
  returning id, order_no into v_id, v_no;
  return json_build_object('id', v_id, 'order_no', v_no, 'total', v_total);
end $$;

-- Live status + queue position + estimated wait (average of the last 20 orders, 3 min if no history)
create or replace function order_status(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('order_no', o.order_no, 'status', o.status, 'paid', o.paid_at is not null, 'total', o.total,
    'rating', o.rating, 'ahead', q.n, 'eta', ceil((q.n + 1) * a.m))
  from orders o
  cross join lateral (select count(*) n from orders x
    where x.status in ('new', 'preparing') and x.created_at < o.created_at and x.created_at > now() - interval '12 hours') q
  cross join (select coalesce(avg(extract(epoch from t.ready_at - t.paid_at)) / 60, 3) m
    from (select ready_at, paid_at from orders where ready_at is not null and paid_at is not null order by ready_at desc limit 20) t) a
  where o.id = p_id
$$;

-- "My orders": only orders placed from this phone/kiosk (ids kept on the device) AND under this mobile number
create or replace function my_orders(p_ids uuid[], p_phone text) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', id, 'order_no', order_no, 'created_at', created_at, 'items', items,
    'total', total, 'status', status, 'paid', paid_at is not null, 'rating', rating) order by created_at desc), '[]')
  from (select * from orders where id = any(p_ids[1:30]) and customer_phone = p_phone) o
$$;

create or replace function order_bill(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('order_no', order_no, 'created_at', created_at, 'paid_at', paid_at, 'status', status,
    'customer_name', customer_name, 'phone_last4', right(customer_phone, 4), 'items', items, 'subtotal', subtotal,
    'promo_code', promo_code, 'promo_discount', promo_discount, 'reward_discount', reward_discount,
    'birthday_discount', birthday_discount, 'discount', discount, 'total', total)
  from orders where id = p_id
$$;

create or replace function rate_order(p_id uuid, p_stars int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_stars not between 1 and 5 then raise exception 'Rating must be 1 to 5'; end if;
  update orders set rating = p_stars, rated_at = now() where id = p_id and status = 'completed' and rating is null;
end $$;

create or replace function bestsellers() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(id), '[]') from (
    select it ->> 'id' id from orders o, jsonb_array_elements(o.items) it
    where o.status = 'completed' and o.created_at > now() - interval '30 days'
    group by 1 order by sum((it ->> 'qty')::int) desc limit 5) t
$$;

-- ---------------------------------------------------------------- menu photos
-- Free Unsplash photos (Unsplash License: free commercial use). Replace any with your own in Management → Menu.
select set_config('pp.skip_audit', '1', false);                         -- setup step, not worth logging
update menu_items m set photo_url = 'https://images.unsplash.com/photo-' || p.v || '?w=600&h=450&fit=crop&q=70&auto=format'
from (values
  ('sp0', '1676693420436-7fa448f054eb'), ('po0', '1676693420436-7fa448f054eb'),
  ('sp1', '1638176066781-31ad97feacc9'), ('po1', '1638176066781-31ad97feacc9'),
  ('sp2', '1589126065327-75b44f303631'), ('po2', '1589126065327-75b44f303631'),
  ('sp3', '1581927692308-be9e43b4d860'), ('po3', '1581927692308-be9e43b4d860'),
  ('sp4', '1682629906883-76eaa5e03693'), ('po4', '1682629906883-76eaa5e03693'),
  ('sp5', '1681251282201-d3b78a867e47'), ('po5', '1681251282201-d3b78a867e47'),
  ('sp6', '1544577389-87c9d3088bb1'),    ('po6', '1544577389-87c9d3088bb1'),
  ('mt0', '1745883949374-baeba0ed57c3'), ('mb0', '1745883949374-baeba0ed57c3'),
  ('mt1', '1788016284568-2cfdc5994fd5'), ('mb1', '1788016284568-2cfdc5994fd5'),
  ('mt2', '1578314675249-a6910f80cc4e'), ('mb2', '1578314675249-a6910f80cc4e'),
  ('mt3', '1572490122747-3968b75cc699'), ('mb3', '1558857563-b371033873b8'),
  ('mt4', '1629174113399-14e5709f5e8f'), ('mb4', '1579954115545-a95591f28bfc'),
  ('mt5', '1623065422902-30a2d299bbe4'), ('mb5', '1623065422902-30a2d299bbe4'),
  ('mt6', '1461023058943-07fcbe16d735'), ('mb6', '1774979300628-12e379acea7b'),
  ('ma0', '1775846933630-3c1531299e5a'), ('ma1', '1792855383218-32d037a3b6f4'), ('ma2', '1751033390130-cdc5a6082089'),
  ('sf0', '1620400183452-c6e4c7933bd3'), ('sf1', '1581996323441-538096e854b9'), ('sf2', '1753700281029-b3d15df20ec4'),
  ('sf3', '1517701550927-30cf4ba1dba5'), ('sf4', '1530373239216-42518e6b4063'), ('sf5', '1749280447307-31a68eb38673')
) as p(id, v)
where m.id = p.id and m.photo_url is null;
select set_config('pp.skip_audit', '', false);

-- Owner's own photos (Management → Menu → Photo) go to a public "menu" bucket, max 1 MB JPEG
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu', 'menu', true, 1048576, array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists "owner uploads menu photos" on storage.objects;
create policy "owner uploads menu photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'menu' and public.staff_role() = 'owner');

-- ---------------------------------------------------------------- who can call what
grant execute on function staff_role(), ist_today(), customer_login(text), customer_register(text, text, date, boolean),
  check_promo(text), place_order(jsonb), order_status(uuid), my_orders(uuid[], text), order_bill(uuid), rate_order(uuid, int),
  bestsellers(), claim_barista(text), set_order_status(uuid, text, text), set_sold_out(text, boolean),
  list_staff_pins(), add_staff_pin(text, text), remove_staff_pin(uuid), delete_customer(uuid)
  to anon, authenticated;
