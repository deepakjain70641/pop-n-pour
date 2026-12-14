import { useEffect, useMemo, useRef, useState } from 'react';
import { ShoppingCart, Plus, Minus, Ticket, Award, X, Check, Sparkles, History, RotateCcw, FileDown, Star, Smartphone } from 'lucide-react';
import { supabase } from '../supabase';
import { CATEGORIES, REWARD, SUGAR, ICE, catOf, addonsOf, itemsOf, optsText } from '../menu';
import { inr, cls, fmtTime, fmtDate, istDate, normPhone, validPhone, store, chime } from '../ui';
import { downloadBill } from '../bill';

const addonPrice = (addons, ids) => ids.reduce((s, id) => s + Number(addons.find((a) => a.id === id)?.price_r || 0), 0);
const addonNames = (addons, ids) => ids.map((id) => addons.find((a) => a.id === id)?.name).filter(Boolean);
// Unsplash photos were saved at 600px; the card shows 64px, so ask for a small copy (~5 kB instead of ~50 kB)
const thumb = (u) => (u.includes('images.unsplash.com') ? u.replace(/\?.*$/, '?w=160&h=160&fit=crop&q=60&auto=format') : u);
const keyOf = (l) => `${l.id}|${l.size}|${[...l.addons].sort().join(',')}|${l.sugar}|${l.ice}`;
const listOf = (k) => { const v = store.get(k, []); return Array.isArray(v) ? v : []; };
const rememberOrder = (id) => store.set('pp_orders', [id, ...listOf('pp_orders')].slice(0, 30));

