-- v7 (Dec 2026) — push notifications. Safe to re-run. Run once in Supabase → SQL Editor.
--  · customers can ask for a "your drink is ready" alert and (separately) for offers
--  · the owner sends offers from Management → Offers
--  · sending keys are created and kept inside Supabase (table app_secrets) — never in the website code

create table if not exists push_subs (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  order_id uuid,                 -- "ready" alert for this order
  customer_id uuid references customers (id) on delete set null,
  offers boolean not null default false,   -- customer ticked "send me offers"
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subs_order_idx on push_subs (order_id) where order_id is not null;
alter table push_subs enable row level security;            -- no policies: only the functions below and the 'push' edge function
revoke all on table push_subs from anon, authenticated;

create table if not exists app_secrets (key text primary key, value jsonb not null);
alter table app_secrets enable row level security;
revoke all on table app_secrets from anon, authenticated;

-- Phone asks for alerts: store its push address. Only real browser push services are accepted.
create or replace function save_push_sub(p_sub jsonb, p_order uuid, p_phone text, p_offers boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_ep text := p_sub ->> 'endpoint'; v_cust uuid;
begin
  if v_ep is null or length(v_ep) > 600
     or v_ep !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]*\.push\.apple\.com|[a-z0-9.-]*\.notify\.windows\.com|web\.push\.apple\.com)/'
  then raise exception 'This browser cannot receive notifications'; end if;
  if coalesce(p_sub #>> '{keys,p256dh}', '') = '' or coalesce(p_sub #>> '{keys,auth}', '') = '' then raise exception 'Bad subscription'; end if;
  if p_order is not null and not exists (select 1 from orders where id = p_order and status in ('new', 'preparing', 'ready')) then p_order := null; end if;
  if nullif(p_phone, '') is not null then select id into v_cust from customers where phone = p_phone; end if;
  insert into push_subs (endpoint, p256dh, auth, order_id, customer_id, offers)
  values (v_ep, p_sub #>> '{keys,p256dh}', p_sub #>> '{keys,auth}', p_order, v_cust, coalesce(p_offers, false))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth,
    order_id = coalesce(excluded.order_id, push_subs.order_id),
    customer_id = coalesce(excluded.customer_id, push_subs.customer_id),
    offers = push_subs.offers or excluded.offers,
    updated_at = now();
end $$;

-- "Stop offers" from the phone
create or replace function stop_push_offers(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  update push_subs set offers = false, updated_at = now() where endpoint = p_endpoint
$$;

-- Owner: how many phones will get an offer
create or replace function push_stats() returns json
language plpgsql security definer set search_path = public as $$
begin
  if staff_role() is distinct from 'owner' then raise exception 'Not authorised'; end if;
  return json_build_object('offers', (select count(*) from push_subs where offers),
                           'members', (select count(*) from push_subs where offers and customer_id is not null),
                           'all', (select count(*) from push_subs));
end $$;

revoke execute on function save_push_sub(jsonb, uuid, text, boolean), stop_push_offers(text), push_stats() from public;
grant execute on function save_push_sub(jsonb, uuid, text, boolean), stop_push_offers(text) to anon, authenticated;
grant execute on function push_stats() to authenticated;
