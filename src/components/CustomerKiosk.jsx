import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Minus, Ticket, Award, X, Check, Sparkles, History, RotateCcw, FileDown, Star, Smartphone, Search, ChevronRight, ArrowLeft } from 'lucide-react';
import { supabase } from '../supabase';
import { CATEGORIES, REWARD, SUGAR, ICE, catOf, addonsOf, itemsOf, optsText, photoOf } from '../menu';
import { inr, cls, fmtTime, fmtDate, istDate, normPhone, validPhone, store, chime } from '../ui';
import { downloadBill } from '../bill';
import { enablePush, pushSupport, pushBlocked, stopOffers } from '../push';

const addonPrice = (addons, ids) => ids.reduce((s, id) => s + Number(addons.find((a) => a.id === id)?.price_r || 0), 0);
const addonNames = (addons, ids) => ids.map((id) => addons.find((a) => a.id === id)?.name).filter(Boolean);
const keyOf = (l) => `${l.id}|${l.size}|${[...l.addons].sort().join(',')}|${l.sugar}|${l.ice}`;
const fresh = (o) => (o && Date.now() - (o.at || 0) < 4 * 3600e3 ? o : null); // a placed order is shown for 4 hours at most
const listOf = (k) => { const v = store.get(k, []); return Array.isArray(v) ? v : []; };
const rememberOrder = (id) => store.set('pp_orders', [id, ...listOf('pp_orders')].slice(0, 30));

