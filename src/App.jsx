import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ChefHat, BarChart3, LogOut, Lock, KeyRound } from 'lucide-react';
import { supabase } from './supabase';
import { cls, unlockAudio } from './ui';
import CustomerKiosk from './components/CustomerKiosk';
const BaristaKDS = lazy(() => import('./components/BaristaKDS')); // staff screens load only when opened
const ManagementMIS = lazy(() => import('./components/ManagementMIS'));

const ACCESS = { barista: ['barista'], owner: ['barista', 'owner'] };
const allowed = (role, target) => !!role && (ACCESS[role] || []).includes(target);

// The server decides the role (barista login expires daily; owner needs 2FA if switched on)
async function fetchStaff(session) {
  if (!session) return null;
  const { data } = await supabase.rpc('staff_role');
  return data ? { role: data, email: session.user.email } : null;
}

export default function App() {
  const [view, setView] = useState('kiosk');
  const [staff, setStaff] = useState(null);
  const [loginFor, setLoginFor] = useState(null);
  const hdr = useRef(null);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => document.documentElement.style.setProperty('--hdr', `${e.target.offsetHeight}px`));
    ro.observe(hdr.current);
    window.addEventListener('pointerdown', unlockAudio); // sound needs one tap after the page opens
    return () => { ro.disconnect(); window.removeEventListener('pointerdown', unlockAudio); };
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => setStaff(await fetchStaff(data.session)));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => { if (!session) setStaff(null); });
    return () => sub.subscription.unsubscribe();
  }, []);

  const go = (target) => (target === 'kiosk' || allowed(staff?.role, target) ? setView(target) : setLoginFor(target));
  const logout = async () => { await supabase.auth.signOut(); setStaff(null); setView('kiosk'); };
  const expired = () => { setStaff(null); setView('kiosk'); setLoginFor('barista'); };
  const current = view === 'kiosk' || allowed(staff?.role, view) ? view : 'kiosk';

  const tab = (id, label, Icon) => (
    <button key={id} onClick={() => go(id)}
      aria-label={label} className={`flex min-h-9 items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:px-3 font-bold transition ${current === id ? 'bg-[#1F3B2C] text-[#FBF5EA]' : 'text-[#1F3B2C] hover:bg-[#FADCDF]'}`}>
      {Icon && <Icon className="h-4 w-4" />}<span className={Icon ? 'hidden sm:inline' : ''}>{label}</span>
    </button>
  );

  return (
    <div className="min-h-screen bg-[#FBF5EA] text-[#1F3B2C]">
      <header ref={hdr} style={{ paddingTop: 'env(safe-area-inset-top)' }} className="sticky top-0 z-40 border-b border-[#F2DED5] bg-[#FBF5EA]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-3">
          <button onClick={() => go('kiosk')} className="flex items-center gap-3 text-left">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FADCDF] font-serif text-base font-black sm:h-11 sm:w-11 sm:text-lg">P&amp;p</div>
            <div>
              <h1 className="whitespace-nowrap font-serif text-lg font-black leading-none sm:text-2xl">Pop <span className="text-[#E8744F]">&amp;</span> Pour</h1>
              <p className="hidden text-[10px] font-bold uppercase tracking-[0.25em] text-[#6B6259] sm:block">Sip happy · Stay happy ♡</p>
            </div>
          </button>
          <div className="flex shrink-0 items-center gap-0.5 rounded-2xl sm:gap-1 border border-[#F2DED5] bg-[#FFFDF8] p-1">
            {tab('kiosk', '🥤 Order')}
            {tab('barista', 'Barista', ChefHat)}
            {tab('owner', 'Management', BarChart3)}
            {staff && (
              <button onClick={logout} title={`Sign out ${staff.email || staff.role}`} aria-label="Sign out" className="flex min-h-9 items-center rounded-xl bg-[#FADCDF] px-2.5 hover:bg-[#F5C9CE]">
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-3 pb-24 md:p-6">
        <Suspense fallback={<p className="p-6 text-center text-sm font-bold text-[#6B6259]">Loading…</p>}>
          {current === 'kiosk' && <CustomerKiosk />}
          {current === 'barista' && <BaristaKDS onExpired={expired} />}
          {current === 'owner' && <ManagementMIS />}
        </Suspense>
      </main>
      {loginFor === 'owner' && <OwnerLogin onClose={() => setLoginFor(null)} onSuccess={(s) => { setStaff(s); setView('owner'); setLoginFor(null); }} />}
      {loginFor === 'barista' && <BaristaPinLogin onClose={() => setLoginFor(null)} onSuccess={(s) => { setStaff(s); setView('barista'); setLoginFor(null); }} />}
    </div>
  );
}

function Modal({ title, Icon, onClose, onSubmit, busy, error, children, submitLabel }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F3B2C]/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className={`${cls.card} anim-pop w-full max-w-sm space-y-4 p-6`}>
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FADCDF]"><Icon className="h-5 w-5" /></div>
          <h3 className="font-serif text-xl font-bold">{title}</h3>
        </div>
        {children}
        {error && <p className="text-xs font-bold text-[#C0392B]">{error}</p>}
        <button type="submit" disabled={busy} className={`${cls.btn} w-full`}>{busy ? 'Please wait…' : submitLabel}</button>
        <button type="button" onClick={onClose} className="w-full text-xs font-bold text-[#6B6259]">Cancel</button>
      </form>
    </div>
  );
}

function OwnerLogin({ onClose, onSuccess }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const s = await fetchStaff(session);
    if (!s || s.role !== 'owner') { await supabase.auth.signOut(); setError('This account is not an owner account.'); setBusy(false); return; }
    onSuccess(s);
  };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    if (needCode) {
      const { data } = await supabase.auth.mfa.listFactors();
      const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: data?.totp?.[0]?.id, code });
      if (err) { setError('Wrong code — check the authenticator app'); setBusy(false); return; }
      return finish();
    }
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    if (err) { setError(err.message); setBusy(false); return; }
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') { setNeedCode(true); setBusy(false); return; }
    finish();
  };
  return (
    <Modal title="Management sign-in" Icon={Lock} onClose={onClose} onSubmit={submit} busy={busy} error={error} submitLabel={needCode ? 'Verify' : 'Sign in'}>
      {needCode ? (
        <div><label className={cls.label}>6-digit code from your authenticator app</label>
          <input inputMode="numeric" autoFocus maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className={`${cls.input} text-center text-2xl tracking-[0.4em]`} /></div>
      ) : (
        <>
          <div><label className={cls.label}>Email</label><input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={cls.input} /></div>
          <div><label className={cls.label}>Password</label><input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={cls.input} /></div>
        </>
      )}
    </Modal>
  );
}

function BaristaPinLogin({ onClose, onSuccess }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    let { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      const { data, error: err } = await supabase.auth.signInAnonymously();
      if (err) { setError(err.message.includes('disabled') ? 'Enable "Anonymous sign-ins" in Supabase → Authentication.' : err.message); setBusy(false); return; }
      session = data.session;
    }
    const { data: result, error: err } = await supabase.rpc('claim_barista', { p_pin: pin });
    if (err || result !== 'ok') { setError(err?.message || result); setPin(''); setBusy(false); return; }
    onSuccess(await fetchStaff(session));
  };
  return (
    <Modal title="Barista PIN" Icon={KeyRound} onClose={onClose} onSubmit={submit} busy={busy} error={error} submitLabel="Open counter">
      <input type="password" inputMode="numeric" maxLength={6} minLength={6} required autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        className={`${cls.input} text-center text-2xl tracking-[0.5em]`} placeholder="••••••" />
    </Modal>
  );
}
