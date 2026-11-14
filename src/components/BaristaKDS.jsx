import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, RefreshCw, Clock, Award, Ticket, MessageCircle, Ban, ShieldAlert } from 'lucide-react';
import { supabase } from '../supabase';
import { inr, cls, fmtTime, minsAgo, chime } from '../ui';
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

  const load = async () => {
    const [{ data, error: err }, { data: role, error: roleErr }] = await Promise.all([
      supabase.from('orders').select('*').in('status', ['new', 'preparing', 'ready']).order('created_at'),
      supabase.rpc('staff_role'),
    ]);
    if (!roleErr && !role) return onExpired?.(); // daily barista login ended — ask for the PIN again
    if (err) return setError(err.message);
    setError('');
    if (seen.current && soundRef.current && data.some((o) => o.status === 'new' && !seen.current.has(o.id))) chime();
    seen.current = new Set(data.map((o) => o.id));
    setOrders(data);
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setStatus = async (id, status, note) => {
    const { error: err } = await supabase.rpc('set_order_status', { p_id: id, p_status: status, p_note: note || null });
    if (err) setError(err.message); else load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={cls.h2}>Orders · {orders.length} open</h2>
        <div className="flex gap-2">
          <button onClick={() => setSound((s) => !s)} className={cls.btnGhost} title="Sound">{sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button>
          <button onClick={load} className={cls.btnGhost} title="Refresh"><RefreshCw className="h-4 w-4" /></button>
        </div>
      </div>
      {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}

      <div className="grid gap-4 md:grid-cols-3">
        {COLUMNS.map((col) => {
          const list = orders.filter((o) => o.status === col.status);
          return (
            <div key={col.status} className="space-y-3">
              <div className={`${col.color} rounded-xl px-3 py-2 text-xs font-black uppercase tracking-widest`}>{col.title} · {list.length}</div>
              {list.length === 0 && <p className="py-6 text-center text-xs text-[#6B6259]">—</p>}
              {list.map((o) => <OrderCard key={o.id} o={o} setStatus={setStatus} />)}
            </div>
          );
        })}
      </div>

      <SoldOutPanel />
    </div>
  );
}

function OrderCard({ o, setStatus }) {
  const age = minsAgo(o.created_at);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [ref, setRef] = useState('');
  const needsCheck = o.reward_redeemed || o.birthday_treat || o.promo_code;
  const wa = o.customer_phone
    ? `https://wa.me/91${o.customer_phone}?text=${encodeURIComponent(`Hi ${o.customer_name || ''}! Your Pop & Pour order #${o.order_no} is ready 🥤 Please collect it at the counter.`)}`
    : null;
  return (
    <div className={`${cls.card} anim-up p-3`}>
      <div className="flex items-start justify-between">
        <div>
          <p className="font-serif text-2xl font-bold leading-none">#{o.order_no}</p>
          <p className="mt-1 text-xs text-[#6B6259]">{o.customer_name || 'Guest'} · {fmtTime(o.created_at)}</p>
        </div>
        <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${age >= 10 ? 'bg-[#FADCDF] text-[#C0392B]' : 'bg-[#F4EBE1]'}`}>
          <Clock className="h-3 w-3" />{age}m
        </span>
      </div>
      <ul className="my-3 space-y-1.5 text-sm">
        {o.items.map((it, i) => (
          <li key={i}>
            <b>{it.qty}×</b> {it.name}{it.size === 'L' ? ' (L)' : ''}
            <span className="text-xs text-[#6B6259]"> · {[catName(it.cat), optsText(it)].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-bold">
        <span className={o.paid_at ? 'rounded-full bg-[#E6F2EC] px-2 py-0.5' : 'text-[#C0392B]'}>{o.paid_at ? 'Paid' : 'Collect'} {inr(o.total)}</span>
        {o.promo_code && <span className="flex items-center gap-1 rounded-full bg-[#E6F2EC] px-2 py-0.5"><Ticket className="h-3 w-3" />{o.promo_code}</span>}
        {o.reward_redeemed && <span className="flex items-center gap-1 rounded-full bg-[#FADCDF] px-2 py-0.5"><Award className="h-3 w-3" />Free soda</span>}
        {o.birthday_treat && <span className="rounded-full bg-[#FADCDF] px-2 py-0.5">🎂 Birthday</span>}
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
            <button disabled={!reason} onClick={() => setStatus(o.id, 'cancelled', reason)} className={`${cls.btnCoral} flex-1`}>Confirm cancel</button>
            <button onClick={() => { setCancelling(false); setReason(''); }} className={cls.btnGhost}>Keep order</button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {o.status === 'new' && <input value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} placeholder="UPI ref / last 4 digits (optional)" className={`${cls.input} py-1.5 text-xs`} />}
          <div className="flex gap-2">
            {o.status === 'new' && <button onClick={() => setStatus(o.id, 'preparing', ref)} className={`${cls.btnCoral} flex-1`}>Paid · Start</button>}
            {o.status === 'preparing' && <button onClick={() => setStatus(o.id, 'ready')} className={`${cls.btn} flex-1`}>Ready</button>}
            {o.status === 'ready' && <button onClick={() => setStatus(o.id, 'completed')} className={`${cls.btn} flex-1`}>Handed over</button>}
            {o.status === 'ready' && wa && <a href={wa} target="_blank" rel="noreferrer" title="WhatsApp customer" className="flex items-center rounded-xl bg-[#25D366] px-3 text-white"><MessageCircle className="h-4 w-4" /></a>}
            <button onClick={() => setCancelling(true)} className={cls.btnGhost} title="Cancel order"><Ban className="h-4 w-4" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

function SoldOutPanel() {
  const [menu, setMenu] = useState([]);
  const [error, setError] = useState('');
  const load = () => supabase.from('menu_items').select('id,cat,name,sold_out').neq('cat', 'addon').order('sort').then(({ data }) => data && setMenu(data));
  useEffect(() => { load(); }, []);
  const toggle = async (m) => {
    const { error: err } = await supabase.rpc('set_sold_out', { p_id: m.id, p_sold_out: !m.sold_out });
    setError(err ? err.message : '');
    load();
  };
  const out = menu.filter((m) => m.sold_out).length;
  return (
    <details className={`${cls.card} p-4`}>
      <summary className="cursor-pointer text-sm font-black">Sold out today · {out ? `${out} item${out === 1 ? '' : 's'} off` : 'all available'}</summary>
      <p className="mt-1 text-xs text-[#6B6259]">Tap a drink to mark it sold out / back on. Hidden from ordering within a minute.</p>
      {error && <p className="mt-1 text-xs font-bold text-[#C0392B]">{error}</p>}
      {CATEGORIES.map((c) => (
        <div key={c.id} className="mt-3">
          <p className={cls.label}>{c.name}</p>
          <div className="flex flex-wrap gap-1.5">
            {itemsOf(menu, c.id).map((m) => (
              <button key={m.id} onClick={() => toggle(m)}
                className={`${cls.chip} ${m.sold_out ? 'bg-[#1F3B2C] text-[#FBF5EA] line-through' : 'bg-[#E6F2EC]'}`}>{m.name}</button>
            ))}
          </div>
        </div>
      ))}
    </details>
  );
}
