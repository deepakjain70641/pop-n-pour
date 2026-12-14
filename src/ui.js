const TZ = 'Asia/Kolkata';

export const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
export const fmtDate = (iso, opts = { day: 'numeric', month: 'short' }) => new Date(iso).toLocaleDateString('en-IN', { ...opts, timeZone: TZ });
export const istDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d); // YYYY-MM-DD in India time
export const istHour = (iso) => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ }).format(new Date(iso)));
export const minsAgo = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));

// Indian mobile: accepts pasted "+91 98xxx xxxxx" or "098xxxxxxxx", keeps the 10 digits
export const normPhone = (v) => {
  const d = String(v).replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d.slice(0, 10);
};
export const validPhone = (p) => /^[6-9]\d{9}$/.test(p);

// localStorage that never throws (private mode, storage full)
export const store = {
  get: (k, fallback = null) => { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

// One shared audio engine, unlocked by the first tap (browsers block sound before that)
let audio;
export const unlockAudio = () => {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { /* no audio */ }
};
export const audioReady = () => !!audio && audio.state === 'running';
export function chime() {
  unlockAudio();
  if (!audio) return;
  try {
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(659.25, t);
    osc.frequency.setValueAtTime(880, t + 0.15);
    gain.gain.setValueAtTime(0.3, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    osc.connect(gain); gain.connect(audio.destination);
    osc.start(t); osc.stop(t + 0.4);
  } catch { /* audio blocked */ }
}

export const cls = {
  card: 'bg-[#FFFDF8] border border-[#F2DED5] rounded-2xl shadow-sm',
  btn: 'bg-[#1F3B2C] text-[#FBF5EA] hover:bg-[#2C5340] disabled:opacity-40 rounded-xl px-4 py-2.5 text-sm font-bold transition',
  btnCoral: 'bg-[#E8744F] text-white hover:bg-[#D4623F] disabled:opacity-40 rounded-xl px-4 py-2.5 text-sm font-bold transition',
  btnGhost: 'bg-[#FADCDF] text-[#1F3B2C] hover:bg-[#F5C9CE] disabled:opacity-40 rounded-xl px-3 py-2 text-xs font-bold transition',
  input: 'w-full rounded-xl border border-[#F2DED5] bg-white px-3 py-2.5 text-sm text-[#1F3B2C] outline-none focus:border-[#E8744F]',
  label: 'block text-xs font-bold uppercase tracking-wider text-[#6B6259] mb-1',
  h2: 'font-serif text-2xl font-bold text-[#1F3B2C]',
  chip: 'rounded-full px-2.5 py-1 text-[11px] font-bold transition',
};
