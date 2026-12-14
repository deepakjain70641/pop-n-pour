import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2, Copy, QrCode, KeyRound, ShieldCheck, Star, UserPlus, RefreshCw, Unlock } from 'lucide-react';
import { supabase } from '../supabase';
import { notifyReady } from '../push';
import { inr, cls, fmtTime, fmtDate, istDate, istHour } from '../ui';
import { CATEGORIES, catName, itemsOf, optsText, photoOf } from '../menu';

const STATUS_CLS = { new: 'bg-[#FADCDF]', preparing: 'bg-[#FCEBD2]', ready: 'bg-[#E6F2EC]', completed: 'bg-[#1F3B2C] text-[#FBF5EA]', cancelled: 'bg-[#EEE]' };
const TABS = [['dashboard', 'Dashboard'], ['orders', 'Orders'], ['customers', 'Customers'], ['offers', 'Send offer'], ['promos', 'Promo codes'], ['menu', 'Menu & prices'], ['activity', 'Activity log'], ['settings', 'Settings']];
// same name is sold in two series (Peach Pop soda ₹90 vs popping ₹120) — always show which
const DUP = { popping: 'Popping', sugarfree: 'No sugar' };
const drinkName = (it) => `${it.name}${DUP[it.cat] && !it.name.toLowerCase().includes(DUP[it.cat].toLowerCase().split(' ')[0]) ? ` (${DUP[it.cat]})` : ''}${it.size === 'L' ? ' (L)' : ''}`;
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
  const [tick, setTick] = useState(0);
  const lastRange = useRef('');
  const [openAll, setOpenAll] = useState([]); // every unfinished order, whatever its date
  const refresh = () => setTick((t) => t + 1);
  useEffect(() => { // keep the numbers live while the app is open
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60000);
    const v = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, []);
  useEffect(() => {
    supabase.from('orders').select('*').in('status', ['new', 'preparing', 'ready']).order('created_at')
      .then(({ data }) => data && setOpenAll(data));
  }, [tick]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!from || !to || to < from) { setOrders([]); setLoading(false); return; }   // empty / reversed dates: nothing to load
      if (lastRange.current !== `${from}|${to}`) { setOrders([]); lastRange.current = `${from}|${to}`; } // new dates: never show the old range
      setLoading(true);
      const start = new Date(`${from}T00:00:00+05:30`).toISOString();
      const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000).toISOString();
      try {
        const data = await fetchAll(() => supabase.from('orders').select('*')
          .or(`and(paid_at.gte.${start},paid_at.lt.${end}),and(paid_at.is.null,created_at.gte.${start},created_at.lt.${end})`) // a day = the day it was PAID (unpaid: the day it was placed)
          .order('created_at', { ascending: false }).order('id'));
        if (!cancelled) { setError(''); setOrders(data); }
      } catch (e) { if (!cancelled) { setError(e.message); setOrders([]); } }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [from, to, tick]);

  const stats = useMemo(() => {
    const paid = orders.filter((o) => o.paid_at);
    const sold = paid.filter((o) => o.status !== 'cancelled');           // money kept
    const refunds = paid.filter((o) => o.status === 'cancelled');        // paid, then cancelled → money given back
    const revenue = sum(sold, 'total');
    const items = {}; const cats = {}; const hours = Array(24).fill(0); const reasons = {}; const refundBy = {};
    sold.forEach((o) => {
      hours[istHour(o.paid_at)] += Number(o.total);
      const ratio = Number(o.subtotal) > 0 ? Number(o.total) / Number(o.subtotal) : 1;   // share each line of the discount so series add up to net sales
      (o.items || []).forEach((it) => {
        const k = drinkName(it);
        items[k] = (items[k] || 0) + it.qty;
        const c = catName(it.cat || 'Other');
        cats[c] = (cats[c] || 0) + Number(it.line_total || 0) * ratio;
      });
    });
    orders.filter((o) => o.status === 'cancelled').forEach((o) => { const r = o.cancel_reason || 'No reason'; reasons[r] = (reasons[r] || 0) + 1; });
    refunds.forEach((o) => { const w = o.cancelled_by || 'unknown'; refundBy[w] = (refundBy[w] || 0) + Number(o.total); });
    const takenBy = {}; // money each barista should hand over = taken − refunds they gave
    paid.forEach((o) => { const w = o.paid_by || 'unknown'; takenBy[w] = (takenBy[w] || 0) + Number(o.total); });
    refunds.forEach((o) => { const w = o.cancelled_by || 'unknown'; takenBy[w] = (takenBy[w] || 0) - Number(o.total); });
    const rated = orders.filter((o) => o.rating);
    const promo = sum(sold, 'promo_discount'); const reward = sum(sold, 'reward_discount');
    return {
      revenue, count: sold.length, avg: sold.length ? revenue / sold.length : 0,
      collected: sum(paid, 'total'), refunds: sum(refunds, 'total'), refundCount: refunds.length,
      refundBy: Object.entries(refundBy), takenBy: Object.entries(takenBy).sort((a, b) => b[1] - a[1]),
      discount: sum(sold, 'discount'), promo, reward, otherDisc: sum(sold, 'discount') - promo - reward,
      rewards: sold.filter((o) => o.reward_redeemed).length,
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

  const dayOff = (n) => istDate(new Date(Date.now() - n * 86400000));
  const presets = [['Today', dayOff(0), dayOff(0)], ['Yesterday', dayOff(1), dayOff(1)], ['Last 7 days', dayOff(6), dayOff(0)], ['This month', `${dayOff(0).slice(0, 8)}01`, dayOff(0)]];
  const exportCSV = () => downloadCSV(`pop-and-pour-orders-${from}-to-${to}.csv`, [
    ['Order No', 'Date', 'Time', 'Customer', 'Phone', 'Items', 'Subtotal', 'Promo', 'Promo disc', 'Free soda disc', 'Total', 'Net sales',
      'Status', 'Paid at', 'Paid to', 'Payment ref', 'Cancel reason', 'Cancelled by', 'Refund', 'Rating'],
    ...orders.map((o) => [
      o.order_no, fmtDate(o.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' }), fmtTime(o.created_at), o.customer_name || '', String(o.customer_phone || '').replace(/^\+/, ''),
      (o.items || []).map((it) => `${it.qty}x ${drinkName(it)}${optsText(it) ? ` [${optsText(it)}]` : ''}`).join('; '),
      o.subtotal, o.promo_code || '', o.promo_discount, o.reward_discount, o.total, o.paid_at && o.status !== 'cancelled' ? o.total : 0, o.status,
      o.paid_at ? `${fmtDate(o.paid_at, { day: '2-digit', month: '2-digit', year: 'numeric' })} ${fmtTime(o.paid_at)}` : '', o.paid_by || '', o.payment_ref || '', o.cancel_reason || '', o.cancelled_by || '',
      o.paid_at && o.status === 'cancelled' ? o.total : '', o.rating || '',
    ]),
  ]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-1 md:flex md:flex-wrap">
        {TABS.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`min-h-10 rounded-xl px-2 text-[11px] font-bold leading-tight md:px-3.5 md:text-xs ${tab === id ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#FFFDF8] hover:bg-[#FADCDF]'}`}>{label}</button>
        ))}
      </div>
      {(tab === 'dashboard' || tab === 'orders') && (
        <div className={`${cls.card} flex flex-wrap items-center gap-2 p-2 text-xs font-bold`}>
          {presets.map(([label, f, t]) => (
            <button key={label} onClick={() => { setFrom(f); setTo(t); }}
              className={`min-h-9 rounded-lg px-3 ${from === f && to === t ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#F4EBE1]'}`}>{label}</button>
          ))}
          <span className="flex w-full items-center gap-1.5 sm:w-auto">
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="min-h-9 min-w-0 flex-1 rounded-lg border border-[#F2DED5] bg-white px-2 text-sm sm:flex-none" />
            <span>to</span>
            <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="min-h-9 min-w-0 flex-1 rounded-lg border border-[#F2DED5] bg-white px-2 text-sm sm:flex-none" />
          </span>
          <button onClick={exportCSV} className={`${cls.btnGhost} flex min-h-9 items-center gap-1`} title="Download orders CSV"><Download className="h-4 w-4" /> CSV</button>
          <button onClick={refresh} className={`${cls.btnGhost} flex min-h-9 items-center`} title="Refresh now" aria-label="Refresh"><RefreshCw className="h-4 w-4" /></button>
          {loading && <span className="text-[#6B6259]">Loading…</span>}
        </div>
      )}
      {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}

      {tab === 'dashboard' && <Dashboard s={stats} from={from} to={to} openAll={openAll} goOrders={() => setTab('orders')} />}
      {tab === 'orders' && <OrdersTable orders={orders} openAll={openAll} onChanged={refresh} />}
      {tab === 'customers' && <CustomersTab />}
      {tab === 'offers' && <OffersTab />}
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

function Dashboard({ s, from, to, openAll, goOrders }) {
  const oldOpen = openAll.filter((o) => istDate(new Date(o.created_at)) < istDate()).length;
  const [copied, setCopied] = useState(false);
  const active = s.hours.map((v, h) => (v ? h : null)).filter((h) => h != null);
  const lo = Math.min(8, ...active); const hi = Math.max(23, ...active);
  const max = Math.max(...s.hours, 1);
  const summary = () => [
    `Pop & Pour — ${from === to ? from : `${from} to ${to}`}`,
    `Sales: ${inr(s.revenue)} (${s.count} orders, avg ${inr(s.avg)})`,
    `Collected: ${inr(s.collected)} · Refunds: ${inr(s.refunds)} (${s.refundCount})`,
    `Net cash/UPI to tally: ${inr(s.revenue)}`,
    s.takenBy.length ? `Cash/UPI by staff: ${s.takenBy.map(([w, a]) => `${w} ${inr(a)}`).join(', ')}` : '',
    s.refundBy.length ? `Refunds by: ${s.refundBy.map(([w, a]) => `${w} ${inr(a)}`).join(', ')}` : '',
    `Discounts: promo ${inr(s.promo)} · free soda ${inr(s.reward)} (${s.rewards})${s.otherDisc > 0.5 ? ` · other ${inr(s.otherDisc)}` : ''}`,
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
        <button onClick={goOrders} className="text-left"><Kpi label={oldOpen ? `Open now · ${oldOpen} from earlier days` : 'Open now'} value={openAll.length} warn={oldOpen > 0} /></button>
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
                <p key={o.id} className="flex justify-between text-xs"><span>#{o.order_no} · {o.customer_name || 'Guest'} · {(o.items || []).map((it) => it.name).join(', ')}</span><b>{o.rating}★</b></p>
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

const itemsText = (o) => (o.items || []).map((it) => `${it.qty}× ${drinkName(it)}`).join(', ');
const statusLabel = (o) => (o.paid_at && o.status === 'cancelled' ? 'refunded' : o.status);
const FILTERS = [['all', 'All'], ['open', 'Open (any day)'], ['completed', 'Completed'], ['cancelled', 'Cancelled / refunded']];

const NEXT = { new: ['preparing', 'Paid · start'], preparing: ['ready', 'Ready'], ready: ['completed', 'Handed over'] };
const REASONS = ['Customer left', 'Wrong order', 'Out of stock', 'Duplicate', 'Other'];

// Owner can move or close an order left open (e.g. from yesterday) — same rules as the barista screen
function OrderActions({ o, onChanged }) {
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const go = async (status, note) => {
    if (status === 'cancelled' && !window.confirm(`Cancel order #${o.order_no}?${o.paid_at ? ' It was paid — give the money back.' : ''}`)) return;
    const { error } = await supabase.rpc('set_order_status', { p_id: o.id, p_status: status, p_note: note || null });
    if (error) setMsg(error.message); else { if (status === 'ready') notifyReady(o.id); onChanged(); }
  };
  if (!NEXT[o.status]) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <button onClick={() => go(NEXT[o.status][0])} className={`${cls.btn} min-h-9 px-3 py-1.5 text-xs`}>{NEXT[o.status][1]}</button>
      <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Cancel reason" className="min-h-9 rounded-lg border border-[#F2DED5] bg-white px-2 text-xs">
        <option value="">Cancel reason…</option>{REASONS.map((r) => <option key={r}>{r}</option>)}
      </select>
      <button disabled={!reason} onClick={() => go('cancelled', reason)} className={`${cls.btnGhost} min-h-9`}>Cancel</button>
      {msg && <span className="w-full text-[11px] font-bold text-[#C0392B]">{msg}</span>}
    </div>
  );
}

function OrdersTable({ orders, openAll, onChanged }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState('all');
  const n = q.trim().toLowerCase();
  const list = (f === 'open' ? openAll : orders).filter((o) => (f === 'all' || (f === 'open' ? ['new', 'preparing', 'ready'].includes(o.status) : o.status === f))
    && (!n || `${o.order_no} ${o.customer_name || ''} ${o.customer_phone || ''} ${itemsText(o)}`.toLowerCase().includes(n)));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6259]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order no, name, phone, drink" className={`${cls.input} pl-9`} />
        </div>
        <div className="-mx-3 flex gap-1 overflow-x-auto px-3 sm:mx-0 sm:px-0">
          {FILTERS.map(([id, label]) => (
            <button key={id} onClick={() => setF(id)} className={`min-h-9 shrink-0 whitespace-nowrap rounded-lg px-3 text-xs font-bold ${f === id ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#FFFDF8] border border-[#F2DED5]'}`}>{label}</button>
          ))}
        </div>
        <span className="text-xs font-bold text-[#6B6259]">{list.length} order{list.length === 1 ? '' : 's'}</span>
      </div>
      {list.length === 0 && <p className={`${cls.card} p-6 text-center text-xs text-[#6B6259]`}>No orders match.</p>}
      {/* phone: one card per order */}
      <div className="space-y-2 md:hidden">
        {list.map((o) => (
          <div key={o.id} className={`${cls.card} p-3 text-sm`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-serif text-lg font-black">#{o.order_no}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_CLS[o.status]}`}>{statusLabel(o)}</span>
              <span className="ml-auto font-black">{inr(o.total)}</span>
            </div>
            <p className="text-xs text-[#6B6259]">{fmtDate(o.created_at)} {fmtTime(o.created_at)} · {o.customer_name || 'Guest'}{o.customer_phone ? ` · ${o.customer_phone}` : ''}</p>
            <p className="mt-1 text-xs">{itemsText(o)}</p>
            {(o.paid_by || o.cancel_reason || Number(o.discount) > 0 || o.rating) && (
              <p className="mt-1 text-[11px] text-[#6B6259]">
                {[o.paid_by && `paid to ${o.paid_by}${o.payment_ref ? ` · ${o.payment_ref}` : ''}`, Number(o.discount) > 0 && `discount ${inr(o.discount)}`,
                  o.cancel_reason && `${o.cancel_reason}${o.cancelled_by ? ` · by ${o.cancelled_by}` : ''}`, o.rating && `${o.rating}★`].filter(Boolean).join(' · ')}
              </p>
            )}
            <OrderActions o={o} onChanged={onChanged} />
          </div>
        ))}
      </div>
      {list.length > 0 && (
        <div className={`${cls.card} hidden overflow-x-auto md:block`}>
          <table className="w-full text-sm">
            <thead className="bg-[#F4EBE1] text-left text-xs uppercase tracking-wider text-[#6B6259]">
              <tr><th className="p-3">#</th><th className="p-3">Time</th><th className="p-3">Customer</th><th className="p-3">Items</th><th className="p-3 text-right">Total</th><th className="p-3">Status</th><th className="p-3">Rating</th></tr>
            </thead>
            <tbody className="divide-y divide-[#F2DED5]">
              {list.map((o) => (
                <tr key={o.id}>
                  <td className="p-3 font-bold">{o.order_no}</td>
                  <td className="whitespace-nowrap p-3">{fmtDate(o.created_at)} {fmtTime(o.created_at)}</td>
                  <td className="p-3">{o.customer_name || 'Guest'}{o.customer_phone ? <span className="block text-xs text-[#6B6259]">{o.customer_phone}</span> : null}</td>
                  <td className="p-3 text-xs">{itemsText(o)}</td>
                  <td className="p-3 text-right font-bold">{inr(o.total)}{Number(o.discount) > 0 && <span className="block text-xs font-normal text-[#6B6259]">−{inr(o.discount)}</span>}</td>
                  <td className="p-3">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_CLS[o.status]}`}>{statusLabel(o)}</span>
                    {o.paid_by && <span className="block text-[11px] text-[#6B6259]">paid to {o.paid_by}{o.payment_ref ? ` · ${o.payment_ref}` : ''}</span>}
                    {o.cancel_reason && <span className="block text-[11px] text-[#6B6259]">{o.cancel_reason}{o.cancelled_by ? ` · by ${o.cancelled_by}` : ''}</span>}
                    <OrderActions o={o} onChanged={onChanged} />
                  </td>
                  <td className="p-3">{o.rating ? `${o.rating}★` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CustomersTab() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const load = () => fetchAll(() => supabase.from('customers').select('id,name,phone,stamps,created_at').order('created_at', { ascending: false }).order('id'))
    .then(setRows, (e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const remove = async (c) => {
    if (!window.confirm(`Delete ${c.name} (${c.phone}) permanently?\nTheir stamps are lost; their past orders stay as "Deleted customer".`)) return;
    const { error: err } = await supabase.rpc('delete_customer', { p_id: c.id });
    if (err) setError(err.message); else load();
  };
  const list = rows.filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(q.toLowerCase()));
  const owed = rows.reduce((n, c) => n + Math.floor(c.stamps / 8), 0);
  const csv = () => downloadCSV(`pop-and-pour-customers-${istDate()}.csv`,
    [['Name', 'Mobile', 'Stamps', 'Joined'], ...rows.map((c) => [c.name, c.phone, c.stamps, fmtDate(c.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' })])]);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Kpi label="Members" value={rows.length} />
        <Kpi label="Free sodas owed" value={owed} />
        <Kpi label="Joined this month" value={rows.filter((c) => istDate(new Date(c.created_at)).slice(0, 7) === istDate().slice(0, 7)).length} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6259]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone" className={`${cls.input} pl-9`} />
        </div>
        <button onClick={csv} className={`${cls.btnGhost} flex min-h-10 items-center gap-1`}><Download className="h-4 w-4" /> Download all ({rows.length})</button>
      </div>
      {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}
      <div className={`${cls.card} divide-y divide-[#F2DED5]`}>
        {list.length === 0 && <p className="p-6 text-center text-xs text-[#6B6259]">No customers found.</p>}
        {list.map((c) => (
          <div key={c.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{c.name}</p>
              <p className="text-xs text-[#6B6259]"><a href={`tel:${c.phone}`} className="inline-block py-2 underline-offset-2 hover:underline">{c.phone}</a> · joined {fmtDate(c.created_at, { day: '2-digit', month: 'short', year: 'numeric' })}</p>
            </div>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${c.stamps >= 8 ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#F4EBE1]'}`}>{c.stamps} stamp{c.stamps === 1 ? '' : 's'}{c.stamps >= 8 ? ' 🎁' : ''}</span>
            <button onClick={() => remove(c)} title="Delete customer (on request)" aria-label={`Delete ${c.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FADCDF]"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

// Owner sends a notification to every phone that ticked "send me offers"
function OffersTab() {
  const [stats, setStats] = useState(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.rpc('push_stats').then(({ data, error }) => (error ? setMsg(error.message) : setStats(data))); }, []);
  const send = async (e) => {
    e.preventDefault();
    if (!window.confirm(`Send this to ${stats?.offers ?? 0} phone(s) now?\n\n${title}\n${body}`)) return;
    setBusy(true); setMsg('');
    const { data, error } = await supabase.functions.invoke('push', { body: { action: 'offer', title, body } });
    setBusy(false);
    if (error || data?.error) return setMsg(data?.error || error.message);
    setMsg(`Sent to ${data.sent} phone(s)${data.removed ? ` · ${data.removed} old phone(s) removed` : ''}.`); setTitle(''); setBody('');
  };
  const ideas = [['New: Mango Boba 🥭', 'Fresh mango boba is here — try it today at Pop & Pour!'], ['Happy weekend 🎉', 'Show this message at the counter for ₹20 off any Large drink today.'], ['Rainy day treat ☔', 'Warm up with a Thai Milk Tea — see you at the counter!']];
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <form onSubmit={send} className={`${cls.card} space-y-3 p-4 lg:col-span-2`}>
        <h3 className="text-sm font-black">Send an offer to customers' phones</h3>
        <p className="text-xs text-[#6B6259]">Goes to everyone who ticked “Send me offers” after ordering. It pops up on their phone like an app message. Keep it short and send at most 2–3 a week, or people switch it off.</p>
        <div><label className={cls.label}>Title ({60 - title.length} left)</label><input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="New: Mango Boba 🥭" className={cls.input} /></div>
        <div><label className={cls.label}>Message ({180 - body.length} left)</label><textarea value={body} maxLength={180} rows={3} onChange={(e) => setBody(e.target.value)} placeholder="Fresh mango boba is here — try it today!" className={cls.input} /></div>
        {(title || body) && (
          <div className="rounded-2xl bg-[#1F3B2C] p-3 text-[#FBF5EA]">
            <p className="text-[10px] font-bold uppercase tracking-widest opacity-70">Preview</p>
            <p className="text-sm font-black">{title || 'Title'}</p><p className="text-xs opacity-90">{body || 'Message'}</p>
          </div>
        )}
        <button type="submit" disabled={busy || !title.trim() || !body.trim() || !stats?.offers} className={`${cls.btn} min-h-11 w-full`}>
          {busy ? 'Sending…' : `Send to ${stats?.offers ?? 0} phone${stats?.offers === 1 ? '' : 's'}`}
        </button>
        {msg && <p className="text-xs font-bold">{msg}</p>}
      </form>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          <Kpi label="Phones getting offers" value={stats?.offers ?? '—'} />
          <Kpi label="…of them members" value={stats?.members ?? '—'} />
        </div>
        <div className={`${cls.card} space-y-2 p-4`}>
          <p className={cls.label}>Ideas — tap to use</p>
          {ideas.map(([t, b]) => (
            <button key={t} type="button" onClick={() => { setTitle(t); setBody(b); }} className="block min-h-10 w-full rounded-xl bg-[#F4EBE1] px-3 py-2 text-left text-xs"><b>{t}</b><br />{b}</button>
          ))}
        </div>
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
              <button onClick={() => toggle(p)} className={`min-h-10 rounded-full px-4 text-xs font-bold ${p.active ? 'bg-[#E6F2EC]' : 'bg-[#EEE] text-[#6B6259]'}`}>{p.active ? 'Active' : 'Paused'}</button>
              <button onClick={() => remove(p)} aria-label={`Delete ${p.code}`} className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FADCDF]"><Trash2 className="h-4 w-4" /></button>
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
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // transparent PNGs would turn black
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.8));
}

const PRICE = 'min-h-10 w-20 rounded-xl border border-[#F2DED5] bg-white px-2 text-sm font-bold outline-none focus:border-[#E8744F]';

function MenuTab() {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState('');
  const load = () => supabase.from('menu_items').select('*').order('sort').then(({ data, error }) => { if (error) setMsg(error.message); else setRows(data); });
  useEffect(() => { load(); }, []);
  const edit = (id, k, v) => setRows((r) => r.map((m) => (m.id === id ? { ...m, [k]: v, _dirty: { ...m._dirty, [k]: true } } : m)));
  const star = async (m) => {
    const { error } = await supabase.rpc('set_bestseller', { p_id: m.id, p_on: !m.bestseller });
    setMsg(error ? error.message : `${m.name} ${m.bestseller ? 'no longer' : 'now'} shows 🔥 Bestseller`);
    if (!error) setRows((r) => r.map((x) => (x.id === m.id ? { ...x, bestseller: !m.bestseller } : x)));
  };
  const soldOut = async (m) => { // instant, like the barista's buttons
    const { error } = await supabase.rpc('set_sold_out', { p_id: m.id, p_sold_out: !m.sold_out });
    setMsg(error ? error.message : `${m.name} ${m.sold_out ? 'back on the menu' : 'marked sold out'}`);
    if (!error) setRows((r) => r.map((x) => (x.id === m.id ? { ...x, sold_out: !m.sold_out } : x)));
  };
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
    setMsg(error ? error.message : `${m.name} saved`);
    if (!error) setRows((r) => r.map((x) => (x.id === m.id ? { ...x, ...patch, _dirty: undefined } : x))); // other rows keep their unsaved edits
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
      setMsg(`${m.name} photo updated`); setRows((r) => r.map((x) => (x.id === m.id ? { ...x, photo_url: url } : x)));
    } catch (e) { setMsg(e.message); }
  };
  const groups = [...CATEGORIES, { id: 'addon', name: 'Add-ons' }];
  return (
    <div className="space-y-4">
      <p className="text-xs text-[#6B6259]">Change a name, price or sold-out, then press Save on that drink. 🔥 Bestseller and Sold out change at once. Tap a photo to use your own. Customers see changes within a minute.</p>
      {msg && <p className="sticky top-[calc(var(--hdr,0px)+0.5rem)] z-10 rounded-xl bg-[#1F3B2C] px-3 py-2 text-xs font-bold text-[#FBF5EA]">{msg}</p>}
      {groups.map((g) => (
        <div key={g.id} className={`${cls.card} overflow-hidden`}>
          <div className="bg-[#F4EBE1] px-3 py-2 text-xs font-black uppercase tracking-widest">{g.name}</div>
          <div className="divide-y divide-[#F2DED5]">
            {itemsOf(rows, g.id).map((m) => (
              <div key={m.id} className={`grid grid-cols-[64px_1fr] gap-x-3 gap-y-2 p-3 md:grid-cols-[64px_minmax(140px,1fr)_minmax(160px,1.4fr)_auto_auto_auto_auto_auto] md:items-center ${m._dirty ? 'bg-[#FCEBD2]/50' : ''}`}>
                {g.id !== 'addon' ? (
                  <label className="row-span-2 block h-16 w-16 cursor-pointer overflow-hidden rounded-xl bg-[#F4EBE1] md:row-span-1" title="Upload your own photo">
                    <img src={photoOf(m)} alt="" className="h-full w-full object-cover" />
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => upload(m, e.target.files[0])} />
                  </label>
                ) : <span className="row-span-2 flex h-16 w-16 items-center justify-center rounded-xl bg-[#F4EBE1] text-2xl md:row-span-1">⚫</span>}
                <input value={m.name} aria-label="Name" onChange={(e) => edit(m.id, 'name', e.target.value)} className={`${cls.input} font-bold`} />
                <input value={m.descr || ''} aria-label="Description" onChange={(e) => edit(m.id, 'descr', e.target.value)} className={cls.input} placeholder="Description" />
                <div className="col-span-2 flex flex-wrap items-center gap-2 md:contents">
                  <label className="flex items-center gap-1.5 whitespace-nowrap text-xs font-bold">{g.id === 'addon' ? '₹' : 'Regular ₹'}<input type="number" min="1" inputMode="numeric" value={m.price_r} onChange={(e) => edit(m.id, 'price_r', e.target.value)} className={PRICE} /></label>
                  {g.id !== 'addon' ? <label className="flex items-center gap-1.5 whitespace-nowrap text-xs font-bold">Large ₹<input type="number" min="1" inputMode="numeric" value={m.price_l ?? ''} onChange={(e) => edit(m.id, 'price_l', e.target.value)} className={PRICE} placeholder="—" /></label> : <span />}
                  {g.id !== 'addon' ? <button type="button" onClick={() => star(m)} title="Show the 🔥 Bestseller tag on the menu"
                    className={`min-h-10 rounded-xl px-3 text-xs font-bold ${m.bestseller ? 'bg-[#C9532D] text-white' : 'bg-[#F4EBE1]'}`}>{m.bestseller ? '🔥 Bestseller' : '☆ Bestseller'}</button> : <span />}
                  <button type="button" onClick={() => soldOut(m)}
                    className={`min-h-10 rounded-xl px-3 text-xs font-bold ${m.sold_out ? 'bg-[#C0392B] text-white' : 'bg-[#E6F2EC]'}`}>{m.sold_out ? 'Sold out' : 'Available'}</button>
                  <button disabled={!m._dirty} onClick={() => save(m)} className={`${cls.btn} ml-auto min-h-10 md:ml-0`}>Save</button>
                </div>
              </div>
            ))}
          </div>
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
  const [more, setMore] = useState(true);
  const loadMore = (from = 0) => supabase.from('audit_log').select('*').order('at', { ascending: false }).range(from, from + 299)
    .then(({ data, error: err }) => { if (err) setError(err.message); else { setRows((r) => (from ? [...(r || []), ...data] : data)); setMore(data.length === 300); } });
  useEffect(() => { loadMore(0); }, []);
  const describe = (r) => {
    if (r.op === 'insert') return 'added';
    if (r.op === 'delete') return 'deleted';
    return Object.entries(r.changes || {}).filter(([k]) => !HIDE.has(k)).map(([k, [a, b]]) => `${k.replace(/_/g, ' ')}: ${val(a)} → ${val(b)}`).join(' · ');
  };
  return (
    <div className={`${cls.card} overflow-x-auto`}>
      <p className="p-3 text-xs text-[#6B6259]">Latest changes — who changed order status, prices, sold-out, promos and staff PINs. Refunds are highlighted.</p>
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
      {more && rows && <button onClick={() => loadMore(rows.length)} className={`${cls.btnGhost} m-3`}>Load more</button>}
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
      <p className="text-xs text-[#6B6259]">Each barista gets their own 6-digit PIN, so the Activity log shows who took payment or cancelled. Barista login lasts 14 hours. 5 wrong PINs lock that device for 15 minutes; 20 lock the whole counter. You can unlock at once below. Saving a new PIN for the same name replaces the old one.</p>
      <ul className="divide-y divide-[#F2DED5] text-sm">
        {rows.length === 0 && <li className="py-2 text-xs font-bold text-[#C0392B]">No staff PIN yet — baristas cannot log in until you add one.</li>}
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between py-2"><span className="font-bold">{r.name}</span>
            <button type="button" onClick={() => remove(r)} aria-label={`Remove ${r.name}`} className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FADCDF]" title="Remove"><Trash2 className="h-4 w-4" /></button></li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="Staff name" className={`${cls.input} max-w-40`} />
        <input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className={`${cls.input} max-w-32`} placeholder="6-digit PIN" />
        <button type="submit" disabled={pin.length !== 6 || !name.trim()} className={`${cls.btn} flex items-center gap-1`}><UserPlus className="h-4 w-4" /> Save</button>
      </div>
      <button type="button" onClick={async () => { const { error } = await supabase.rpc('unlock_counter'); setMsg(error ? error.message : 'Counter unlocked — baristas can log in again.'); }}
        className={`${cls.btnGhost} flex min-h-10 items-center gap-1`}><Unlock className="h-4 w-4" /> Unlock counter (after too many wrong PINs)</button>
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
