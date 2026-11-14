import { useEffect, useMemo, useState } from 'react';
import { Download, Search, Trash2, Copy, Cake, QrCode, KeyRound, ShieldCheck, ImagePlus, Star, UserPlus } from 'lucide-react';
import { supabase } from '../supabase';
import { inr, cls, fmtTime, fmtDate, istDate, istHour } from '../ui';
import { CATEGORIES, catName, itemsOf, optsText } from '../menu';

const STATUS_CLS = { new: 'bg-[#FADCDF]', preparing: 'bg-[#FCEBD2]', ready: 'bg-[#E6F2EC]', completed: 'bg-[#1F3B2C] text-[#FBF5EA]', cancelled: 'bg-[#EEE]' };
const TABS = [['dashboard', 'Dashboard'], ['orders', 'Orders'], ['customers', 'Customers'], ['promos', 'Promo codes'], ['menu', 'Menu & prices'], ['activity', 'Activity log'], ['settings', 'Settings']];
const sum = (rows, k) => rows.reduce((s, o) => s + Number(o[k] || 0), 0);

// Supabase returns max 1,000 rows per request — keep asking until everything is in
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

function downloadCSV(name, rows) {
  const esc = (v) => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop Excel running a customer-typed formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function ManagementMIS() {
  const [tab, setTab] = useState('dashboard');
  const [from, setFrom] = useState(istDate());
  const [to, setTo] = useState(istDate());
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const start = new Date(`${from}T00:00:00+05:30`).toISOString();
      const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000).toISOString();
      try {
        const data = await fetchAll(() => supabase.from('orders').select('*').gte('created_at', start).lt('created_at', end)
          .order('created_at', { ascending: false }).order('id'));
        if (!cancelled) { setError(''); setOrders(data); }
      } catch (e) { if (!cancelled) setError(e.message); }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [from, to]);

  const stats = useMemo(() => {
    const paid = orders.filter((o) => o.paid_at);
    const sold = paid.filter((o) => o.status !== 'cancelled');           // money kept
    const refunds = paid.filter((o) => o.status === 'cancelled');        // paid, then cancelled → money given back
    const revenue = sum(sold, 'total');
    const items = {}; const cats = {}; const hours = Array(24).fill(0); const reasons = {}; const refundBy = {};
    sold.forEach((o) => {
      hours[istHour(o.paid_at)] += Number(o.total);
      o.items.forEach((it) => {
        const k = `${it.name}${it.size === 'L' ? ' (L)' : ''}`;
        items[k] = (items[k] || 0) + it.qty;
        const c = catName(it.cat || 'Other');
        cats[c] = (cats[c] || 0) + Number(it.line_total || 0);
      });
    });
    orders.filter((o) => o.status === 'cancelled').forEach((o) => { const r = o.cancel_reason || 'No reason'; reasons[r] = (reasons[r] || 0) + 1; });
    refunds.forEach((o) => { const w = o.cancelled_by || 'unknown'; refundBy[w] = (refundBy[w] || 0) + Number(o.total); });
    const rated = orders.filter((o) => o.rating);
    const promo = sum(sold, 'promo_discount'); const reward = sum(sold, 'reward_discount'); const bday = sum(sold, 'birthday_discount');
    return {
      revenue, count: sold.length, avg: sold.length ? revenue / sold.length : 0,
      collected: sum(paid, 'total'), refunds: sum(refunds, 'total'), refundCount: refunds.length,
      refundBy: Object.entries(refundBy),
      discount: sum(sold, 'discount'), promo, reward, bday, otherDisc: sum(sold, 'discount') - promo - reward - bday,
      rewards: sold.filter((o) => o.reward_redeemed).length, bdays: sold.filter((o) => o.birthday_treat).length,
      cancelled: orders.filter((o) => o.status === 'cancelled').length,
      open: orders.filter((o) => ['new', 'preparing', 'ready'].includes(o.status)).length,
      rating: rated.length ? sum(rated, 'rating') / rated.length : 0, ratedCount: rated.length,
      lowRated: rated.filter((o) => o.rating <= 2),
      top: Object.entries(items).sort((a, b) => b[1] - a[1]).slice(0, 8),
      cats: Object.entries(cats).sort((a, b) => b[1] - a[1]),
      reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]),
      hours,
    };
  }, [orders]);

  const exportCSV = () => downloadCSV(`pop-and-pour-orders-${from}-to-${to}.csv`, [
    ['Order No', 'Date', 'Time', 'Customer', 'Phone', 'Items', 'Subtotal', 'Promo', 'Promo disc', 'Free soda disc', 'Birthday disc', 'Total',
      'Status', 'Paid at', 'Paid to', 'Payment ref', 'Cancel reason', 'Cancelled by', 'Refund', 'Rating'],
    ...orders.map((o) => [
      o.order_no, fmtDate(o.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' }), fmtTime(o.created_at), o.customer_name || '', o.customer_phone || '',
      o.items.map((it) => `${it.qty}x ${it.name}${it.size === 'L' ? ' (L)' : ''}${optsText(it) ? ` [${optsText(it)}]` : ''}`).join('; '),
      o.subtotal, o.promo_code || '', o.promo_discount, o.reward_discount, o.birthday_discount, o.total, o.status,
      o.paid_at ? fmtTime(o.paid_at) : '', o.paid_by || '', o.payment_ref || '', o.cancel_reason || '', o.cancelled_by || '',
      o.paid_at && o.status === 'cancelled' ? o.total : '', o.rating || '',
    ]),
  ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-2xl border border-[#F2DED5] bg-[#FFFDF8] p-1">
          {TABS.map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} className={`rounded-xl px-3 py-2 text-xs font-bold ${tab === id ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'hover:bg-[#FADCDF]'}`}>{label}</button>
          ))}
        </div>
        {(tab === 'dashboard' || tab === 'orders') && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={cls.input + ' w-auto'} />
            <span>to</span>
            <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={cls.input + ' w-auto'} />
            <button onClick={exportCSV} className={cls.btnGhost} title="Download orders CSV"><Download className="h-4 w-4" /></button>
            {loading && <span className="text-[#6B6259]">Loading…</span>}
          </div>
        )}
      </div>
      {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}

      {tab === 'dashboard' && <Dashboard s={stats} from={from} to={to} />}
      {tab === 'orders' && <OrdersTable orders={orders} />}
      {tab === 'customers' && <CustomersTab />}
      {tab === 'promos' && <PromosTab />}
      {tab === 'menu' && <MenuTab />}
      {tab === 'activity' && <ActivityTab />}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}

