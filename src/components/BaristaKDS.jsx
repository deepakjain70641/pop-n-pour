import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, RefreshCw, Clock, Award, Ticket, MessageCircle, Ban, ShieldAlert, UserRound, WifiOff } from 'lucide-react';
import { supabase } from '../supabase';
import { notifyReady } from '../push';
import { inr, cls, fmtTime, minsAgo, chime, unlockAudio, audioReady } from '../ui';
import { CATEGORIES, catName, itemsOf, optsText } from '../menu';

const COLUMNS = [
  { status: 'new', title: 'New · collect payment', color: 'bg-[#FADCDF]' },
  { status: 'preparing', title: 'Preparing', color: 'bg-[#FCEBD2]' },
  { status: 'ready', title: 'Ready', color: 'bg-[#E6F2EC]' },
];
const CANCEL_REASONS = ['Customer left', 'Wrong order', 'Out of stock', 'Duplicate', 'Reward not verified', 'Other'];

export default function BaristaKDS({ onExpired }) {
  const [orders, setOrders] = useState([]);
  const [sound, setSound] = useState(true);
  const [error, setError] = useState('');
  const soundRef = useRef(true);
  const seen = useRef(null);
  useEffect(() => { soundRef.current = sound; }, [sound]);
  const [audioOn, setAudioOn] = useState(audioReady());
  useEffect(() => { // keep the tablet screen awake while the counter is open
    let lock;
    const ask = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {}); };
    ask();
    document.addEventListener('visibilitychange', ask);
    const t = setInterval(() => setAudioOn(audioReady()), 2000);
    return () => { document.removeEventListener('visibilitychange', ask); clearInterval(t); lock?.release?.(); };
  }, []);

  const seq = useRef(0);
  const [lastOk, setLastOk] = useState(null);
  const authBad = (m) => /jwt|not authorised|not authorized|permission denied/i.test(m || '');
  const load = async () => {
    const my = ++seq.current;                       // an older, slower reply never overwrites a newer one
    try {
      const [{ data, error: err }, { data: role, error: roleErr }] = await Promise.all([
        supabase.from('orders').select('*').in('status', ['new', 'preparing', 'ready']).order('created_at'),
        supabase.rpc('staff_role'),
      ]);
      if (my !== seq.current) return;
      if (roleErr && authBad(roleErr.message)) return onExpired?.();
      if (!roleErr && !role) return onExpired?.(); // barista login ended — ask for the PIN again
      if (err || roleErr) { if (authBad((err || roleErr).message)) return onExpired?.(); return setError((err || roleErr).message); }
      setError(''); setLastOk(new Date());
      if (seen.current && soundRef.current && data.some((o) => o.status === 'new' && !seen.current.has(o.id))) chime();
      seen.current = new Set(data.map((o) => o.id));
      setOrders(data);
    } catch {
      if (my === seq.current) setError('offline');
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [busy, setBusy] = useState(false);
  const setStatus = async (id, status, note) => {
    if (busy) return;                                // a double tap never fires twice
    setBusy(true);
    try {
      const { error: err } = await supabase.rpc('set_order_status', { p_id: id, p_status: status, p_note: note || null });
      if (err) { if (authBad(err.message)) return onExpired?.(); setError(err.message); } else { load(); if (status === 'ready') notifyReady(id); } // buzz the customer's phone
    } catch { setError('offline'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      {sound && !audioOn && (
        <button onClick={() => { unlockAudio(); setTimeout(() => setAudioOn(audioReady()), 300); }} className="w-full rounded-xl bg-[#C0392B] px-3 py-2.5 text-sm font-black text-white">
          🔇 Tap here to turn on the new-order sound
        </button>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={cls.h2}>Orders · {orders.length} open</h2>
        <div className="flex gap-2">
          <button onClick={() => setSound((s) => !s)} className={cls.btnGhost} title="Sound">{sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button>
          <button onClick={load} className={cls.btnGhost} title="Refresh"><RefreshCw className="h-4 w-4" /></button>
          <button onClick={() => onExpired?.()} className={`${cls.btnGhost} flex items-center gap-1 text-xs`} title="Next barista: enter your PIN"><UserRound className="h-4 w-4" /> Switch user</button>
        </div>
      </div>
      {error === 'offline' || (error && /fetch|network/i.test(error))
        ? <p className="flex items-center gap-2 rounded-xl bg-[#C0392B] px-3 py-2 text-sm font-black text-white"><WifiOff className="h-4 w-4" /> No connection — new orders may be missing. Last update {lastOk ? fmtTime(lastOk) : '—'}</p>
        : error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}

      <div className="grid gap-4 min-[600px]:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = orders.filter((o) => o.status === col.status)
            .sort((a, b) => col.status === 'preparing' ? new Date(a.paid_at || a.created_at) - new Date(b.paid_at || b.created_at) : 0);
          return (
            <div key={col.status} className="space-y-3">
              <div className={`${col.color} rounded-xl px-3 py-2 text-xs font-black uppercase tracking-widest`}>{col.title} · {list.length}</div>
              {list.length === 0 && <p className="py-6 text-center text-xs text-[#6B6259]">—</p>}
              {list.map((o) => <OrderCard key={o.id} o={o} setStatus={setStatus} busy={busy} />)}
            </div>
          );
        })}
      </div>

      <SoldOutPanel onExpired={onExpired} />
      <BestsellerPanel onExpired={onExpired} />
    </div>
  );
}

function OrderCard({ o, setStatus, busy }) {
  // age counts from when the work started: payment while preparing, 'ready' while waiting for pickup
  const age = minsAgo(o.status === 'ready' ? (o.ready_at || o.created_at) : o.status === 'preparing' ? (o.paid_at || o.created_at) : o.created_at);
  const late = o.status === 'ready' ? age >= 5 : age >= 10;
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [ref, setRef] = useState('');
  const needsCheck = o.reward_redeemed || o.promo_code;
  const wa = o.customer_phone && o.status === 'ready' && minsAgo(o.ready_at || o.created_at) >= 3   // only if the drink has waited a while
    ? `https://wa.me/91${o.customer_phone}?text=${encodeURIComponent(`Hi ${o.customer_name || ''}! Your Pop & Pour order #${o.order_no} is ready 🥤 Please collect it at the counter.`)}`
    : null;
  return (
    <div className={`${cls.card} anim-up p-3`}>
      <div className="flex items-start justify-between">
        <div>
          <p className="font-serif text-2xl font-bold leading-none">#{o.order_no}</p>
          <p className="mt-1 text-xs text-[#6B6259]">{o.customer_name || 'Guest'} · {fmtTime(o.created_at)}</p>
        </div>
        <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${late ? 'bg-[#FADCDF] text-[#C0392B]' : 'bg-[#F4EBE1]'}`}>
          <Clock className="h-3 w-3" />{age}m
        </span>
      </div>
      <ul className="my-3 space-y-1.5 text-sm">
        {o.items.map((it, i) => (
          <li key={i}>
            <b>{it.qty}×</b> <b>{it.name}</b>{it.size === 'L' && <span className="ml-1 rounded bg-[#1F3B2C] px-1.5 py-0.5 text-[10px] font-black text-[#FBF5EA]">LARGE</span>}
            <span className="text-xs text-[#6B6259]"> · {catName(it.cat)}</span>
            {optsText(it) && <span className="block text-sm font-bold text-[#C9532D]">{optsText(it)}</span>}
          </li>
        ))}
      </ul>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold">
        <span className={o.paid_at ? 'rounded-full bg-[#E6F2EC] px-2 py-0.5' : 'text-[#C0392B]'}>{o.paid_at ? 'Paid' : 'Collect'} {inr(o.total)}</span>
        {o.promo_code && <span className="flex items-center gap-1 rounded-full bg-[#E6F2EC] px-2 py-0.5"><Ticket className="h-3 w-3" />{o.promo_code}</span>}
        {o.reward_redeemed && <span className="flex items-center gap-1 rounded-full bg-[#FADCDF] px-2 py-0.5"><Award className="h-3 w-3" />Free soda</span>}
        {o.customer_id && !o.reward_redeemed && <span className="rounded-full bg-[#F4EBE1] px-2 py-0.5">Loyalty</span>}
      </div>
      {needsCheck && o.status === 'new' && (
        <p className="mb-3 flex items-start gap-1.5 rounded-xl bg-[#FCEBD2] p-2 text-xs font-bold">
          <ShieldAlert className="h-4 w-4 shrink-0 text-[#C0392B]" />
          Discount used — ask the customer to show their mobile number. It must be {o.customer_phone}. If not, cancel as “Reward not verified”.
        </p>
      )}
      {cancelling ? (
        <div className="space-y-2">
          <select autoFocus className={cls.input} value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="" disabled>Why cancel #{o.order_no}?</option>
            {CANCEL_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
          {o.paid_at && <p className="text-xs font-bold text-[#C0392B]">Already paid — give {inr(o.total)} back to the customer. This is recorded as a refund.</p>}
          <div className="flex gap-2">
            <button disabled={!reason || busy} onClick={() => setStatus(o.id, 'cancelled', reason)} className={`${cls.btnCoral} flex-1`}>Confirm cancel</button>
            <button onClick={() => { setCancelling(false); setReason(''); }} className={cls.btnGhost}>Keep order</button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {o.status === 'new' && <input value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} placeholder="UPI ref / last 4 digits (optional)" className={`${cls.input} py-1.5 text-xs`} />}
          <div className="flex gap-2">
            {o.status === 'new' && <button disabled={busy} onClick={() => setStatus(o.id, 'preparing', ref)} className={`${cls.btnCoral} flex-1`}>Paid · Start</button>}
            {o.status === 'preparing' && <button disabled={busy} onClick={() => setStatus(o.id, 'ready')} className={`${cls.btn} flex-1`}>Ready</button>}
            {o.status === 'ready' && <button disabled={busy} onClick={() => setStatus(o.id, 'completed')} className={`${cls.btn} flex-1`}>Handed over</button>}
            {o.status === 'ready' && wa && <a href={wa} target="_blank" rel="noreferrer" title="WhatsApp customer" className="flex items-center rounded-xl bg-[#25D366] px-3 text-white"><MessageCircle className="h-4 w-4" /></a>}
            <button onClick={() => setCancelling(true)} className={cls.btnGhost} title="Cancel order"><Ban className="h-4 w-4" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

// Barista / owner choose which drinks show "🔥 Bestseller" on the menu
function BestsellerPanel({ onExpired }) {
  const [menu, setMenu] = useState([]);
  const [error, setError] = useState('');
  const load = () => supabase.from('menu_items').select('id,cat,name,bestseller').neq('cat', 'addon').order('sort').then(({ data }) => data && setMenu(data));
  useEffect(() => { load(); }, []);
  const toggle = async (m) => {
    const { error: err } = await supabase.rpc('set_bestseller', { p_id: m.id, p_on: !m.bestseller });
    if (err && /not authori[sz]ed|jwt/i.test(err.message)) return onExpired?.();
    setError(err ? err.message : '');
    load();
  };
  const on = menu.filter((m) => m.bestseller).length;
  return (
    <details className={`${cls.card} p-4`}>
      <summary className="cursor-pointer text-sm font-black">🔥 Bestsellers · {on ? `${on} chosen` : 'automatic (top sellers)'}</summary>
      <p className="mt-1 text-xs text-[#6B6259]">Tap drinks to show the 🔥 Bestseller tag on the menu. If none is chosen, the top sellers are shown automatically.</p>
      {error && <p className="mt-1 text-xs font-bold text-[#C0392B]">{error}</p>}
      {CATEGORIES.map((c) => {
        const list = itemsOf(menu, c.id);
        if (!list.length) return null;
        return (
          <div key={c.id} className="mt-3">
            <p className={cls.label}>{c.name}</p>
            <div className="flex flex-wrap gap-1.5">
              {list.map((m) => (
                <button key={m.id} onClick={() => toggle(m)} className={`${cls.chip} min-h-9 ${m.bestseller ? 'bg-[#C9532D] text-white' : 'bg-[#F4EBE1]'}`}>{m.bestseller ? '🔥 ' : ''}{m.name}</button>
              ))}
            </div>
          </div>
        );
      })}
    </details>
  );
}

function SoldOutPanel({ onExpired }) {
  const [menu, setMenu] = useState([]);
  const [error, setError] = useState('');
  const load = () => supabase.from('menu_items').select('id,cat,name,sold_out').order('sort').then(({ data }) => data && setMenu(data));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  const toggle = async (m) => {
    // read the live value first, so two tablets never flip each other's change back
    const { data: cur } = await supabase.from('menu_items').select('sold_out').eq('id', m.id).single();
    const { error: err } = await supabase.rpc('set_sold_out', { p_id: m.id, p_sold_out: !(cur ? cur.sold_out : m.sold_out) });
    if (err && /not authori[sz]ed|jwt/i.test(err.message)) return onExpired?.();
    setError(err ? err.message : '');
    load();
  };
  const out = menu.filter((m) => m.sold_out).length;
  const groups = [...CATEGORIES.map((c) => ({ id: c.id, name: c.name })), { id: 'addon', name: 'Add-ons (boba…)' }];
  return (
    <details className={`${cls.card} p-4`}>
      <summary className="cursor-pointer text-sm font-black">Sold out today · {out ? `${out} item${out === 1 ? '' : 's'} off` : 'all available'}</summary>
      <p className="mt-1 text-xs text-[#6B6259]">Tap a drink or add-on to mark it sold out / back on. Hidden from ordering within a minute.</p>
      {error && <p className="mt-1 text-xs font-bold text-[#C0392B]">{error}</p>}
      {groups.map((c) => {
        const list = c.id === 'addon' ? menu.filter((m) => m.cat === 'addon') : itemsOf(menu, c.id);
        if (!list.length) return null;
        return (
          <div key={c.id} className="mt-3">
            <p className={cls.label}>{c.name}</p>
            <div className="flex flex-wrap gap-1.5">
              {list.map((m) => (
                <button key={m.id} onClick={() => toggle(m)}
                  className={`${cls.chip} ${m.sold_out ? 'bg-[#1F3B2C] text-[#FBF5EA] line-through' : 'bg-[#E6F2EC]'}`}>{m.name}</button>
              ))}
            </div>
          </div>
        );
      })}
    </details>
  );
}