export default function CustomerKiosk() {
  const [menu, setMenu] = useState(() => store.get('menu', [])); // cached copy paints instantly
  const [best, setBest] = useState([]);
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState(null); // drink being customised
  const [activeCat, setActiveCat] = useState(CATEGORIES[0].id);
  const [toast, setToast] = useState('');
  const [offersOn, setOffersOn] = useState(() => !!store.get('pp_offers_on'));
  const [cart, setCart] = useState(() => listOf('pp_cart')); // cart survives a reload
  const [cartOpen, setCartOpen] = useState(false);
  const [promo, setPromo] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [redeem, setRedeem] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [showLoyalty, setShowLoyalty] = useState(false);
  const [showOrders, setShowOrders] = useState(false);
  const [nudge, setNudge] = useState(false); // asked a guest once to join loyalty before ordering
  const [placed, setPlaced] = useState(() => fresh(store.get('pp_placed'))); // order screen survives a reload
  const [active, setActive] = useState(() => fresh(store.get('pp_active'))); // last order, tracked from the menu until collected
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(null); // same id on a retry → the server never makes a duplicate order

  useEffect(() => {
    const load = () => supabase.from('menu_items').select('*').order('sort').then(({ data }) => { if (data) { setMenu(data); setMenuLive(true); store.set('menu', data); } });
    load();
    supabase.rpc('bestsellers').then(({ data }) => data && setBest(data));
    const t = setInterval(load, 60000); // picks up sold-out and price changes
    const saved = store.get('pp_phone');
    if (saved) supabase.rpc('customer_login', { p_phone: saved }).then(({ data, error: e }) => { if (data) setCustomer(data); else if (!e) store.del('pp_phone'); }); // bad network ≠ sign out
    return () => clearInterval(t);
  }, []);
  useEffect(() => { store.set('pp_cart', cart); }, [cart]);
  useEffect(() => { if (placed) store.set('pp_placed', placed); else store.del('pp_placed'); }, [placed]);
  useEffect(() => { if (active) store.set('pp_active', active); else store.del('pp_active'); }, [active]);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(''), 3000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { // full-screen cart on phones: stop the menu scrolling underneath
    if (!cartOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e) => e.key === 'Escape' && setCartOpen(false);
    window.addEventListener('keydown', esc);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', esc); };
  }, [cartOpen]);
  useEffect(() => { // tablet rotated to landscape: the cart is the side panel again
    const mq = window.matchMedia('(min-width: 1024px)');
    const f = () => mq.matches && setCartOpen(false);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  useEffect(() => { // highlight the series you are scrolling through
    const io = new IntersectionObserver((es) => {
      const hit = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (hit) setActiveCat(hit.target.dataset.cat);
    }, { rootMargin: '-35% 0px -60% 0px' });
    document.querySelectorAll('[data-cat]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [menu.length, q, placed]);
  useEffect(() => { // keep the highlighted chip visible — scroll only the chip row, never the page
    const el = document.querySelector(`[data-chip="${activeCat}"]`);
    el?.parentElement.scrollTo({ left: el.offsetLeft - el.parentElement.clientWidth / 2 + el.offsetWidth / 2, behavior: 'smooth' });
  }, [activeCat]);

  const addons = addonsOf(menu);
  const byId = useMemo(() => Object.fromEntries(menu.map((m) => [m.id, m])), [menu]);
  const [menuLive, setMenuLive] = useState(false); // true once today's menu came from the server (not the cached copy)
  const gone = (l) => menuLive && (!byId[l.id] || (l.size === 'L' && byId[l.id].price_l == null) || l.addons.some((a) => !byId[a]));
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
    if (catOf(l.cat).addons && !l.addons.length && boba) ideas.push({ key: l.key, label: l.qty > 1 ? `Add ${boba.name} to all ${l.qty} ${l.name}` : `Add ${boba.name} to ${l.name}`, add: Number(boba.price_r) * l.qty, patch: { addons: [boba.id] } });
    return ideas;
  }).slice(0, 2);
  const qtyOf = (id) => cart.reduce((n, l) => n + (l.id === id ? l.qty : 0), 0);
  // + / − on a drink card: changes the most recently added line of that drink
  const bump = (id, d) => setCart((c) => {
    const i = c.map((l) => l.id).lastIndexOf(id);
    return i < 0 ? c : c.map((l, idx) => (idx === i ? { ...l, qty: Math.min(20, l.qty + d) } : l)).filter((l) => l.qty > 0);
  });
  const changeQty = (key, d) => setCart((c) => c.map((l) => (l.key === key ? { ...l, qty: Math.min(20, l.qty + d) } : l)).filter((l) => l.qty > 0));
  const orderAgain = () => {
    let skipped = 0;
    (customer?.last_items || []).forEach((it) => {
      const m = byId[it.id];
      if (!m || m.sold_out || (it.size === 'L' && m.price_l == null)) { skipped += 1; return; }
      const ids = (it.addons || []).map((n) => addons.find((a) => a.name === n)?.id).filter(Boolean);
      for (let q = 0; q < it.qty; q += 1) addToCart(m, it.size, ids, it.sugar || '', it.ice || 'Normal ice');
    });
    setToast(skipped ? `Added · ${skipped} item${skipped === 1 ? ' is' : 's are'} not available today` : 'Added your last order to the cart');
  };
  const signOut = () => { setCustomer(null); setRedeem(false); setPromo(null); store.del('pp_phone'); };

  const placeOrder = async (skipNudge, cust = customer) => {
    if (!cust && !nudge && !skipNudge) { setNudge(true); setShowLoyalty(true); return; } // one gentle ask, then order as guest
    if (redeem && !rewardDiscount) return setError(sodas.length ? 'Your total is already ₹0 — keep the free drink for next time (untick it).' : 'Add a Sparkling Soda to use your free drink, or untick it.');
    setBusy(true); setError('');
    try {
    reqId.current ||= crypto.randomUUID?.() || '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (Math.random() * 16 >> (c / 4))).toString(16));
    const name = cust ? null : guestName.trim().slice(0, 40) || null;
    if (cart.some((l) => gone(l) || byId[l.id]?.sold_out || l.addons.some((a) => byId[a]?.sold_out))) { setBusy(false); return setError('Something in your cart is sold out or no longer on the menu — please remove it.'); }
    const call = supabase.rpc('place_order', {
      p: {
        request_id: reqId.current, phone: cust?.phone || null, customer_name: name,
        items: cart.map((l) => ({ id: l.id, size: l.size, addons: l.addons, qty: l.qty, sugar: l.sugar, ice: l.ice })),
        promo_code: promoOk ? promo.code : null, reward_redeemed: rewardDiscount > 0, birthday_treat: false,
      },
    });
    // a hung network never freezes the button: give up after 15 s (retry is safe, same request id)
    const { data, error: err } = await Promise.race([call, new Promise((r) => setTimeout(() => r({ error: { message: 'fetch timeout' } }), 15000))]);
    setBusy(false);
    if (err) return setError(/fetch|network/i.test(err.message) ? 'No internet — tap again, your order will not be duplicated.' : err.message);
    rememberOrder(data.id);
    const lines = cart.map((l) => `${l.qty}× ${l.name}${l.size === 'L' ? ' (Large)' : ''}${optsText({ ...l, addons: addonNames(addons, l.addons) }) ? ` · ${optsText({ ...l, addons: addonNames(addons, l.addons) })}` : ''}`);
    const p = { at: Date.now(), id: data.id, no: data.order_no, total: data.total, shown: total, member: !!cust, usedReward: rewardDiscount > 0, lines };
    setPlaced(p); setActive(p); reqId.current = null;
    setCart([]); setPromo(null); setRedeem(false); setGuestName(''); setCartOpen(false); setNudge(false);
    if (cust && store.get('pp_phone') === cust.phone) {
      supabase.rpc('customer_login', { p_phone: cust.phone }).then(({ data: c }) => c && setCustomer(c)); // own phone: stay signed in
    } else setCustomer(null);
    } catch (e) { setError(e.message || 'Something went wrong — please tap Place order again.'); } finally { setBusy(false); }
  };

  if (placed) {
    return (
      <div className={`${cls.card} anim-pop mx-auto max-w-md p-8 text-center`}>
        <div className="anim-wiggle mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#FADCDF]" style={{ animationDelay: '.3s' }}><Check className="h-8 w-8 text-[#E8744F]" /></div>
        <p className="text-xs font-bold uppercase tracking-widest text-[#6B6259]">Order placed</p>
        <h2 className="my-2 font-serif text-6xl font-black">#{placed.no}</h2>
        <p className="text-sm">Please pay <b>{inr(placed.total)}</b> at the counter now — we start making it once paid.</p>
        {placed.lines?.length > 0 && (
          <ul className="mt-3 space-y-0.5 rounded-xl bg-[#F4EBE1] p-3 text-left text-xs">
            {placed.lines.map((t, i) => <li key={i}>{t}</li>)}
          </ul>
        )}
        {Number(placed.total) !== placed.shown && <p className="mt-1 text-xs text-[#6B6259]">Prices were just updated — the amount above is correct.</p>}
        <NotifyBox orderId={placed.id} phone={store.get('pp_phone')} />
        <OrderTracker id={placed.id} onGone={() => { setPlaced(null); setActive(null); }} />
        {placed.member && (
          <p className="mt-4 rounded-xl bg-[#FADCDF] p-3 text-sm font-bold">
            {placed.usedReward && '🎉 Free soda applied! '}
            ⭐ You earn a stamp when you collect your drink.
          </p>
        )}
        <button onClick={() => setPlaced(null)} className={`${cls.btnGhost} mt-6 min-h-11 w-full text-sm`}>Order more drinks</button>
        <p className="mt-2 text-[11px] text-[#6B6259]">Your order stays at the top of the menu until you collect it.</p>
      </div>
    );
  }

  const first = customer?.name?.split(' ')[0];
  const lastText = (customer?.last_items || []).map((it) => `${it.qty}× ${it.name}${it.cat === 'popping' || byId[it.id]?.cat === 'popping' ? ' (Popping)' : ''}${it.size === 'L' ? ' (L)' : ''}`).join(', ');
  const needle = q.trim().toLowerCase();
  const sections = CATEGORIES.map((c) => ({ c, items: itemsOf(menu, c.id).filter((m) => !needle || `${m.name} ${m.descr || ''} ${c.name}`.toLowerCase().includes(needle)) }))
    .filter((s) => s.items.length);
  const chosen = menu.filter((m) => m.bestseller).map((m) => m.id); // picked by barista / owner
  const bestIds = chosen.length ? chosen : best;                     // none picked → top sellers
  const jump = (id) => document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const cartBody = (
    <>
      {cart.length === 0 ? (
        <div className="py-10 text-center">
          <p className="text-4xl">🧋</p>
          <p className="mt-2 text-sm font-bold">Your cart is empty</p>
          <p className="text-xs text-[#6B6259]">Tap ADD on any drink to start</p>
        </div>
      ) : (
        <ul className="divide-y divide-[#F2DED5]">
          {cart.map((l) => {
            const opts = optsText({ ...l, addons: addonNames(addons, l.addons) });
            return (
              <li key={l.key} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold leading-snug">{l.name}{l.size === 'L' ? ' · Large' : ''}</p>
                  <p className="text-xs text-[#6B6259]">{[catOf(l.cat).name, opts].filter(Boolean).join(' · ')}</p>
                  {gone(l) ? <p className="text-xs font-bold text-[#C0392B]">No longer on the menu — please remove</p>
                    : (byId[l.id]?.sold_out || l.addons.some((a) => byId[a]?.sold_out)) && <p className="text-xs font-bold text-[#C0392B]">Just sold out — please remove</p>}
                </div>
                <Stepper qty={l.qty} light disabled={busy} onDec={() => changeQty(l.key, -1)} onInc={() => changeQty(l.key, 1)} max={l.qty >= 20} />
                <span className="w-14 shrink-0 pt-2 text-right text-sm font-extrabold">{inr(lineTotal(l))}</span>
              </li>
            );
          })}
        </ul>
      )}

      {upsells.length > 0 && (
        <div className="space-y-1.5">
          <p className={cls.label}>Make it better ✨</p>
          {upsells.map((u) => (
            <button key={`${u.key}-${Object.keys(u.patch)[0]}`} onClick={() => upgrade(u.key, u.patch)} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-[#FCEBD2] px-3 py-2 text-left text-xs font-bold transition hover:bg-[#F8DDB4]">
              <span>{u.label}</span><span className="shrink-0 rounded-full bg-white px-2 py-0.5">+ {inr(u.add)}</span>
            </button>
          ))}
        </div>
      )}

      {cart.length > 0 && <PromoBox promo={promo} promoOk={promoOk} setPromo={setPromo} subtotal={subtotal} customer={customer} onNeedLogin={() => setShowLoyalty(true)} />}

      {customer ? (
        <div className="rounded-2xl bg-[#FADCDF] p-3 text-xs">
          <div className="flex items-center justify-between gap-2 font-bold">
            <span className="flex min-w-0 items-center gap-1"><Award className="h-4 w-4 shrink-0 text-[#C9532D]" /><span className="truncate">{customer.name} · {customer.stamps} stamp{customer.stamps === 1 ? '' : 's'}</span></span>
            <span className="flex shrink-0 gap-3">
              <button onClick={() => setShowOrders(true)} className="flex min-h-8 items-center gap-1"><History className="h-3.5 w-3.5" /> My orders</button>
              <button onClick={signOut} className="min-h-8">Sign out</button>
            </span>
          </div>
          <Stamps n={customer.stamps} dark />
          {canRedeem ? (
            <label className="mt-2 flex min-h-8 items-center gap-2 font-bold">
              <input type="checkbox" className="h-4 w-4" checked={redeem} onChange={(e) => setRedeem(e.target.checked)} />
              Use {REWARD.stamps} stamps for {REWARD.label}
            </label>
          ) : (
            <p className="mt-1 text-[#6B6259]">{REWARD.stamps - customer.stamps} more stamp{REWARD.stamps - customer.stamps === 1 ? '' : 's'} to {REWARD.label}. 1 stamp a day when you order.</p>
          )}
          {redeem && !sodas.length && <p className="mt-1 font-bold text-[#C0392B]">Add a Sparkling Soda to your cart to use it.</p>}
          {redeem && <p className="mt-1 text-[#6B6259]">Show your mobile number at the counter when you pay.</p>}
        </div>
      ) : (
        <>
          <button onClick={() => setShowLoyalty(true)} className="w-full rounded-2xl bg-[#1F3B2C] p-3 text-left text-[#FBF5EA]">
            <p className="flex items-center gap-1.5 text-sm font-black"><Award className="h-4 w-4 text-[#F5A08A]" /> {REWARD.stamps} stamps = {REWARD.label}</p>
            <p className="mt-0.5 text-xs opacity-80">Join with your mobile number · no app · tap here</p>
          </button>
          {cart.length > 0 && <input value={guestName} maxLength={40} onChange={(e) => setGuestName(e.target.value)} placeholder="Your name for the order (optional)" className={cls.input} />}
        </>
      )}
    </>
  );

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[1fr_380px]">
      <section className="min-w-0">
        {active && <ActiveOrder order={active} onOpen={() => setPlaced(active)} onDone={() => setActive(null)} />}
        <div className="relative mb-3 overflow-hidden rounded-3xl bg-[#1F3B2C] px-4 py-3.5 text-[#FBF5EA] md:px-6 md:py-5">
          <div className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-[#E8744F]/30 blur-2xl" />
          <span className="absolute right-4 top-3 text-3xl md:text-4xl">🧋</span>
          {customer ? (
            <>
              <p className="pr-10 font-serif text-xl font-black md:text-2xl">Hi {first} 👋</p>
              <div className="mt-2 flex items-center gap-2 text-xs font-bold">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/20"><div className="h-full rounded-full bg-[#F5A08A]" style={{ width: `${Math.min(100, (customer.stamps / REWARD.stamps) * 100)}%` }} /></div>
                <span>{Math.min(customer.stamps, REWARD.stamps)}/{REWARD.stamps} stamps{canRedeem ? ' · free soda ready! 🎁' : ''}</span>
              </div>
              {lastText && cart.length === 0 && (
                <button onClick={() => { orderAgain(); setCartOpen(window.innerWidth < 1024); }} className="mt-3 flex min-h-10 max-w-full items-center gap-2 rounded-full bg-[#FBF5EA] px-4 py-2 text-left text-xs font-black text-[#1F3B2C]">
                  <RotateCcw className="h-4 w-4 shrink-0" /><span className="truncate">Order again · {lastText}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <p className="pr-10 font-serif text-lg font-black md:text-2xl">Fresh sodas, milk tea &amp; boba</p>
              <p className="mt-1 hidden text-xs text-[#FBF5EA]/80 sm:block">Order here · pay at the counter · we call your number</p>
              <button onClick={() => setShowLoyalty(true)} className="mt-2.5 inline-flex min-h-10 items-center gap-2 rounded-full bg-[#C9532D] px-4 py-2 text-xs font-black text-white">
                <Sparkles className="h-4 w-4" /> Join free · {REWARD.stamps} stamps = free soda
              </button>
            </>
          )}
          <div className="mt-2"><InstallChip /></div>
        </div>

        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6259]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search drinks" className={`${cls.input} rounded-2xl py-3 pl-9 pr-9`} />
          {q && <button onClick={() => setQ('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5"><X className="h-4 w-4" /></button>}
        </div>

        <div className="sticky top-[var(--hdr,0px)] z-20 -mx-3 mb-1 flex gap-2 overflow-x-auto bg-[#FBF5EA] px-3 py-2 [scrollbar-width:none] md:-mx-6 md:px-6">
          {sections.map(({ c }) => (
            <button key={c.id} data-chip={c.id} onClick={() => jump(c.id)}
              className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-xs font-bold transition ${c.id === activeCat ? 'border-[#1F3B2C] bg-[#1F3B2C] text-[#FBF5EA]' : 'border-[#F2DED5] bg-[#FFFDF8]'}`}>
              <span className="text-base">{c.emoji}</span>{c.name}
            </button>
          ))}
        </div>

        {menu.length === 0 && <p className="py-10 text-center text-sm text-[#6B6259]">Loading menu…</p>}
        {menu.length > 0 && sections.length === 0 && <p className="py-10 text-center text-sm text-[#6B6259]">No drinks match “{q}”.</p>}
        {sections.map(({ c, items }) => (
          <div key={c.id} id={`cat-${c.id}`} data-cat={c.id} className="pt-3" style={{ scrollMarginTop: 'calc(var(--hdr, 0px) + 56px)' }}>
            <div className="border-b-2 border-[#1F3B2C] pb-2 sm:flex sm:items-baseline sm:justify-between sm:gap-2">
              <h2 className="font-serif text-xl font-black">{c.name} <span className="whitespace-nowrap text-sm font-bold text-[#6B6259]">({items.length})</span></h2>
              <span className="text-xs font-bold text-[#6B6259]">{c.note}</span>
            </div>
            <div className="grid xl:grid-cols-2 xl:gap-x-8">
              {items.map((item) => (
                <ItemRow key={item.id} item={item} cat={c} best={bestIds.includes(item.id)} boba={c.addons ? addons.filter((a) => !a.sold_out) : []}
                  qty={qtyOf(item.id)} onAdd={() => setSheet({ item, cat: c })} onInc={() => bump(item.id, 1)} onDec={() => bump(item.id, -1)} />
              ))}
            </div>
          </div>
        ))}
        <p className="pt-6 text-center text-xs text-[#6B6259]">Pay by cash or UPI at the counter · prices include all taxes</p>
        {offersOn && <p className="pb-6 text-center"><button onClick={async () => { await stopOffers().catch(() => {}); store.del('pp_offers_on'); setOffersOn(false); setToast('Offer notifications switched off'); }} className="min-h-10 text-xs font-bold text-[#6B6259] underline">Stop offer notifications</button></p>}
      </section>

      {count > 0 && !cartOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pt-2 lg:hidden" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <button key={count} onClick={() => setCartOpen(true)} className="anim-bump flex w-full items-center justify-between rounded-2xl bg-[#1F3B2C] px-4 py-3 text-[#FBF5EA] shadow-2xl">
            <span className="text-left leading-tight">
              <span className="block text-[11px] font-bold uppercase tracking-wider opacity-80">{count} item{count === 1 ? '' : 's'} added</span>
              <span className="text-lg font-black">{inr(total)}</span>
            </span>
            <span className="flex items-center gap-1 text-sm font-black">View cart <ChevronRight className="h-5 w-5" /></span>
          </button>
        </div>
      )}

      <aside className={cartOpen ? 'fixed inset-0 z-50 flex flex-col bg-[#FBF5EA] lg:static lg:z-auto lg:block lg:bg-transparent' : 'hidden lg:block'}>
        <div className="flex min-h-0 flex-1 flex-col lg:sticky lg:top-[calc(var(--hdr,0px)+1rem)] lg:max-h-[calc(100vh-var(--hdr,0px)-2rem)] lg:rounded-2xl lg:border lg:border-[#F2DED5] lg:bg-[#FFFDF8] lg:shadow-sm">
          <div className="flex items-center gap-2 border-b border-[#F2DED5] px-4 py-3" style={{ paddingTop: cartOpen ? 'max(0.75rem, env(safe-area-inset-top))' : undefined }}>
            <button onClick={() => setCartOpen(false)} aria-label="Back to menu" className="-ml-1 rounded-full p-1.5 lg:hidden"><ArrowLeft className="h-5 w-5" /></button>
            <h3 className="font-serif text-xl font-black">Your order</h3>
            {count > 0 && <span className="rounded-full bg-[#FADCDF] px-2 py-0.5 text-xs font-bold">{count} item{count === 1 ? '' : 's'}</span>}
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{cartBody}</div>
          <div className="space-y-2 border-t border-[#F2DED5] bg-[#FFFDF8] p-4" style={{ paddingBottom: cartOpen ? 'max(1rem, env(safe-area-inset-bottom))' : undefined }}>
            {cart.length > 0 && (
              <div className="space-y-0.5 text-sm">
                {(promoDiscount > 0 || rewardDiscount > 0) && <Row label="Item total" value={inr(subtotal)} />}
                {promoDiscount > 0 && <Row label={`Promo ${promo.code}`} value={`− ${inr(promoDiscount)}`} />}
                {rewardDiscount > 0 && <Row label="Free Sparkling Soda" value={`− ${inr(rewardDiscount)}`} />}
                <Row label="To pay at counter" value={inr(total)} bold />
              </div>
            )}
            {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}
            <button disabled={!cart.length || busy} onClick={() => placeOrder(false)} className="min-h-12 w-full rounded-2xl bg-[#C9532D] px-4 py-3 text-base font-black text-white transition hover:bg-[#B4482A] disabled:opacity-40">
              {busy ? 'Placing order…' : cart.length ? `Place order · ${inr(total)}` : 'Add a drink to order'}
            </button>
            <p className="text-center text-[11px] text-[#6B6259]">Pay by cash or UPI at the counter after you place the order</p>
          </div>
        </div>
      </aside>

      {sheet && <CustomiseSheet item={sheet.item} cat={sheet.cat} addons={sheet.cat.addons ? addons : []} onClose={() => setSheet(null)}
        onAdd={(size, ids, sugar, ice, n) => { for (let i = 0; i < n; i += 1) addToCart(sheet.item, size, ids, sugar, ice); setSheet(null); }} />}
      {toast && <div className="anim-pop fixed inset-x-4 top-[calc(var(--hdr,0px)+0.5rem)] z-50 mx-auto max-w-sm rounded-xl bg-[#1F3B2C] px-4 py-3 text-center text-sm font-bold text-[#FBF5EA] shadow-xl">{toast}</div>}
      {showLoyalty && <LoyaltyModal onClose={() => setShowLoyalty(false)} onDone={(c) => { setCustomer(c); setShowLoyalty(false); setError(''); if (nudge && cart.length) placeOrder(true, c); }}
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

// − 2 + counter: on the drink card (dark) and in the cart (light)
const Stepper = ({ qty, onInc, onDec, light, max, disabled }) => (
  <div className={`flex h-10 shrink-0 items-center rounded-xl shadow-sm ${light ? 'border border-[#F2DED5] bg-white text-[#1F3B2C]' : 'bg-[#1F3B2C] text-[#FBF5EA]'}`}>
    <button onClick={onDec} disabled={disabled} aria-label="Remove one" className="flex h-10 w-9 items-center justify-center disabled:opacity-30"><Minus className="h-4 w-4" /></button>
    <span className="min-w-5 text-center text-sm font-black">{qty}</span>
    <button onClick={onInc} disabled={max || disabled} aria-label="Add one more" className="flex h-10 w-9 items-center justify-center disabled:opacity-30"><Plus className="h-4 w-4" /></button>
  </div>
);

// One drink in the menu list — details left, photo with ADD / − n + right (Swiggy style)
function ItemRow({ item, cat, best, boba, qty, onAdd, onInc, onDec }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`flex gap-3 border-b border-[#F2DED5] py-4 ${item.sold_out ? 'opacity-55' : ''}`}>
      <div className="min-w-0 flex-1">
        {best && !item.sold_out && <p className="mb-0.5 text-[11px] font-black text-[#C9532D]">🔥 Bestseller</p>}
        <h3 className="text-base font-extrabold leading-snug">{item.name}</h3>
        <p className="mt-0.5 text-sm font-bold">{inr(item.price_r)}{item.price_l != null && <span className="font-semibold text-[#6B6259]"> · Large {inr(item.price_l)}</span>}</p>
        {item.descr && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#6B6259]">{item.descr}</p>}
        {!item.sold_out && boba.length > 0 && (
          <button onClick={onAdd} className="mt-1.5 min-h-8 rounded-full bg-[#E6F2EC] px-2.5 text-[11px] font-bold text-[#1F8A4C]">
            + Add {boba.map((a) => a.name.replace(' Boba', '')).join(' / ')} Boba · {inr(Math.min(...boba.map((a) => Number(a.price_r))))}
          </button>
        )}
      </div>
      <div className="relative w-[104px] shrink-0 pb-8">
        <div className="flex h-[96px] w-[104px] items-center justify-center overflow-hidden rounded-2xl text-4xl" style={{ background: cat.color }}>
          {!broken
            ? <img src={photoOf(item)} alt={item.name} loading="lazy" width="104" height="96" className="h-full w-full object-cover" onError={() => setBroken(true)} />
            : cat.emoji}
        </div>
        <div className="absolute inset-x-1.5 bottom-3.5">
          {item.sold_out
            ? <span className="block rounded-xl border border-[#F2DED5] bg-white py-2 text-center text-xs font-black text-[#6B6259]">Sold out</span>
            : qty > 0
              ? <Stepper qty={qty} onInc={onInc} onDec={onDec} max={qty >= 20} />
              : <button onClick={onAdd} className="h-10 w-full rounded-xl border border-[#F2DED5] bg-white text-sm font-black tracking-wide text-[#1F8A4C] shadow-md hover:bg-[#F2FBF5]">ADD</button>}
        </div>
        {!item.sold_out && <p className="absolute inset-x-0 -bottom-0.5 text-center text-[10px] text-[#6B6259]">Customisable</p>}
      </div>
    </div>
  );
}

// option row / group used in the customise sheet
const Opt = ({ on, onClick, children, disabled }) => (
  <button type="button" disabled={disabled} onClick={onClick}
    className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm font-bold transition disabled:opacity-40 ${on ? 'border-[#1F3B2C] bg-[#1F3B2C]/5' : 'border-[#F2DED5] bg-white'}`}>
    {children}
    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#1F3B2C] bg-[#1F3B2C] text-white' : 'border-[#C9BBAE]'}`}>{on && <Check className="h-3 w-3" />}</span>
  </button>
);
const Group = ({ title, hint, children }) => (
  <div className="rounded-2xl bg-[#FFFDF8] p-3">
    <p className="text-sm font-black">{title} {hint && <span className="text-xs font-bold text-[#6B6259]">· {hint}</span>}</p>
    <div className="mt-2 grid gap-1.5">{children}</div>
  </div>
);

// Bottom sheet: pick size, sugar, ice and boba, then add
function CustomiseSheet({ item, cat, addons, onClose, onAdd }) {
  const sizes = [['R', 'Regular', item.price_r], ['L', 'Large', item.price_l]].filter(([, , p]) => p != null);
  const [size, setSize] = useState('R');
  const [sugar, setSugar] = useState('100%');
  const [ice, setIce] = useState('Normal ice');
  const [ids, setIds] = useState([]);
  const [n, setN] = useState(1);
  useEffect(() => {
    const f = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', f); document.body.style.overflow = prev; };
  }, [onClose]);
  const unit = Number(size === 'L' ? item.price_l : item.price_r) + addonPrice(addons, ids);
  const toggle = (id) => setIds((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1F3B2C]/60 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label={`Customise ${item.name}`} onClick={(e) => e.stopPropagation()}
        className="anim-sheet flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-[#F4EBE1] sm:rounded-3xl">
        <div className="flex items-start gap-3 bg-[#FFFDF8] p-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl text-2xl" style={{ background: cat.color }}>
            <img src={photoOf(item)} alt="" className="h-full w-full object-cover" onError={(e) => { e.currentTarget.remove(); }} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B6259]">{cat.name}</p>
            <h3 className="text-lg font-black leading-tight">{item.name}</h3>
            {item.descr && <p className="text-xs text-[#6B6259]">{item.descr}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="-mr-1 rounded-full bg-[#F4EBE1] p-2"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {sizes.length > 1 && (
            <Group title="Size">
              {sizes.map(([k, label, p]) => <Opt key={k} on={size === k} onClick={() => setSize(k)}><span className="flex-1">{label}</span><span>{inr(p)}</span></Opt>)}
            </Group>
          )}
          {cat.sugar && (
            <Group title="Sugar level">
              <div className="grid grid-cols-5 gap-1.5">
                {SUGAR.map((s) => (
                  <button key={s} type="button" onClick={() => setSugar(s)} className={`min-h-11 rounded-xl border text-sm font-bold ${sugar === s ? 'border-[#1F3B2C] bg-[#1F3B2C] text-[#FBF5EA]' : 'border-[#F2DED5] bg-white'}`}>{s}</button>
                ))}
              </div>
            </Group>
          )}
          <Group title="Ice">
            <div className="grid grid-cols-3 gap-1.5">
              {ICE.map((s) => (
                <button key={s} type="button" onClick={() => setIce(s)} className={`min-h-11 rounded-xl border px-1 text-sm font-bold ${ice === s ? 'border-[#1F3B2C] bg-[#1F3B2C] text-[#FBF5EA]' : 'border-[#F2DED5] bg-white'}`}>{s}</button>
              ))}
            </div>
          </Group>
          {addons.length > 0 && (
            <Group title="Add boba" hint="optional">
              {addons.map((a) => (
                <Opt key={a.id} on={ids.includes(a.id)} disabled={a.sold_out} onClick={() => toggle(a.id)}>
                  <span className="flex-1">{a.name}{a.sold_out ? ' · sold out' : ''}</span><span>+ {inr(a.price_r)}</span>
                </Opt>
              ))}
            </Group>
          )}
        </div>
        <div className="flex items-center gap-3 border-t border-[#F2DED5] bg-[#FFFDF8] p-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <Stepper qty={n} light onDec={() => setN((x) => Math.max(1, x - 1))} onInc={() => setN((x) => Math.min(20, x + 1))} max={n >= 20} />
          <button onClick={() => onAdd(size, ids, cat.sugar ? sugar : '', ice, n)} className="min-h-12 flex-1 rounded-2xl bg-[#1F3B2C] px-4 text-base font-black text-[#FBF5EA]">
            Add item · {inr(unit * n)}
          </button>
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
function OrderTracker({ id, onGone }) {
  const gone = useRef(onGone);
  gone.current = onGone;
  const [o, setO] = useState(null);
  const [lost, setLost] = useState(false);
  const last = useRef(null);
  useEffect(() => {
    let done = false;
    const title = document.title;
    const load = () => supabase.rpc('order_status', { p_id: id }).then(({ data, error: e }) => {
      setLost(!!e);
      if (!data) { if (!e) gone.current?.(); return; }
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

// "Notify me when it's ready" + optional offers — asked after the order, never before
function NotifyBox({ orderId, phone }) {
  const [state, setState] = useState(() => (store.get('pp_push_order') === orderId ? 'on' : ''));
  const sup = pushSupport();
  if (sup === 'no' || pushBlocked()) return null;
  const on = async () => {
    setState('…');
    try { await enablePush({ orderId, phone, offers: true }); store.set('pp_push_order', orderId); store.set('pp_offers_on', true); setState('on'); } catch (e) { setState(e.message); }
  };
  if (state === 'on') return <p className="mt-4 rounded-xl bg-[#E6F2EC] p-3 text-sm font-bold">🔔 We'll notify you when your drink is ready.</p>;
  return (
    <div className="mt-4 rounded-2xl border border-[#F2DED5] bg-[#FFFDF8] p-3 text-left">
      <button onClick={on} disabled={state === '…'} className={`${cls.btn} min-h-11 w-full`}>{state === '…' ? 'Turning on…' : '🔔 Notify me when it\'s ready'}</button>
      <p className="mt-1.5 text-center text-[11px] text-[#6B6259]">You'll also get our occasional offers · switch off any time at the bottom of the menu</p>
      {sup === 'ios-home' && <p className="mt-1 text-[11px] text-[#6B6259]">iPhone: tap Share ⬆️ → “Add to Home Screen”, open Pop &amp; Pour from there, then tap the button.</p>}
      {state && state !== '…' && <p className="mt-1 text-xs font-bold text-[#C0392B]">{state}</p>}
    </div>
  );
}

// Pinned on the menu: your last order's number and status, until it is collected or cancelled
function ActiveOrder({ order, onOpen, onDone }) {
  const [st, setSt] = useState(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    let stop = false;
    const load = () => supabase.rpc('order_status', { p_id: order.id }).then(({ data, error: e }) => {
      if (stop) return;
      if (!data) { if (!e) done.current(); return; } // order no longer exists
      if (['completed', 'cancelled'].includes(data.status)) done.current(); else setSt(data.status);
    });
    load();
    const t = setInterval(load, 8000);
    return () => { stop = true; clearInterval(t); };
  }, [order.id]);
  const label = { new: 'Pay at the counter', preparing: 'Being made', ready: 'READY — collect now 🔔' }[st] || 'Checking…';
  return (
    <button onClick={onOpen} className={`mb-3 flex min-h-12 w-full items-center justify-between rounded-2xl px-4 py-2 text-left text-sm font-black shadow-sm ${st === 'ready' ? 'bg-[#1F8A4C] text-white' : 'bg-[#FCEBD2]'}`}>
      <span>Order #{order.no} · {label}</span><ChevronRight className="h-5 w-5" />
    </button>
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
      <div onClick={(e) => e.stopPropagation()} className={`${cls.card} anim-pop flex max-h-[85dvh] w-full max-w-md flex-col p-5`}>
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
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className={`${cls.card} anim-pop max-h-[92dvh] w-full max-w-sm space-y-4 overflow-y-auto p-6`}>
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
        <button type="submit" disabled={busy} className={`${cls.btn} w-full`}>{busy ? 'Please wait…' : `${isNew ? 'Join' : 'Continue'}${onSkip ? ' & place order' : ''}`}</button>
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