export default function CustomerKiosk() {
  const [menu, setMenu] = useState(() => store.get('menu', [])); // cached copy paints instantly
  const [best, setBest] = useState([]);
  const [catId, setCatId] = useState('all');
  const [cart, setCart] = useState(() => listOf('pp_cart')); // cart survives a reload
  const [cartOpen, setCartOpen] = useState(false);
  const [promo, setPromo] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [redeem, setRedeem] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [showLoyalty, setShowLoyalty] = useState(false);
  const [showOrders, setShowOrders] = useState(false);
  const [nudge, setNudge] = useState(false); // asked a guest once to join loyalty before ordering
  const [placed, setPlaced] = useState(() => store.get('pp_placed')); // order screen survives a reload
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(null); // same id on a retry → the server never makes a duplicate order

  useEffect(() => {
    const load = () => supabase.from('menu_items').select('*').order('sort').then(({ data }) => { if (data) { setMenu(data); store.set('menu', data); } });
    load();
    supabase.rpc('bestsellers').then(({ data }) => data && setBest(data));
    const t = setInterval(load, 60000); // picks up sold-out and price changes
    const saved = store.get('pp_phone');
    if (saved) supabase.rpc('customer_login', { p_phone: saved }).then(({ data, error: e }) => { if (data) setCustomer(data); else if (!e) store.del('pp_phone'); }); // bad network ≠ sign out
    return () => clearInterval(t);
  }, []);
  useEffect(() => { reqId.current = null; store.set('pp_cart', cart); }, [cart]);
  useEffect(() => { if (placed) store.set('pp_placed', placed); else store.del('pp_placed'); }, [placed]);

  const addons = addonsOf(menu);
  const byId = useMemo(() => Object.fromEntries(menu.map((m) => [m.id, m])), [menu]);
  const unitOf = (l) => Number((l.size === 'L' ? byId[l.id]?.price_l : byId[l.id]?.price_r) ?? l.unit); // always today's price
  const lineTotal = (l) => (unitOf(l) + addonPrice(addons, l.addons)) * l.qty;
  const subtotal = cart.reduce((s, l) => s + lineTotal(l), 0);
  const count = cart.reduce((s, l) => s + l.qty, 0);
  const promoOk = !!promo && subtotal >= Number(promo.min_order); // items removed below the minimum → promo just pauses
  const promoDiscount = promoOk ? Math.min(subtotal, promo.type === 'percent' ? Math.round((subtotal * Number(promo.value)) / 100) : Number(promo.value)) : 0;
  const sodas = cart.filter((l) => l.cat === 'sparkling').flatMap((l) => Array(l.qty).fill(unitOf(l))).sort((a, b) => a - b);
  const canRedeem = !!customer && customer.stamps >= REWARD.stamps;
  const rewardDiscount = redeem && canRedeem && sodas[0] ? Math.min(sodas[0], subtotal - promoDiscount) : 0;
  const total = Math.max(0, Math.round(subtotal - promoDiscount - rewardDiscount));

  const addToCart = (item, size, ids, sugar = '', ice = 'Normal ice') => {
    const key = keyOf({ id: item.id, size, addons: ids, sugar, ice });
    setCart((c) => {
      const i = c.findIndex((l) => l.key === key);
      if (i >= 0) return c.map((l, idx) => (idx === i ? { ...l, qty: Math.min(20, l.qty + 1) } : l));
      return [...c, { key, id: item.id, name: item.name, cat: item.cat, size, unit: Number(size === 'L' ? item.price_l : item.price_r), addons: ids, sugar, ice, qty: 1 }];
    });
  };
  // Upsell: change a cart line (size / add-on) and merge it with an identical line if one exists
  const upgrade = (key, patch) => setCart((c) => {
    const out = [];
    c.forEach((l) => {
      const n = l.key === key ? { ...l, ...patch } : { ...l };
      n.key = keyOf(n);
      const same = out.find((x) => x.key === n.key);
      if (same) same.qty = Math.min(20, same.qty + n.qty); else out.push(n);
    });
    return out;
  });
  const boba = addons.find((a) => !a.sold_out);
  const upsells = cart.flatMap((l) => {
    const m = byId[l.id];
    if (!m || m.sold_out) return [];
    const ideas = [];
    if (l.size === 'R' && m.price_l != null) ideas.push({ key: l.key, label: `Make ${l.name} Large`, add: (m.price_l - m.price_r) * l.qty, patch: { size: 'L' } });
    if (catOf(l.cat).addons && !l.addons.length && boba) ideas.push({ key: l.key, label: `Add ${boba.name} to ${l.name}`, add: Number(boba.price_r) * l.qty, patch: { addons: [boba.id] } });
    return ideas;
  }).slice(0, 2);
  const changeQty = (key, d) => setCart((c) => c.map((l) => (l.key === key ? { ...l, qty: Math.min(20, l.qty + d) } : l)).filter((l) => l.qty > 0));
  const orderAgain = () => {
    let skipped = 0;
    (customer?.last_items || []).forEach((it) => {
      const m = byId[it.id];
      if (!m || m.sold_out || (it.size === 'L' && m.price_l == null)) { skipped += 1; return; }
      const ids = (it.addons || []).map((n) => addons.find((a) => a.name === n)?.id).filter(Boolean);
      for (let q = 0; q < it.qty; q += 1) addToCart(m, it.size, ids, it.sugar || '', it.ice || 'Normal ice');
    });
    setError(skipped ? `${skipped} item${skipped === 1 ? ' is' : 's are'} not available today` : '');
  };
  const signOut = () => { setCustomer(null); setRedeem(false); setPromo(null); store.del('pp_phone'); };

  const placeOrder = async (skipNudge) => {
    if (!customer && !nudge && !skipNudge) { setNudge(true); setShowLoyalty(true); return; } // one gentle ask, then order as guest
    if (redeem && !rewardDiscount) return setError('Add a Sparkling Soda to use your free drink, or untick it.');
    setBusy(true); setError('');
    reqId.current ||= crypto.randomUUID();
    const name = customer ? null : guestName.trim().slice(0, 40) || null;
    if (cart.some((l) => byId[l.id]?.sold_out || l.addons.some((a) => byId[a]?.sold_out))) { setBusy(false); return setError('Something in your cart just sold out — please remove it.'); }
    const call = supabase.rpc('place_order', {
      p: {
        request_id: reqId.current, phone: customer?.phone || null, customer_name: name,
        items: cart.map((l) => ({ id: l.id, size: l.size, addons: l.addons, qty: l.qty, sugar: l.sugar, ice: l.ice })),
        promo_code: promoOk ? promo.code : null, reward_redeemed: rewardDiscount > 0, birthday_treat: false,
      },
    });
    // a hung network never freezes the button: give up after 15 s (retry is safe, same request id)
    const { data, error: err } = await Promise.race([call, new Promise((r) => setTimeout(() => r({ error: { message: 'fetch timeout' } }), 15000))]);
    setBusy(false);
    if (err) return setError(/fetch|network/i.test(err.message) ? 'No internet — tap again, your order will not be duplicated.' : err.message);
    rememberOrder(data.id);
    setPlaced({ id: data.id, no: data.order_no, total: data.total, shown: total, member: !!customer, usedReward: rewardDiscount > 0 });
    setCart([]); setPromo(null); setRedeem(false); setGuestName(''); setCartOpen(false); setNudge(false);
    if (customer && store.get('pp_phone') === customer.phone) {
      supabase.rpc('customer_login', { p_phone: customer.phone }).then(({ data: c }) => c && setCustomer(c)); // own phone: stay signed in
    } else setCustomer(null);
  };

  if (placed) {
    return (
      <div className={`${cls.card} anim-pop mx-auto max-w-md p-8 text-center`}>
        <div className="anim-wiggle mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#FADCDF]" style={{ animationDelay: '.3s' }}><Check className="h-8 w-8 text-[#E8744F]" /></div>
        <p className="text-xs font-bold uppercase tracking-widest text-[#6B6259]">Order placed</p>
        <h2 className="my-2 font-serif text-6xl font-black">#{placed.no}</h2>
        <p className="text-sm">Please pay <b>{inr(placed.total)}</b> at the counter now — we start making it once paid.</p>
        {Number(placed.total) !== placed.shown && <p className="mt-1 text-xs text-[#6B6259]">Prices were just updated — the amount above is correct.</p>}
        <OrderTracker id={placed.id} />
        {placed.member && (
          <p className="mt-4 rounded-xl bg-[#FADCDF] p-3 text-sm font-bold">
            {placed.usedReward && '🎉 Free soda applied! '}
            ⭐ You earn a stamp when you collect your drink.
          </p>
        )}
        <button onClick={() => setPlaced(null)} className={`${cls.btn} mt-6 w-full`}>Start a new order</button>
      </div>
    );
  }

  const shown = catId === 'all' ? CATEGORIES : [catOf(catId)];
  const lastText = (customer?.last_items || []).map((it) => `${it.qty}× ${it.name}${it.size === 'L' ? ' (L)' : ''}`).join(', ');

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[1fr_360px]">
      <section className="min-w-0">
        <div className="anim-up relative mb-5 overflow-hidden rounded-3xl bg-[#1F3B2C] px-5 py-6 text-[#FBF5EA] md:px-10 md:py-9">
          <div className="anim-float absolute -right-10 -top-10 h-44 w-44 rounded-full bg-[#E8744F]/30 blur-2xl" />
          <div className="anim-float absolute -bottom-12 right-24 h-40 w-40 rounded-full bg-[#FADCDF]/30 blur-2xl" style={{ animationDelay: '-2.5s' }} />
          <span className="anim-float absolute right-5 top-4 text-4xl md:right-10 md:text-6xl" style={{ animationDelay: '-1s' }}>🧋</span>
          <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-[#FADCDF]">Welcome to</p>
          <h2 className="pr-12 font-serif text-3xl font-black md:text-5xl">Pop <span className="text-[#E8744F]">&amp;</span> Pour</h2>
          <p className="mt-2 max-w-md text-sm text-[#FBF5EA]/80">Sparkling sodas, milk teas, boba & matcha — made fresh at the counter. Pick your drink, we'll call your number.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button onClick={() => setShowLoyalty(true)} className="anim-bump inline-flex items-center gap-2 rounded-full bg-[#E8744F] px-4 py-2 text-sm font-black text-white shadow-lg transition hover:bg-[#D4623F]">
              <Sparkles className="h-4 w-4" /> Collect {REWARD.stamps} stamps = free soda · tap to join
            </button>
            <InstallChip />
          </div>
        </div>

        <div className="sticky top-[var(--hdr,0px)] z-20 -mx-3 mb-5 flex gap-2 overflow-x-auto bg-[#FBF5EA] px-3 py-2 md:-mx-6 md:px-6">
          {[{ id: 'all', name: 'All drinks', emoji: '✨' }, ...CATEGORIES].map((c) => (
            <button key={c.id} onClick={() => setCatId(c.id)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-xs font-bold transition ${c.id === catId ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#FADCDF] hover:bg-[#F5C9CE]'}`}>
              {c.emoji} {c.name}
            </button>
          ))}
        </div>

        {menu.length === 0 && <p className="py-10 text-center text-sm text-[#6B6259]">Loading menu…</p>}
        {shown.map((c) => (
          <div key={c.id} className="mb-8">
            <div className="mb-3 flex flex-wrap items-baseline gap-3">
              <h2 className={cls.h2}>{c.emoji} {c.name}</h2>
              <span className="text-xs font-bold uppercase tracking-widest text-[#6B6259]">{c.note}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {itemsOf(menu, c.id).map((item, i) => <ItemCard key={item.id} item={item} cat={c} best={best.includes(item.id)} addons={c.addons ? addons : []} onAdd={addToCart} delay={i * 40} inCart={cart.filter((l) => l.id === item.id).reduce((n, l) => n + l.qty, 0)} />)}
            </div>
          </div>
        ))}
      </section>

      {count > 0 && <button key={count} onClick={() => setCartOpen(true)} className={`${cls.btnCoral} anim-bump fixed bottom-4 left-4 right-4 z-30 flex items-center justify-between py-3.5 shadow-xl lg:hidden`}>
        <span className="flex items-center gap-2"><ShoppingCart className="h-4 w-4" /> {count} item{count === 1 ? '' : 's'}</span>
        <span>{inr(total)}</span>
      </button>}

      <aside className={`${cartOpen ? 'anim-pop fixed inset-0 z-50 overflow-y-auto bg-[#FBF5EA] p-4' : 'hidden'} lg:static lg:block lg:p-0`}>
        <div className={`${cls.card} space-y-4 p-4 lg:sticky lg:top-[calc(var(--hdr,0px)+1rem)]`}>
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-xl font-bold">Your cup</h3>
            <button onClick={() => setCartOpen(false)} className="lg:hidden"><X className="h-5 w-5" /></button>
          </div>

          {customer && lastText && (
            <button onClick={orderAgain} className="flex w-full items-center gap-2 rounded-xl border border-dashed border-[#E8744F] p-2.5 text-left text-xs font-bold">
              <RotateCcw className="h-4 w-4 shrink-0 text-[#E8744F]" /><span>Order again: <span className="font-normal">{lastText}</span></span>
            </button>
          )}

          {cart.length === 0 ? (
            <p className="py-8 text-center text-sm text-[#6B6259]">Nothing here yet — pick a drink!</p>
          ) : (
            <ul className="divide-y divide-[#F2DED5]">
              {cart.map((l) => (
                <li key={l.key} className="flex items-start justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{l.name}{l.size === 'L' ? ' (L)' : ''}</p>
                    <p className="text-xs text-[#6B6259]">{[catOf(l.cat).name, optsText({ ...l, addons: addonNames(addons, l.addons) })].filter(Boolean).join(' · ')}</p>
                    {byId[l.id]?.sold_out && <p className="text-xs font-bold text-[#C0392B]">Just sold out — please remove</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button onClick={() => changeQty(l.key, -1)} className="rounded-lg bg-[#FADCDF] p-2"><Minus className="h-3.5 w-3.5" /></button>
                    <span className="w-5 text-center text-sm font-bold">{l.qty}</span>
                    <button onClick={() => changeQty(l.key, 1)} disabled={l.qty >= 20} className="rounded-lg bg-[#FADCDF] p-2 disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
                    <span className="w-14 text-right text-sm font-bold">{inr(lineTotal(l))}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {upsells.length > 0 && (
            <div className="space-y-1.5">
              <p className={cls.label}>Make it better ✨</p>
              {upsells.map((u) => (
                <button key={u.label} onClick={() => upgrade(u.key, u.patch)} className="anim-up flex w-full items-center justify-between gap-2 rounded-xl bg-[#FCEBD2] px-3 py-2 text-left text-xs font-bold transition hover:bg-[#F8DDB4]">
                  <span>{u.label}</span><span className="shrink-0 rounded-full bg-white px-2 py-0.5">+ {inr(u.add)}</span>
                </button>
              ))}
            </div>
          )}

          <PromoBox promo={promo} promoOk={promoOk} setPromo={setPromo} subtotal={subtotal} customer={customer} onNeedLogin={() => setShowLoyalty(true)} />

          {customer ? (
            <div className="rounded-xl bg-[#FADCDF] p-3 text-xs">
              <div className="flex items-center justify-between font-bold">
                <span className="flex items-center gap-1"><Award className="h-4 w-4 text-[#E8744F]" />{customer.name} · {customer.stamps} stamp{customer.stamps === 1 ? '' : 's'}</span>
                <span className="flex gap-3">
                  <button onClick={() => setShowOrders(true)} className="flex items-center gap-1"><History className="h-3.5 w-3.5" /> My orders</button>
                  <button onClick={signOut}>Sign out</button>
                </span>
              </div>
              <Stamps n={customer.stamps} dark />
              {canRedeem ? (
                <label className="mt-2 flex items-center gap-2 font-bold">
                  <input type="checkbox" checked={redeem} onChange={(e) => setRedeem(e.target.checked)} />
                  Use {REWARD.stamps} stamps for {REWARD.label}
                </label>
              ) : (
                <p className="mt-1 text-[#6B6259]">{REWARD.stamps - customer.stamps} more stamp{REWARD.stamps - customer.stamps === 1 ? '' : 's'} to {REWARD.label}. 1 stamp a day when you order.</p>
              )}
              {redeem && !sodas.length && <p className="mt-1 text-[#C0392B]">Add a Sparkling Soda to your cup to use it.</p>}
              {redeem && <p className="mt-1 text-[#6B6259]">Show your mobile number at the counter when you pay.</p>}
            </div>
          ) : (
            <>
              <button onClick={() => setShowLoyalty(true)} className="w-full rounded-2xl bg-gradient-to-br from-[#E8744F] to-[#F5A08A] p-4 text-left text-white shadow-md transition hover:-translate-y-0.5">
                <p className="flex items-center gap-1.5 text-base font-black"><Award className="h-5 w-5" /> {REWARD.stamps} stamps = {REWARD.label}</p>
                <Stamps n={0} />
                <p className="mt-2 text-xs font-bold opacity-90">Just your mobile number · no app · tap to join</p>
              </button>
              <input value={guestName} maxLength={40} onChange={(e) => setGuestName(e.target.value)} placeholder="Name for the order (optional)" className={cls.input} />
            </>
          )}

          {cart.length > 0 && <div className="space-y-1 border-t border-[#F2DED5] pt-3 text-sm">
            <Row label="Subtotal" value={inr(subtotal)} />
            {promoDiscount > 0 && <Row label={`Promo ${promo.code}`} value={`− ${inr(promoDiscount)}`} />}
            {rewardDiscount > 0 && <Row label="Free Sparkling Soda" value={`− ${inr(rewardDiscount)}`} />}
            <Row label="Total" value={inr(total)} bold />
          </div>}
          {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}
          <button disabled={!cart.length || busy} onClick={() => placeOrder(false)} className={`${cls.btnCoral} w-full`}>
            {busy ? 'Placing…' : cart.length ? `Place order · ${inr(total)}` : 'Add a drink to order'}
          </button>
          <p className="text-center text-[11px] text-[#6B6259]">Pay by cash or UPI at the counter when you place the order</p>
        </div>
      </aside>

      {showLoyalty && <LoyaltyModal onClose={() => setShowLoyalty(false)} onDone={(c) => { setCustomer(c); setShowLoyalty(false); setError(''); }}
        onSkip={nudge && cart.length ? () => { setShowLoyalty(false); placeOrder(true); } : null} />}
      {showOrders && customer && <MyOrders customer={customer} onClose={() => setShowOrders(false)} />}
    </div>
  );
}

// 8 stamp circles — filled ones show progress to the free drink
const Stamps = ({ n, dark }) => (
  <div className="mt-2 flex gap-1.5">
    {Array.from({ length: REWARD.stamps }, (_, i) => (
      <span key={i} className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] ${i < Math.min(n, REWARD.stamps) ? 'bg-[#1F3B2C] text-[#FBF5EA]' : dark ? 'bg-white/70' : 'bg-white/30'}`}>
        {i < n ? '✓' : i === REWARD.stamps - 1 ? '🎁' : ''}
      </span>
    ))}
  </div>
);

const Row = ({ label, value, bold }) => (
  <div className={`flex justify-between ${bold ? 'text-base font-black' : 'text-[#6B6259]'}`}><span>{label}</span><span>{value}</span></div>
);

const Chips = ({ options, value, onChange }) => (
  <div className="flex flex-wrap gap-1">
    {options.map((o) => (
      <button key={o} onClick={() => onChange(o)} className={`${cls.chip} px-2 py-0.5 text-[10px] ${value === o ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#F4EBE1]'}`}>{o}</button>
    ))}
  </div>
);

function ItemCard({ item, cat, best, addons, onAdd, delay, inCart }) {
  const [ids, setIds] = useState([]);
  const [sugar, setSugar] = useState('100%');
  const [ice, setIce] = useState('Normal ice');
  const [added, setAdded] = useState(false);
  const toggle = (id) => setIds((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  const extra = addonPrice(addons, ids);
  const sizes = [['R', item.price_r], ['L', item.price_l]].filter(([, p]) => p != null);
  const add = (size) => { onAdd(item, size, ids, cat.sugar ? sugar : '', ice); setAdded(true); setTimeout(() => setAdded(false), 900); };
  return (
    <div className={`${cls.card} anim-up relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-md ${item.sold_out ? 'opacity-50' : ''}`} style={{ animationDelay: `${delay}ms` }}>
      <div className="absolute inset-x-0 top-0 z-10 h-1.5" style={{ background: cat.color }} />
      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="flex items-start gap-3">
          {item.photo_url && <img src={thumb(item.photo_url)} alt={item.name} loading="lazy" width="64" height="64" className="h-16 w-16 shrink-0 rounded-xl bg-[#F4EBE1] object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold leading-tight">{item.name}</h3>
            <p className="line-clamp-2 text-xs text-[#6B6259]">{item.descr}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {best && !item.sold_out && <span className="rounded-full bg-[#E8744F] px-2 py-0.5 text-[10px] font-black text-white">🔥 Bestseller</span>}
              {item.sold_out && <span className="rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: cat.color }}>Sold out</span>}
              {inCart > 0 && <span className="rounded-full bg-[#1F3B2C] px-2 py-0.5 text-[10px] font-black text-[#FBF5EA]">{inCart} in cart</span>}
            </div>
          </div>
        </div>
        {!item.sold_out && (
          <>
            {cat.sugar && <Chips options={SUGAR.map((s) => `${s} sugar`)} value={`${sugar} sugar`} onChange={(v) => setSugar(v.split(' ')[0])} />}
            <Chips options={ICE} value={ice} onChange={setIce} />
            {addons.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {addons.map((a) => (
                  <button key={a.id} onClick={() => toggle(a.id)} className={`${cls.chip} ${ids.includes(a.id) ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'bg-[#FADCDF]'}`}>
                    + {a.name} ₹{Number(a.price_r)}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <div className="mt-auto flex gap-2 pt-1">
          {sizes.map(([size, price]) => (
            <button key={size} disabled={item.sold_out} onClick={() => add(size)} className={`${cls.btn} flex flex-1 items-center justify-center gap-1`}>
              {added ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}{sizes.length > 1 ? `${size} · ` : ''}{inr(Number(price) + extra)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function PromoBox({ promo, promoOk, setPromo, subtotal, customer, onNeedLogin }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const apply = async () => {
    const c = code.trim().toUpperCase();
    if (!c) return;
    if (!customer) { setMsg('Enter your 10-digit mobile number to use a promo code'); return onNeedLogin(); }
    const { data } = await supabase.rpc('check_promo', { p_code: c });
    if (!data) return setMsg('Invalid or expired code');
    if (subtotal < Number(data.min_order)) return setMsg(`Minimum order ${inr(data.min_order)} for this code`);
    setPromo(data); setMsg(''); setCode('');
  };
  if (promo) return (
    <div className="flex items-center justify-between rounded-xl bg-[#E6F2EC] px-3 py-2 text-xs font-bold">
      <span className="flex items-center gap-1"><Ticket className="h-4 w-4" /> {promoOk ? `${promo.code} applied` : `${promo.code}: add ${inr(Number(promo.min_order) - subtotal)} more to use it`}</span>
      <button onClick={() => setPromo(null)}><X className="h-4 w-4" /></button>
    </div>
  );
  return (
    <div>
      <div className="flex gap-2">
        <input value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} placeholder="Promo code" className={cls.input} />
        <button onClick={apply} className={cls.btnGhost}>Apply</button>
      </div>
      {msg && <p className="mt-1 text-xs text-[#C0392B]">{msg}</p>}
    </div>
  );
}

const STEPS = [
  ['new', 'Waiting for payment', '💳'], ['preparing', 'Being made', '🧋'], ['ready', 'Ready — collect at the counter', '🔔'], ['completed', 'Collected. Enjoy!', '🎉'],
];
const stepIdx = (st) => STEPS.findIndex(([k]) => k === st);

function StatusBadge({ status }) {
  const i = stepIdx(status);
  if (status === 'cancelled') return <span className="rounded-full bg-[#EEE] px-2 py-0.5 text-[11px] font-bold">Cancelled</span>;
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${status === 'completed' ? 'bg-[#1F3B2C] text-[#FBF5EA]' : status === 'ready' ? 'bg-[#E6F2EC]' : 'bg-[#FCEBD2]'}`}>{STEPS[i]?.[2]} {STEPS[i]?.[1] || status}</span>;
}

function BillButton({ id }) {
  const [state, setState] = useState('');
  const get = async () => {
    setState('…');
    try { await downloadBill(id); setState(''); } catch (e) { setState(e.message); }
  };
  return (
    <button onClick={get} disabled={state === '…'} className={`${cls.btnGhost} inline-flex items-center gap-1`}>
      <FileDown className="h-3.5 w-3.5" /> {state === '…' ? 'Preparing…' : 'Download bill'}{state && state !== '…' ? ` · ${state}` : ''}
    </button>
  );
}

function RateOrder({ id, rating }) {
  const [stars, setStars] = useState(rating || 0);
  const [done, setDone] = useState(!!rating);
  const rate = async (n) => { setStars(n); setDone(true); await supabase.rpc('rate_order', { p_id: id, p_stars: n }); };
  return (
    <div className="mt-4 rounded-xl bg-[#F4EBE1] p-3 text-center">
      <p className="text-xs font-bold">{done ? 'Thanks for rating! 💛' : 'How was your drink?'}</p>
      <div className="mt-1 flex justify-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} disabled={done} onClick={() => rate(n)} aria-label={`${n} star`}>
            <Star className={`h-7 w-7 ${n <= stars ? 'fill-[#E8744F] text-[#E8744F]' : 'text-[#C9BBAE]'}`} />
          </button>
        ))}
      </div>
    </div>
  );
}

// Live status of the order just placed — polls every 5 s; phone buzzes + chimes when ready
function OrderTracker({ id }) {
  const [o, setO] = useState(null);
  const [lost, setLost] = useState(false);
  const last = useRef(null);
  useEffect(() => {
    let done = false;
    const title = document.title;
    const load = () => supabase.rpc('order_status', { p_id: id }).then(({ data, error: e }) => {
      setLost(!!e);
      if (!data) return;
      if (data.status === 'ready' && last.current && last.current !== 'ready') {
        navigator.vibrate?.([300, 150, 300, 150, 300]); chime(); document.title = '🔔 Your drink is ready!';
      }
      last.current = data.status;
      setO(data);
      done = ['completed', 'cancelled'].includes(data.status);
    });
    load();
    const t = setInterval(() => { if (!done) load(); }, 5000);
    return () => { clearInterval(t); document.title = title; };
  }, [id]);
  if (!o) return null;
  const cur = stepIdx(o.status);
  return (
    <div className="mt-5 text-left">
      <p className={cls.label}>Order status{lost && <span className="ml-2 text-[#C0392B]">· reconnecting…</span>}</p>
      {['new', 'preparing'].includes(o.status) && (
        <p className="mb-2 rounded-xl bg-[#FCEBD2] px-3 py-2 text-xs font-bold">
          {o.ahead > 0 ? `${o.ahead} order${o.ahead === 1 ? '' : 's'} ahead of you · ` : "You're next · "}about {o.eta} min
        </p>
      )}
      <ol className="space-y-1.5">
        {STEPS.map(([k, label, emoji], i) => (
          <li key={k} className={`flex items-center gap-2 text-sm ${i < cur ? 'text-[#6B6259] line-through' : i === cur ? 'font-black' : 'text-[#6B6259]/60'}`}>
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${i <= cur ? 'bg-[#E8744F] text-white' : 'bg-[#F4EBE1]'}`}>{i < cur ? '✓' : emoji}</span>{label}
          </li>
        ))}
      </ol>
      {o.status === 'ready' && <p className="mt-2 text-xs text-[#6B6259]">🔔 Your drink is ready — please collect it at the counter.</p>}
      {o.status === 'cancelled' && <p className="mt-2 text-sm font-bold text-[#C0392B]">This order was cancelled — please ask at the counter.</p>}
      {o.paid && o.status !== 'cancelled' && <div className="mt-3 text-center"><BillButton id={id} /></div>}
      {o.status === 'completed' && <RateOrder id={id} rating={o.rating} />}
    </div>
  );
}

// Orders placed from this device under this mobile number — polls every 6 s while open
function MyOrders({ customer, onClose }) {
  const [orders, setOrders] = useState(null);
  useEffect(() => {
    const load = () => supabase.rpc('my_orders', { p_ids: listOf('pp_orders'), p_phone: customer.phone })
      .then(({ data, error: e }) => setOrders((cur) => (e ? cur ?? [] : data || [])));
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [customer.phone]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F3B2C]/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className={`${cls.card} anim-pop flex max-h-[85vh] w-full max-w-md flex-col p-5`}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-serif text-xl font-bold">My orders</h3>
          <button onClick={onClose}><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-3 text-xs text-[#6B6259]">{customer.name} · {customer.stamps} stamp{customer.stamps === 1 ? '' : 's'} · orders placed on this phone</p>
        <ul className="divide-y divide-[#F2DED5] overflow-y-auto">
          {orders == null && <li className="py-6 text-center text-sm text-[#6B6259]">Loading…</li>}
          {orders?.length === 0 && <li className="py-6 text-center text-sm text-[#6B6259]">No orders from this phone yet.</li>}
          {orders?.map((o) => (
            <li key={o.id} className="py-3">
              <div className="flex items-center justify-between">
                <span className="font-serif text-lg font-bold">#{o.order_no}</span>
                <StatusBadge status={o.status} />
              </div>
              <p className="text-xs text-[#6B6259]">{fmtDate(o.created_at)} · {fmtTime(o.created_at)} · {inr(o.total)}</p>
              <p className="mt-1 text-xs">{(o.items || []).map((it) => `${it.qty}× ${it.name}${it.size === 'L' ? ' (L)' : ''}`).join(', ')}</p>
              {o.paid && o.status !== 'cancelled' && <div className="mt-2"><BillButton id={o.id} /></div>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function LoyaltyModal({ onClose, onDone, onSkip }) {
  const [phone, setPhone] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (!validPhone(phone)) return setError('Enter a valid 10-digit mobile number');
    if (isNew && !name.trim()) return setError('Enter your name');
    if (isNew && !consent) return setError('Please tick the box to join');
    setBusy(true);
    const { data, error: err } = isNew
      ? await supabase.rpc('customer_register', { p_name: name.trim(), p_phone: phone, p_birthday: null, p_consent: consent })
      : await supabase.rpc('customer_login', { p_phone: phone });
    setBusy(false);
    if (err) return setError(err.message);
    if (!data) return setIsNew(true); // number not registered yet → ask for a name
    if (remember) store.set('pp_phone', data.phone); else store.del('pp_phone');
    onDone(data);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F3B2C]/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className={`${cls.card} anim-pop max-h-[92vh] w-full max-w-sm space-y-4 overflow-y-auto p-6`}>
        <div className="text-center">
          <div className="anim-wiggle mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-[#FADCDF] text-2xl">🎁</div>
          <h3 className="font-serif text-2xl font-black">{onSkip ? 'Earn a stamp on this order?' : `${REWARD.stamps} stamps = free soda`}</h3>
          <p className="mt-1 text-xs text-[#6B6259]">1 stamp a day when you order · {REWARD.stamps} stamps = {REWARD.label}</p>
        </div>
        <div>
          <label className={cls.label}>Mobile number</label>
          <input autoFocus inputMode="numeric" autoComplete="tel" value={phone} placeholder="10-digit mobile"
            onChange={(e) => { setPhone(normPhone(e.target.value)); setIsNew(false); }} className={cls.input} />
        </div>
        {isNew && (
          <>
            <p className="rounded-xl bg-[#FADCDF] p-2 text-center text-xs font-bold">New here? Welcome 👋 Just tell us your name.</p>
            <div><label className={cls.label}>Name</label><input autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={cls.input} /></div>
            <label className="flex items-start gap-2 text-[11px] text-[#6B6259]">
              <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>I agree that Pop &amp; Pour may keep my name and mobile number for loyalty stamps and send me offers on WhatsApp. I can ask at the counter to have my details deleted.</span>
            </label>
          </>
        )}
        <label className="flex items-center gap-2 text-xs font-bold">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <Smartphone className="h-3.5 w-3.5" /> Remember me on this phone (not on the shop tablet)
        </label>
        {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}
        <button type="submit" disabled={busy} className={`${cls.btn} w-full`}>{busy ? 'Please wait…' : isNew ? 'Join' : 'Continue'}</button>
        {onSkip
          ? <button type="button" onClick={onSkip} className="w-full text-xs font-bold text-[#6B6259]">No thanks, order as guest</button>
          : <button type="button" onClick={onClose} className="w-full text-xs font-bold text-[#6B6259]">Cancel</button>}
      </form>
    </div>
  );
}

// "Install app" — Android/desktop Chrome shows the real prompt; iPhone gets the Share → Add to Home Screen hint
function InstallChip() {
  const [prompt, setPrompt] = useState(null);
  const [hint, setHint] = useState(false);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  useEffect(() => {
    const f = (e) => { e.preventDefault(); setPrompt(e); };
    window.addEventListener('beforeinstallprompt', f);
    return () => window.removeEventListener('beforeinstallprompt', f);
  }, []);
  if (standalone || (!prompt && !ios)) return null;
  const click = async () => {
    if (!prompt) return setHint((h) => !h);
    prompt.prompt();
    await prompt.userChoice;
    setPrompt(null);
  };
  return (
    <span className="relative">
      <button onClick={click} className="inline-flex items-center gap-1.5 rounded-full bg-[#FBF5EA]/15 px-4 py-2 text-sm font-bold text-[#FBF5EA] transition hover:bg-[#FBF5EA]/25">
        📲 Install app
      </button>
      {hint && <span className="absolute left-0 top-11 z-10 w-56 rounded-xl bg-white p-3 text-xs font-bold text-[#1F3B2C] shadow-lg">Tap the Share button ⬆️ then “Add to Home Screen”.</span>}
    </span>
  );
}
