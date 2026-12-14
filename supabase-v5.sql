-- v5 (Dec 2026) — safe to re-run after v1-v4. Run once in Supabase → SQL Editor.
--  · birthday free soda switched off (server rejects it, login shows no birthday treat)
--  · promo discount rounded to whole rupees (subtotal − discount = total)
--  · sold-out add-ons (boba etc.) refused
--  · queue / wait time count only PAID open orders (nothing is auto-cancelled)
--  · barista login lasts 14 hours (was: until midnight)
--  · PIN lock: parallel guesses queue up; old typos stop counting after 15 minutes
--  · faster order screens (indexes, staff_role evaluated once per query)
--  · owner can replace / delete menu photos; safety checks on stamps and totals

create or replace function _bday_ok(c customers) returns boolean
language sql stable set search_path = public as $$ select false $$;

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
    update customers set stamps = stamps - 8 where id = v_cust.id and stamps >= 8;
    if not found then raise exception 'Not enough stamps for a free drink'; end if;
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
end $$;

create or replace function order_status(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('order_no', o.order_no, 'status', o.status, 'paid', o.paid_at is not null, 'total', o.total,
    'rating', o.rating, 'ahead', case when o.status in ('new', 'preparing') then q.n else 0 end, 'eta', ceil((q.n + 1) * a.m))
  from orders o
  cross join lateral (select count(*) n from orders x
    where x.status = 'preparing' and x.id <> o.id and (o.paid_at is null or x.paid_at < o.paid_at)
      and x.created_at > now() - interval '12 hours') q
  cross join (select coalesce(avg(extract(epoch from t.ready_at - t.paid_at)) / 60, 3) m
    from (select ready_at, paid_at from orders where ready_at is not null and paid_at is not null order by ready_at desc limit 20) t) a
  where o.id = p_id
$$;

create or replace function staff_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when s.role = 'owner' and (coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
         or not exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified')) then 'owner'
    when s.role = 'barista' and s.created_at > now() - interval '14 hours' then 'barista'
  end
  from staff s where s.user_id = auth.uid()
$$;

create or replace function claim_barista(p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as $$  -- Supabase keeps crypt() in 'extensions'
declare v_name text; v_fails int; v_lock timestamptz; v_last timestamptz;
begin
  if auth.uid() is null then return 'Not signed in'; end if;
  perform pg_advisory_xact_lock(7001);                               -- parallel guesses queue up instead of racing
  if not exists (select 1 from barista_pins) then return 'No staff PIN yet. Owner: add one in Management → Settings.'; end if;
  select value::timestamptz into v_lock from settings where key = 'pin_lock_until';
  if v_lock > now() then
    return 'Too many wrong PINs. Try again after ' || to_char(v_lock at time zone 'Asia/Kolkata', 'HH24:MI') || ' (owner can still log in).';
  end if;
  select name into v_name from barista_pins where pin_hash = crypt(coalesce(p_pin, ''), pin_hash) limit 1;
  if v_name is null then
    select value::timestamptz into v_last from settings where key = 'pin_last_fail';
    if v_last is null or v_last < now() - interval '15 minutes' then update settings set value = '0' where key = 'pin_fails'; end if;
    insert into settings (key, value) values ('pin_last_fail', now()::text) on conflict (key) do update set value = excluded.value;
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

create or replace function set_sold_out(p_id text, p_sold_out boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if staff_role() is null then raise exception 'Not authorised'; end if;
  update menu_items set sold_out = p_sold_out where id = p_id;
  if not found then raise exception 'Item not found'; end if;
end $$;

-- staff_role() once per query, not once per row
drop policy if exists "owner reads audit" on audit_log;
create policy "owner reads audit" on audit_log for select to authenticated using ((select staff_role()) = 'owner');
drop policy if exists "staff read orders" on orders;
create policy "staff read orders" on orders for select to authenticated
  using ((select staff_role()) = 'owner' or ((select staff_role()) = 'barista' and created_at > now() - interval '1 day'));

-- indexes
create index if not exists orders_ready_at_idx on orders (ready_at desc) where ready_at is not null;
create index if not exists orders_created_at_idx on orders (created_at);
create index if not exists orders_paid_at_idx on orders (paid_at);

-- owner can replace / remove photos
drop policy if exists "owner updates menu photos" on storage.objects;
create policy "owner updates menu photos" on storage.objects for update to authenticated
  using (bucket_id = 'menu' and (select public.staff_role()) = 'owner') with check (bucket_id = 'menu' and (select public.staff_role()) = 'owner');
drop policy if exists "owner deletes menu photos" on storage.objects;
create policy "owner deletes menu photos" on storage.objects for delete to authenticated
  using (bucket_id = 'menu' and (select public.staff_role()) = 'owner');

-- leftover old signature + safety checks (NOT VALID: old rows are not re-checked)
drop function if exists customer_register(text, text, text);
alter table customers drop constraint if exists customers_stamps_chk;
alter table customers add constraint customers_stamps_chk check (stamps >= 0) not valid;
alter table orders drop constraint if exists orders_total_chk;
alter table orders add constraint orders_total_chk check (total >= 0 and subtotal >= 0) not valid;
