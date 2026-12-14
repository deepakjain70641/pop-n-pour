// Supabase Edge Function "push" — sends phone notifications for Pop & Pour.
//   {action:'key'}                      → public key the browser needs to subscribe (anyone)
//   {action:'ready', order_id}          → "Your drink is ready" to that order's phones (barista / owner only)
//   {action:'offer', title, body}       → offer to every phone that ticked "send me offers" (owner only)
// The private sending key is created here on first use and kept in table app_secrets (locked; never leaves Supabase).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const named = (k: string) => { try { return JSON.parse(Deno.env.get(k) || '{}').default; } catch { return undefined; } };
const SECRET = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || named('SUPABASE_SECRET_KEYS');           // old or new key system
const PUBLIC_KEY = Deno.env.get('SUPABASE_ANON_KEY') || named('SUPABASE_PUBLISHABLE_KEYS');
const admin = createClient(URL_, SECRET!, { auth: { persistSession: false } });
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function keys() {
  const { data } = await admin.from('app_secrets').select('value').eq('key', 'vapid').maybeSingle();
  if (data) return data.value as { publicKey: string; privateKey: string };
  const k = webpush.generateVAPIDKeys();
  await admin.from('app_secrets').upsert({ key: 'vapid', value: k }, { onConflict: 'key', ignoreDuplicates: true });
  const { data: again } = await admin.from('app_secrets').select('value').eq('key', 'vapid').single(); // two first calls at once: both use the saved pair
  return again!.value as { publicKey: string; privateKey: string };
}

async function roleOf(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return null;
  const asUser = createClient(URL_, PUBLIC_KEY!, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data } = await asUser.rpc('staff_role');
  return data as string | null;
}

type Sub = { endpoint: string; p256dh: string; auth: string };
async function sendAll(subs: Sub[], payload: object) {
  const k = await keys();
  webpush.setVapidDetails('mailto:cainfo.abhl@gmail.com', k.publicKey, k.privateKey);
  let sent = 0; const dead: string[] = [];
  for (let i = 0; i < subs.length; i += 50) {
    const res = await Promise.allSettled(subs.slice(i, i + 50).map((s) =>
      webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600 })));
    res.forEach((r, j) => {
      if (r.status === 'fulfilled') sent += 1;
      else if ([404, 410].includes((r.reason as { statusCode?: number })?.statusCode ?? 0)) dead.push(subs[i + j].endpoint); // phone unsubscribed
    });
  }
  if (dead.length) await admin.from('push_subs').delete().in('endpoint', dead);
  return { sent, failed: subs.length - sent, removed: dead.length };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    if (b.action === 'key') return reply({ key: (await keys()).publicKey });

    const role = await roleOf(req);
    if (b.action === 'ready') {
      if (!role) return reply({ error: 'Not authorised' }, 401);
      const { data: o } = await admin.from('orders').select('id, order_no, status').eq('id', b.order_id).maybeSingle();
      if (!o || o.status !== 'ready') return reply({ sent: 0 });
      const { data: subs } = await admin.from('push_subs').select('endpoint, p256dh, auth').eq('order_id', o.id);
      const r = await sendAll(subs || [], { title: `Order #${o.order_no} is ready! 🔔`, body: 'Please collect your drink at the counter.', tag: `order-${o.order_no}`, url: '/' });
      await admin.from('push_subs').update({ order_id: null }).eq('order_id', o.id);
      return reply(r);
    }
    if (b.action === 'offer') {
      if (role !== 'owner') return reply({ error: 'Only the owner can send offers' }, 403);
      const title = String(b.title || '').trim().slice(0, 60); const body = String(b.body || '').trim().slice(0, 180);
      if (!title || !body) return reply({ error: 'Write a title and a message' }, 400);
      const { data: subs } = await admin.from('push_subs').select('endpoint, p256dh, auth').eq('offers', true);
      const r = await sendAll(subs || [], { title, body, tag: 'offer', url: '/' });
      await admin.from('audit_log').insert({ actor: 'owner', tbl: 'push', ref: 'offer', op: 'insert', changes: { offer: [null, `${title} — ${body}`], sent: [null, r.sent] } }).then(() => {}, () => {});
      return reply(r);
    }
    return reply({ error: 'Unknown action' }, 400);
  } catch (e) {
    return reply({ error: String((e as Error)?.message || e) }, 500);
  }
});