const Kpi = ({ label, value, warn }) => (
  <div className={`${cls.card} p-4`}><p className={cls.label}>{label}</p><p className={`font-serif text-2xl font-bold ${warn ? 'text-[#C0392B]' : ''}`}>{value}</p></div>
);

function Dashboard({ s, from, to }) {
  const [copied, setCopied] = useState(false);
  const active = s.hours.map((v, h) => (v ? h : null)).filter((h) => h != null);
  const lo = Math.min(8, ...active); const hi = Math.max(23, ...active);
  const max = Math.max(...s.hours, 1);
  const summary = () => [
    `Pop & Pour — ${from === to ? from : `${from} to ${to}`}`,
    `Sales: ${inr(s.revenue)} (${s.count} orders, avg ${inr(s.avg)})`,
    `Collected: ${inr(s.collected)} · Refunds: ${inr(s.refunds)} (${s.refundCount})`,
    `Net cash/UPI to tally: ${inr(s.revenue)}`,
    s.refundBy.length ? `Refunds by: ${s.refundBy.map(([w, a]) => `${w} ${inr(a)}`).join(', ')}` : '',
    `Discounts: promo ${inr(s.promo)} · free soda ${inr(s.reward)} (${s.rewards}) · birthday ${inr(s.bday)} (${s.bdays})${s.otherDisc > 0.5 ? ` · other ${inr(s.otherDisc)}` : ''}`,
    `Cancelled: ${s.cancelled}${s.ratedCount ? ` · Rating: ${s.rating.toFixed(1)}★ (${s.ratedCount})` : ''}`,
    `Top: ${s.top.slice(0, 5).map(([n, q]) => `${n} ×${q}`).join(', ') || '—'}`,
  ].filter(Boolean).join('\n');
  const copy = async () => { try { await navigator.clipboard.writeText(summary()); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ } };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Sales (net)" value={inr(s.revenue)} />
        <Kpi label="Orders" value={s.count} />
        <Kpi label="Avg ticket" value={inr(s.avg)} />
        <Kpi label="Refunds" value={`${inr(s.refunds)} · ${s.refundCount}`} warn={s.refundCount > 0} />
        <Kpi label="Discounts" value={inr(s.discount)} />
        <Kpi label="Open now" value={s.open} />
        <Kpi label="Cancelled" value={s.cancelled} />
        <Kpi label="Rating" value={s.ratedCount ? `${s.rating.toFixed(1)}★ · ${s.ratedCount}` : '—'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className={`${cls.card} p-4 lg:col-span-2`}>
          <p className={cls.label}>Sales by hour</p>
          <div className="flex h-40 gap-1">
            {s.hours.slice(lo, hi + 1).map((v, i) => (
              <div key={i} className="flex h-full flex-1 flex-col" title={`${i + lo}:00 · ${inr(v)}`}>
                <div className="flex flex-1 items-end"><div className="w-full rounded-t-md bg-[#E8744F]" style={{ height: `${(v / max) * 100}%`, minHeight: v ? 2 : 0 }} /></div>
                <span className="text-center text-[10px] text-[#6B6259]">{i + lo}</span>
              </div>
            ))}
          </div>
        </div>
        <div className={`${cls.card} p-4`}>
          <p className={cls.label}>Top drinks</p>
          {s.top.length === 0 && <p className="text-xs text-[#6B6259]">No paid orders in range.</p>}
          <ol className="space-y-1.5 text-sm">
            {s.top.map(([name, qty]) => <li key={name} className="flex justify-between"><span>{name}</span><b>{qty}</b></li>)}
          </ol>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className={`${cls.card} space-y-4 p-4 lg:col-span-2`}>
          <div>
            <p className={cls.label}>Sales by series</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {s.cats.map(([name, amt]) => (
                <div key={name} className="flex justify-between rounded-xl bg-[#F4EBE1] px-3 py-2 text-sm"><span>{name}</span><b>{inr(amt)}</b></div>
              ))}
            </div>
          </div>
          {s.lowRated.length > 0 && (
            <div>
              <p className={cls.label}>Low ratings — follow up</p>
              {s.lowRated.map((o) => (
                <p key={o.id} className="flex justify-between text-xs"><span>#{o.order_no} · {o.customer_name || 'Guest'} · {o.items.map((it) => it.name).join(', ')}</span><b>{o.rating}★</b></p>
              ))}
            </div>
          )}
        </div>
        <div className={`${cls.card} p-4`}>
          <p className={cls.label}>Day close</p>
          <pre className="whitespace-pre-wrap font-sans text-xs text-[#1F3B2C]">{summary()}</pre>
          <button onClick={copy} className={`${cls.btnGhost} mt-3 flex items-center gap-1`}><Copy className="h-3.5 w-3.5" />{copied ? 'Copied!' : 'Copy for WhatsApp'}</button>
          {s.reasons.length > 0 && (
            <div className="mt-4">
              <p className={cls.label}>Cancel reasons</p>
              {s.reasons.map(([r, n]) => <p key={r} className="flex justify-between text-xs"><span>{r}</span><b>{n}</b></p>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function OrdersTable({ orders }) {
  return (
    <div className={`${cls.card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead className="bg-[#F4EBE1] text-left text-xs uppercase tracking-wider text-[#6B6259]">
          <tr><th className="p-3">#</th><th className="p-3">Time</th><th className="p-3">Customer</th><th className="p-3">Items</th><th className="p-3 text-right">Total</th><th className="p-3">Status</th><th className="p-3">Rating</th></tr>
        </thead>
        <tbody className="divide-y divide-[#F2DED5]">
          {orders.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-xs text-[#6B6259]">No orders in this range.</td></tr>}
          {orders.map((o) => (
            <tr key={o.id}>
              <td className="p-3 font-bold">{o.order_no}</td>
              <td className="p-3">{fmtDate(o.created_at)} {fmtTime(o.created_at)}</td>
              <td className="p-3">{o.customer_name || 'Guest'}{o.customer_phone ? <span className="block text-xs text-[#6B6259]">{o.customer_phone}</span> : null}</td>
              <td className="p-3 text-xs">{o.items.map((it) => `${it.qty}× ${it.name}${it.size === 'L' ? ' (L)' : ''}`).join(', ')}</td>
              <td className="p-3 text-right font-bold">{inr(o.total)}{Number(o.discount) > 0 && <span className="block text-xs font-normal text-[#6B6259]">−{inr(o.discount)}</span>}</td>
              <td className="p-3">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_CLS[o.status]}`}>{o.paid_at && o.status === 'cancelled' ? 'refunded' : o.status}</span>
                {o.paid_by && <span className="block text-[11px] text-[#6B6259]">paid to {o.paid_by}{o.payment_ref ? ` · ${o.payment_ref}` : ''}</span>}
                {o.cancel_reason && <span className="block text-[11px] text-[#6B6259]">{o.cancel_reason}{o.cancelled_by ? ` · by ${o.cancelled_by}` : ''}</span>}
              </td>
              <td className="p-3">{o.rating ? `${o.rating}★` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const daysToBirthday = (iso) => {
  if (!iso) return null;
  const [, m, d] = iso.split('-').map(Number);
  const [y0, m0, d0] = istDate().split('-').map(Number);
  const now = Date.UTC(y0, m0 - 1, d0);
  const at = (y) => {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return Date.UTC(y, m - 1, m === 2 && d === 29 && !leap ? 28 : d); // 29 Feb → 28 Feb in other years
  };
  let next = at(y0);
  if (next < now) next = at(y0 + 1);
  return Math.round((next - now) / 86400000);
};

function CustomersTab() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const load = () => fetchAll(() => supabase.from('customers').select('id,name,phone,stamps,birthday,birthday_year,created_at').order('created_at', { ascending: false }).order('id'))
    .then(setRows, (e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const remove = async (c) => {
    if (!window.confirm(`Delete ${c.name} (${c.phone}) permanently?\nTheir stamps are lost; their past orders stay as "Deleted customer".`)) return;
    const { error: err } = await supabase.rpc('delete_customer', { p_id: c.id });
    if (err) setError(err.message); else load();
  };
  const list = rows.filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(q.toLowerCase()));
  const bdays = rows.map((c) => ({ ...c, days: daysToBirthday(c.birthday) })).filter((c) => c.days != null && c.days <= 30).sort((a, b) => a.days - b.days);
  const csv = () => downloadCSV(`pop-and-pour-customers-${istDate()}.csv`,
    [['Name', 'Mobile', 'Stamps', 'Birthday', 'Joined'], ...rows.map((c) => [c.name, c.phone, c.stamps, c.birthday || '', fmtDate(c.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' })])]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-3 top-3 h-4 w-4 text-[#6B6259]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone" className={`${cls.input} pl-9`} />
        </div>
        <button onClick={csv} className={`${cls.btnGhost} flex items-center gap-1`}><Download className="h-4 w-4" /> Download all ({rows.length})</button>
      </div>
      {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}
      {bdays.length > 0 && (
        <div className={`${cls.card} p-4`}>
          <p className={`${cls.label} flex items-center gap-1`}><Cake className="h-4 w-4 text-[#E8744F]" /> Birthdays in the next 30 days · free Sparkling Soda from 3 days before to 3 days after</p>
          <div className="flex flex-wrap gap-2">
            {bdays.map((c) => (
              <a key={c.id} target="_blank" rel="noreferrer" className="rounded-full bg-[#FADCDF] px-3 py-1 text-xs font-bold hover:bg-[#F5C9CE]"
                href={`https://wa.me/91${c.phone}?text=${encodeURIComponent(`Happy birthday ${c.name.split(' ')[0]}! 🎂 A free Sparkling Soda is waiting for you at Pop & Pour — order with your mobile number between 3 days before and 3 days after your birthday.`)}`}>
                {c.name} · {c.days === 0 ? 'today 🎉' : `in ${c.days}d`}{c.birthday_year === Number(istDate().slice(0, 4)) ? ' · treat used' : ''}
              </a>
            ))}
          </div>
        </div>
      )}
      <div className={`${cls.card} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className="bg-[#F4EBE1] text-left text-xs uppercase tracking-wider text-[#6B6259]">
            <tr><th className="p-3">Name</th><th className="p-3">Mobile</th><th className="p-3 text-right">Stamps</th><th className="p-3">Birthday</th><th className="p-3">Joined</th><th className="p-3" /></tr>
          </thead>
          <tbody className="divide-y divide-[#F2DED5]">
            {list.map((c) => (
              <tr key={c.id}>
                <td className="p-3 font-bold">{c.name}</td><td className="p-3">{c.phone}</td><td className="p-3 text-right">{c.stamps}</td>
                <td className="p-3">{c.birthday ? fmtDate(`${c.birthday}T12:00:00+05:30`) : '—'}</td>
                <td className="p-3">{fmtDate(c.created_at, { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                <td className="p-3"><button onClick={() => remove(c)} title="Delete customer (on request)" className="rounded-lg bg-[#FADCDF] p-1.5"><Trash2 className="h-4 w-4" /></button></td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-xs text-[#6B6259]">No customers yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PromosTab() {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ code: '', type: 'percent', value: '', min_order: '' });
  const [error, setError] = useState('');
  const load = () => supabase.from('promos').select('*').order('created_at', { ascending: false })
    .then(({ data, error: err }) => { if (err) setError(err.message); else setRows(data); });
  useEffect(() => { load(); }, []);

  const add = async (e) => {
    e.preventDefault();
    const value = Number(form.value);
    const code = form.code.trim().toUpperCase().replace(/\s+/g, '');
    if (!code || !(value > 0)) return setError('Code and a positive value are required');
    if (form.type === 'percent' && value > 100) return setError('Percent cannot exceed 100');
    const { error: err } = await supabase.from('promos').insert({ code, type: form.type, value, min_order: Number(form.min_order) || 0 });
    if (err) return setError(err.message);
    setError(''); setForm({ code: '', type: 'percent', value: '', min_order: '' }); load();
  };
  const act = async (q) => { const { error: err } = await q; setError(err ? err.message : ''); load(); };
  const toggle = (p) => act(supabase.from('promos').update({ active: !p.active }).eq('code', p.code));
  const remove = (p) => { if (window.confirm(`Delete ${p.code}?`)) act(supabase.from('promos').delete().eq('code', p.code)); };
  const f = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="space-y-4">
      <form onSubmit={add} className={`${cls.card} grid gap-3 p-4 sm:grid-cols-5`}>
        <div><label className={cls.label}>Code</label><input value={form.code} maxLength={20} onChange={f('code')} placeholder="WELCOME10" className={cls.input} /></div>
        <div><label className={cls.label}>Type</label>
          <select value={form.type} onChange={f('type')} className={cls.input}><option value="percent">% off</option><option value="flat">₹ off</option></select></div>
        <div><label className={cls.label}>Value</label><input type="number" min="1" max={form.type === 'percent' ? 100 : undefined} value={form.value} onChange={f('value')} className={cls.input} /></div>
        <div><label className={cls.label}>Min order ₹</label><input type="number" min="0" value={form.min_order} onChange={f('min_order')} className={cls.input} /></div>
        <div className="flex items-end"><button type="submit" className={`${cls.btn} w-full`}>Add code</button></div>
        {error && <p className="text-xs font-bold text-[#C0392B] sm:col-span-5">{error}</p>}
      </form>
      <div className={`${cls.card} divide-y divide-[#F2DED5]`}>
        {rows.length === 0 && <p className="p-6 text-center text-xs text-[#6B6259]">No promo codes yet.</p>}
        {rows.map((p) => (
          <div key={p.code} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <div>
              <b>{p.code}</b> · {p.type === 'percent' ? `${Number(p.value)}% off` : `${inr(p.value)} off`}
              {Number(p.min_order) > 0 && <span className="text-xs text-[#6B6259]"> · min {inr(p.min_order)}</span>}
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => toggle(p)} className={`rounded-full px-3 py-1 text-xs font-bold ${p.active ? 'bg-[#E6F2EC]' : 'bg-[#EEE] text-[#6B6259]'}`}>{p.active ? 'Active' : 'Paused'}</button>
              <button onClick={() => remove(p)} className="rounded-lg bg-[#FADCDF] p-1.5"><Trash2 className="h-4 w-4" /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Phone photos are 3–10 MB — shrink to ≤800 px JPEG before upload
async function toJpeg(file, max = 800) {
  const img = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.8));
}

function MenuTab() {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState('');
  const load = () => supabase.from('menu_items').select('*').order('sort').then(({ data, error }) => { if (error) setMsg(error.message); else setRows(data); });
  useEffect(() => { load(); }, []);
  const edit = (id, k, v) => setRows((r) => r.map((m) => (m.id === id ? { ...m, [k]: v, _dirty: { ...m._dirty, [k]: true } } : m)));
  const save = async (m) => {
    const patch = {};
    for (const k of Object.keys(m._dirty || {})) {
      if (k === 'name') { if (!m.name.trim()) return setMsg('Name cannot be empty'); patch.name = m.name.trim(); }
      if (k === 'descr') patch.descr = m.descr?.trim() || null;
      if (k === 'price_r') { const p = Number(m.price_r); if (m.price_r === '' || !(p > 0)) return setMsg(`${m.name}: enter a price above ₹0`); patch.price_r = p; }
      if (k === 'price_l') { const p = Number(m.price_l); if (m.price_l !== '' && m.price_l != null && !(p > 0)) return setMsg(`${m.name}: large price must be above ₹0, or blank`); patch.price_l = m.price_l === '' || m.price_l == null ? null : p; }
      if (k === 'sold_out') patch.sold_out = m.sold_out;
    }
    const { error } = await supabase.from('menu_items').update(patch).eq('id', m.id); // only changed fields → won't undo a barista's sold-out tap
    setMsg(error ? error.message : `${m.name} saved`); if (!error) load();
  };
  const upload = async (m, file) => {
    if (!file) return;
    setMsg(`Uploading photo for ${m.name}…`);
    try {
      const blob = await toJpeg(file);
      const path = `${m.id}-${Date.now()}.jpg`;
      const { error } = await supabase.storage.from('menu').upload(path, blob, { contentType: 'image/jpeg' });
      if (error) throw error;
      const url = supabase.storage.from('menu').getPublicUrl(path).data.publicUrl;
      const { error: e2 } = await supabase.from('menu_items').update({ photo_url: url }).eq('id', m.id);
      if (e2) throw e2;
      setMsg(`${m.name} photo updated`); load();
    } catch (e) { setMsg(e.message); }
  };
  const groups = [{ id: 'addon', name: 'Add-ons' }, ...CATEGORIES];
  return (
    <div className="space-y-4">
      <p className="text-xs text-[#6B6259]">Edit a price or name, then press Save on that row. Tap the photo to replace it with your own. Changes show on the kiosk within a minute.</p>
      {msg && <p className="text-xs font-bold">{msg}</p>}
      {groups.map((g) => (
        <div key={g.id} className={`${cls.card} overflow-x-auto`}>
          <div className="bg-[#F4EBE1] px-3 py-2 text-xs font-black uppercase tracking-widest">{g.name}</div>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-[#F2DED5]">
              {itemsOf(rows, g.id).map((m) => (
                <tr key={m.id}>
                  {g.id !== 'addon' && (
                    <td className="p-2">
                      <label className="relative block h-12 w-16 cursor-pointer overflow-hidden rounded-lg bg-[#F4EBE1]" title="Upload your own photo">
                        {m.photo_url ? <img src={m.photo_url} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="m-auto mt-3 h-5 w-5 text-[#6B6259]" />}
                        <input type="file" accept="image/*" className="hidden" onChange={(e) => upload(m, e.target.files[0])} />
                      </label>
                    </td>
                  )}
                  <td className="p-2"><input value={m.name} onChange={(e) => edit(m.id, 'name', e.target.value)} className={`${cls.input} min-w-36`} /></td>
                  <td className="p-2"><input value={m.descr || ''} onChange={(e) => edit(m.id, 'descr', e.target.value)} className={`${cls.input} min-w-44`} placeholder="Description" /></td>
                  <td className="p-2"><label className={cls.label}>₹ {g.id === 'addon' ? 'Add' : 'R'}</label><input type="number" min="1" value={m.price_r} onChange={(e) => edit(m.id, 'price_r', e.target.value)} className={`${cls.input} w-24`} /></td>
                  <td className="p-2">{g.id !== 'addon' && <><label className={cls.label}>₹ L</label><input type="number" min="1" value={m.price_l ?? ''} onChange={(e) => edit(m.id, 'price_l', e.target.value)} className={`${cls.input} w-24`} placeholder="—" /></>}</td>
                  <td className="p-2 text-xs font-bold"><label className="flex items-center gap-1"><input type="checkbox" checked={m.sold_out} onChange={(e) => edit(m.id, 'sold_out', e.target.checked)} />Sold out</label></td>
                  <td className="p-2"><button disabled={!m._dirty} onClick={() => save(m)} className={cls.btn}>Save</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

const HIDE = new Set(['paid_at', 'ready_at', 'completed_at', 'cancelled_at', 'rated_at', 'stamp_earned', 'created_at']);
const val = (v) => (v == null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const TBL = { orders: 'Order #', menu_items: 'Menu', promos: 'Promo', barista_pins: 'Staff PIN', customers: 'Customer' };

function ActivityTab() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(300)
      .then(({ data, error: err }) => { if (err) setError(err.message); else setRows(data); });
  }, []);
  const describe = (r) => {
    if (r.op === 'insert') return 'added';
    if (r.op === 'delete') return 'deleted';
    return Object.entries(r.changes || {}).filter(([k]) => !HIDE.has(k)).map(([k, [a, b]]) => `${k.replace(/_/g, ' ')}: ${val(a)} → ${val(b)}`).join(' · ');
  };
  return (
    <div className={`${cls.card} overflow-x-auto`}>
      <p className="p-3 text-xs text-[#6B6259]">Last 300 changes — who changed order status, prices, sold-out, promos and staff PINs. Refunds are highlighted.</p>
      {error && <p className="px-3 text-xs font-bold text-[#C0392B]">{error}</p>}
      <table className="w-full text-sm">
        <thead className="bg-[#F4EBE1] text-left text-xs uppercase tracking-wider text-[#6B6259]">
          <tr><th className="p-3">When</th><th className="p-3">Who</th><th className="p-3">What</th><th className="p-3">Change</th></tr>
        </thead>
        <tbody className="divide-y divide-[#F2DED5]">
          {rows == null && <tr><td colSpan={4} className="p-6 text-center text-xs text-[#6B6259]">Loading…</td></tr>}
          {rows?.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-xs text-[#6B6259]">No activity yet.</td></tr>}
          {rows?.map((r) => {
            const refund = r.changes?.status?.[1] === 'cancelled' && r.changes?.status?.[0] !== 'new';
            return (
              <tr key={r.id} className={refund ? 'bg-[#FADCDF]/50' : ''}>
                <td className="whitespace-nowrap p-3 text-xs">{fmtDate(r.at)} {fmtTime(r.at)}</td>
                <td className="p-3 text-xs font-bold">{r.actor}</td>
                <td className="whitespace-nowrap p-3 text-xs">{TBL[r.tbl] || r.tbl}{r.tbl === 'orders' ? '' : ' '}{r.ref}</td>
                <td className="p-3 text-xs">{refund && <b className="text-[#C0392B]">REFUND · </b>}{describe(r)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SettingsTab() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <StaffPins />
      <TwoFactor />
      <div className={`${cls.card} space-y-3 p-4`}>
        <h3 className="flex items-center gap-2 text-sm font-black"><QrCode className="h-4 w-4" /> QR poster for tables & counter</h3>
        <p className="text-xs text-[#6B6259]">Customers scan to order from their phone while they queue. Print on A4.</p>
        <a href="/poster.html" target="_blank" rel="noreferrer" className={`${cls.btn} inline-block`}>Open printable poster</a>
        <p className="text-[11px] text-[#6B6259]">The printed QR opens popandpours.netlify.app — keep that site name.</p>
      </div>
    </div>
  );
}

function StaffPins() {
  const [rows, setRows] = useState([]);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => supabase.rpc('list_staff_pins').then(({ data, error }) => (error ? setMsg(error.message) : setRows(data || [])));
  useEffect(() => { load(); }, []);
  const add = async (e) => {
    e.preventDefault();
    const { error } = await supabase.rpc('add_staff_pin', { p_name: name, p_pin: pin });
    setMsg(error ? error.message : `PIN saved for ${name.trim()}`);
    if (!error) { setName(''); setPin(''); load(); }
  };
  const remove = async (r) => {
    if (!window.confirm(`Remove ${r.name}? Their PIN stops working immediately.`)) return;
    const { error } = await supabase.rpc('remove_staff_pin', { p_id: r.id });
    setMsg(error ? error.message : `${r.name} removed`); load();
  };
  return (
    <form onSubmit={add} className={`${cls.card} space-y-3 p-4`}>
      <h3 className="flex items-center gap-2 text-sm font-black"><KeyRound className="h-4 w-4" /> Staff PINs</h3>
      <p className="text-xs text-[#6B6259]">Each barista gets their own 6-digit PIN, so the Activity log shows who took payment or cancelled. Barista login lasts for the day. 5 wrong PINs lock the counter for 15 minutes (you can still log in). Saving a new PIN for the same name replaces the old one.</p>
      <ul className="divide-y divide-[#F2DED5] text-sm">
        {rows.length === 0 && <li className="py-2 text-xs font-bold text-[#C0392B]">No staff PIN yet — baristas cannot log in until you add one.</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between py-2"><span className="font-bold">{r.name}</span>
            <button type="button" onClick={() => remove(r)} className="rounded-lg bg-[#FADCDF] p-1.5" title="Remove"><Trash2 className="h-4 w-4" /></button></li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="Staff name" className={`${cls.input} max-w-40`} />
        <input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className={`${cls.input} max-w-32`} placeholder="6-digit PIN" />
        <button type="submit" disabled={pin.length !== 6 || !name.trim()} className={`${cls.btn} flex items-center gap-1`}><UserPlus className="h-4 w-4" /> Save</button>
      </div>
      {msg && <p className="text-xs font-bold">{msg}</p>}
    </form>
  );
}

// Owner 2-step login with Google Authenticator / any authenticator app (free)
function TwoFactor() {
  const [factors, setFactors] = useState(null);
  const [enroll, setEnroll] = useState(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => supabase.auth.mfa.listFactors().then(({ data }) => setFactors(data?.totp || []));
  useEffect(() => { load(); }, []);
  const start = async () => {
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Owner ${Date.now()}` });
    if (error) return setMsg(error.message);
    setEnroll(data); setMsg('');
  };
  const verify = async (e) => {
    e.preventDefault();
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll.id, code });
    if (error) return setMsg(error.message);
    setEnroll(null); setCode(''); setMsg('2-step login is ON. Keep the authenticator app on your phone.'); load();
  };
  const off = async (f) => {
    if (!window.confirm('Turn off 2-step login?')) return;
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    setMsg(error ? error.message : '2-step login is OFF'); load();
  };
  return (
    <div className={`${cls.card} space-y-3 p-4`}>
      <h3 className="flex items-center gap-2 text-sm font-black"><ShieldCheck className="h-4 w-4" /> Owner 2-step login</h3>
      <p className="text-xs text-[#6B6259]">After your password, Management also asks for a 6-digit code from Google Authenticator on your phone. Someone with only your password cannot see customer data.</p>
      {factors?.length > 0 && !enroll && (
        <div className="flex items-center justify-between rounded-xl bg-[#E6F2EC] px-3 py-2 text-xs font-bold">
          <span className="flex items-center gap-1"><Star className="h-3.5 w-3.5" /> 2-step login is ON</span>
          <button onClick={() => off(factors[0])} className="underline">Turn off</button>
        </div>
      )}
      {factors?.length === 0 && !enroll && <button onClick={start} className={cls.btn}>Turn on 2-step login</button>}
      {enroll && (
        <form onSubmit={verify} className="space-y-2">
          <p className="text-xs">1. Open Google Authenticator → + → Scan QR code.</p>
          <img src={enroll.totp.qr_code} alt="2-step QR code" className="h-40 w-40 rounded-xl bg-white p-2" />
          <p className="break-all text-[11px] text-[#6B6259]">Or type this key: {enroll.totp.secret}</p>
          <p className="text-xs">2. Enter the 6-digit code it shows:</p>
          <div className="flex gap-2">
            <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className={`${cls.input} max-w-32`} />
            <button type="submit" disabled={code.length !== 6} className={cls.btn}>Confirm</button>
          </div>
        </form>
      )}
      {msg && <p className="text-xs font-bold">{msg}</p>}
    </div>
  );
}
