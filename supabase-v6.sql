-- v6 (Dec 2026) — safe to re-run after v5. Run once in Supabase → SQL Editor.
--  · wrong barista PINs lock only the device that typed them (5 tries → 15 min); after 10 wrong in a day new devices wait 12 h,
--    but counter tablets that have logged in before are never locked out
--  · free drink: 8 stamps are taken when the barista marks the order paid (stops strangers using someone's stamps)
--  · speed limits on login / join / promo / orders per internet address (stops scripts)
--  · owner can unlock the counter at once: Management → Settings → Staff PINs → Unlock counter
--  · a double tap arriving at the same instant returns the first order instead of an error
--  · old leftover tables 'items' (with cost prices) and 'coupons' locked

create table if not exists pin_attempts (
  uid uuid primary key, fails int not null default 0, last_fail timestamptz, locked_until timestamptz
);
alter table pin_attempts enable row level security;   -- no policies: only the functions below touch it

create or replace function claim_barista(p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as $$  -- Supabase keeps crypt() in 'extensions'
declare v_known boolean := exists (select 1 from staff where user_id = auth.uid() and role = 'barista'); v_name text; v_fails int; v_mine int; v_lock timestamptz; v_last timestamptz; v_dev timestamptz;
begin
  if auth.uid() is null then return 'Not signed in'; end if;
  perform pg_advisory_xact_lock(7001);                               -- parallel guesses queue up instead of racing
  if not exists (select 1 from barista_pins) then return 'No staff PIN yet. Owner: add one in Management → Settings.'; end if;
  select value::timestamptz into v_lock from settings where key = 'pin_lock_until';
  if v_lock > now() and not v_known then
    return 'Too many wrong PINs today — new devices are locked until ' || to_char(v_lock at time zone 'Asia/Kolkata', 'HH24:MI') || '. Use a counter tablet that has logged in before, or ask the owner to unlock.';
  end if;
  select locked_until into v_dev from pin_attempts where uid = auth.uid();
  if v_dev > now() then
    return 'Too many wrong PINs on this device. Try again after ' || to_char(v_dev at time zone 'Asia/Kolkata', 'HH24:MI') || ' or ask the owner to unlock.';
  end if;
  select name into v_name from barista_pins where pin_hash = crypt(coalesce(p_pin, ''), pin_hash) limit 1;
  if v_name is null then
    -- this device
    insert into pin_attempts (uid, fails, last_fail) values (auth.uid(), 1, now())
      on conflict (uid) do update set fails = case when pin_attempts.last_fail < now() - interval '15 minutes' then 1 else pin_attempts.fails + 1 end,
                                      last_fail = now()
      returning fails into v_mine;
    -- whole counter
    select value::timestamptz into v_last from settings where key = 'pin_last_fail';
    if v_last is null or v_last < now() - interval '24 hours' then update settings set value = '0' where key = 'pin_fails'; end if;
    insert into settings (key, value) values ('pin_last_fail', now()::text) on conflict (key) do update set value = excluded.value;
    insert into settings (key, value) values ('pin_fails', '1')
      on conflict (key) do update set value = (coalesce(nullif(settings.value, ''), '0')::int + 1)::text
      returning value::int into v_fails;
    if v_fails >= 10 then
      insert into settings (key, value) values ('pin_lock_until', (now() + interval '12 hours')::text)
        on conflict (key) do update set value = excluded.value;
      update settings set value = '0' where key = 'pin_fails';
      return 'Wrong PIN. New devices are locked for 12 hours — the owner can unlock it.';
    end if;
    if v_mine >= 5 then
      update pin_attempts set locked_until = now() + interval '15 minutes', fails = 0 where uid = auth.uid();
      return 'Wrong PIN. This device is locked for 15 minutes — the owner can unlock it.';
    end if;
    return 'Wrong PIN (' || (5 - v_mine) || ' tries left)';
  end if;
  delete from pin_attempts where uid = auth.uid();
  insert into staff (user_id, role, name, created_at) values (auth.uid(), 'barista', v_name, now())
    on conflict (user_id) do update set name = excluded.name, created_at = now() where staff.role = 'barista';
  return 'ok';
end $$;

create or replace function unlock_counter() returns void
language plpgsql security definer set search_path = public as $$
begin
  if staff_role() is distinct from 'owner' then raise exception 'Not authorised'; end if;
  delete from settings where key = 'pin_lock_until';
  update settings set value = '0' where key = 'pin_fails';
  delete from pin_attempts where true;
end $$;
revoke execute on function unlock_counter() from public, anon;
grant execute on function unlock_counter() to authenticated;

-- Old leftover tables (not used by the site) were open to anyone with the public key:
-- items (39 drinks incl. cost price / COGS) and coupons. Lock them — data is kept, only the owner via SQL can see it.
alter table if exists items   enable row level security;
alter table if exists coupons enable row level security;
revoke all on table items, coupons from anon, authenticated;


-- Per-visitor speed limit (by internet address). If the address is unknown it never blocks anyone.
create table if not exists rate_hits (k text not null, at timestamptz not null default now());
create index if not exists rate_hits_k_at on rate_hits (k, at);
alter table rate_hits enable row level security;            -- no policies
revoke all on table rate_hits from anon, authenticated;
create or replace function _throttle(p_what text, p_max int, p_win interval) returns void
language plpgsql security definer set search_path = public as $$
declare h json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
        v_ip text := coalesce(h ->> 'cf-connecting-ip', h ->> 'x-real-ip', nullif(trim(split_part(h ->> 'x-forwarded-for', ',', 1)), ''));
begin
  if v_ip is null then return; end if;
  if random() < 0.02 then delete from rate_hits where at < now() - interval '1 day'; end if;
  if (select count(*) from rate_hits where k = p_what || ':' || v_ip and at > now() - p_win) >= p_max then
    raise exception 'Too many tries — please wait a few minutes';
  end if;
  insert into rate_hits (k) values (p_what || ':' || v_ip);
end $$;
revoke execute on function _throttle(text, int, interval) from public, anon, authenticated;

create or replace function customer_login(p_phone text) returns json
language plpgsql volatile security definer set search_path = public as $$
begin
  perform _throttle('login', 40, interval '10 minutes');   -- one shop Wi-Fi = one address, so this is generous
  return (select _cust_json(c) from customers c where c.phone = p_phone);
end $$;

create or replace function check_promo(p_code text) returns json
language plpgsql volatile security definer set search_path = public as $$
begin
  perform _throttle('promo', 15, interval '10 minutes');
  return (select json_build_object('code', code, 'type', type, 'value', value, 'min_order', min_order)
          from promos where code = upper(trim(p_code)) and active);
end $$;

create or replace function customer_register(p_name text, p_phone text, p_birthday date, p_consent boolean) returns json
language plpgsql security definer set search_path = public as $$
declare c customers;
begin
  perform _throttle('join', 20, interval '10 minutes');
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number'; end if;
  if coalesce(length(trim(p_name)), 0) not between 1 and 40 then raise exception 'Enter your name (max 40 letters)'; end if;
  if not coalesce(p_consent, false) then raise exception 'Please tick the consent box to join'; end if;
  if exists (select 1 from customers where phone = p_phone) then raise exception 'This number is already registered.'; end if;
  insert into customers (name, phone, birthday, consent_at) values (trim(p_name), p_phone, null, now()) returning * into c;
  return _cust_json(c);
end $$;

-- Free drink: 8 stamps are now taken when the barista marks the order PAID (after checking the customer),
-- not when someone types a number. Cancel gives them back only if they were taken.
create or replace function set_order_status(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o orders; v_who text := _actor(); v_stamp boolean;
begin
  if staff_role() is null then raise exception 'Not authorised — please log in again'; end if;
  select * into o from orders where id = p_id for update;
  if not found then raise exception 'Order not found'; end if;

  if o.customer_id is not null then perform 1 from customers where id = o.customer_id for update; end if;  -- serialise stamp changes per customer
  if p_status = 'preparing' and o.status = 'new' then
    if o.reward_redeemed and o.customer_id is not null then
      update customers set stamps = stamps - 8 where id = o.customer_id and stamps >= 8;
      if not found then raise exception 'Customer no longer has 8 stamps — cancel as "Reward not verified"'; end if;
    end if;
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
    if o.reward_redeemed and o.customer_id is not null and o.paid_at is not null then update customers set stamps = stamps + 8 where id = o.customer_id; end if;
    if o.birthday_treat and o.customer_id is not null then update customers set birthday_year = null where id = o.customer_id; end if;
  else
    raise exception 'Order #% is already %', o.order_no, o.status;
  end if;
end $$;

-- orders placed under the old rule that are still unpaid: give their 8 stamps back now (they will be taken again at payment)
update customers c set stamps = c.stamps + 8 from orders o
 where o.customer_id = c.id and o.status = 'new' and o.reward_redeemed and o.paid_at is null
   and not exists (select 1 from settings where key = 'v6_stamps_returned');
insert into settings (key, value) values ('v6_stamps_returned', now()::text) on conflict (key) do nothing;

-- same order sent twice at the same moment → return the first order, never an error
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
  perform _throttle('order', 40, interval '10 minutes');                -- stops scripts flooding the counter with fake orders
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
    v_qty := coalesce(nullif(it ->> 'qty', '')::int, 1);
    if v_qty not between 1 and 20 then raise exception 'Quantity must be 1 to 20'; end if;
    v_unit := case when v_size = 'L' then mi.price_l else mi.price_r end;
    if v_unit is null then raise exception 'Size % not available for %', v_size, mi.name; end if;
    v_sugar := case when mi.cat in ('milktea', 'boba', 'matcha') then coalesce(nullif(it ->> 'sugar', ''), '100%') else '' end;
    if v_sugar not in ('', '100%', '75%', '50%', '25%', '0%') then raise exception 'Invalid sugar level'; end if;
    v_ice := coalesce(nullif(it ->> 'ice', ''), 'Normal ice');
    if v_ice not in ('Normal ice', 'Less ice', 'No ice') then raise exception 'Invalid ice level'; end if;
    if mi.cat in ('sparkling', 'milktea', 'matcha', 'sugarfree') then
      if exists (select 1 from menu_items where cat = 'addon' and sold_out
                 and id in (select jsonb_array_elements_text(coalesce(it -> 'addons', '[]')))) then
        raise exception 'An add-on you picked is sold out — please remove it';
      end if;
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
    v_pd := round(least(v_sub, case when v_promo.type = 'percent' then v_sub * v_promo.value / 100 else v_promo.value end), 0);
  end if;

  if coalesce((p ->> 'reward_redeemed')::boolean, false) then
    if v_cust.id is null then raise exception 'Enter your mobile number to use your free drink'; end if;
    if v_sodas[1] is null then raise exception 'Add a Sparkling Soda to use your free drink'; end if;
    v_rd := least(v_sodas[1], v_sub - v_pd);
    if v_rd <= 0 then raise exception 'Total is already ₹0 — keep your free drink for next time'; end if;
    if v_cust.stamps < 8 then raise exception 'Not enough stamps for a free drink'; end if;   -- the 8 stamps are taken when the barista marks it paid
  end if;

  if coalesce((p ->> 'birthday_treat')::boolean, false) then raise exception 'The birthday treat is no longer offered'; end if;

  v_name := left(coalesce(v_cust.name, nullif(trim(p ->> 'customer_name'), '')), 40);
  v_total := greatest(0, round(v_sub - v_pd - v_rd - v_bd));
  insert into orders (customer_id, customer_name, customer_phone, items, subtotal, discount, promo_code, promo_discount,
                      reward_redeemed, reward_discount, birthday_treat, birthday_discount, total, request_id)
  values (v_cust.id, v_name, v_cust.phone, v_items, v_sub, v_pd + v_rd + v_bd, v_promo.code, v_pd,
          v_rd > 0, v_rd, v_bd > 0, v_bd, v_total, v_req)
  returning id, order_no into v_id, v_no;
  return json_build_object('id', v_id, 'order_no', v_no, 'total', v_total);
exception when unique_violation then
  -- the same tap reached the server twice at the same moment: this copy is rolled back (stamps included)
  -- and the customer gets the order that was saved first
  select id, order_no, total into v_id, v_no, v_total from orders where request_id = v_req;
  if v_id is null then raise; end if;
  return json_build_object('id', v_id, 'order_no', v_no, 'total', v_total);
end $$;
