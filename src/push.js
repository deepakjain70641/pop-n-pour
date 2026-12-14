// Phone notifications ("your drink is ready" + offers) — free Web Push through the Supabase function "push".
import { supabase } from './supabase';

const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;

// 'ok' | 'ios-home' (iPhone needs Add to Home Screen first) | 'no' (browser can't)
export function pushSupport() {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  return ios() && !standalone() ? 'ios-home' : 'no';
}
export const pushBlocked = () => 'Notification' in window && Notification.permission === 'denied';

const b64ToBytes = (s) => {
  const raw = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

// Ask permission (must be called from a tap), subscribe, and save on the server
export async function enablePush({ orderId = null, phone = null, offers = false } = {}) {
  if (pushSupport() !== 'ok') throw new Error(pushSupport() === 'ios-home' ? 'On iPhone: tap Share → Add to Home Screen, open Pop & Pour from there, then tap again.' : 'This browser cannot show notifications.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked — allow them for this site in your phone settings.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { data, error } = await supabase.functions.invoke('push', { body: { action: 'key' } });
    if (error || !data?.key) throw new Error('Could not turn on notifications — try again in a minute.');
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.key) });
  }
  const { error } = await supabase.rpc('save_push_sub', { p_sub: sub.toJSON(), p_order: orderId, p_phone: phone, p_offers: offers });
  if (error) throw new Error(error.message);
  return true;
}

// Staff: tell the phones of this order that the drink is ready (fire and forget)
export const notifyReady = (orderId) => supabase.functions.invoke('push', { body: { action: 'ready', order_id: orderId } }).catch(() => {});

// Customer: stop offers on this phone ("ready" alerts still work)
export async function stopOffers() {
  const reg = await navigator.serviceWorker?.getRegistration('/sw.js');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await supabase.rpc('stop_push_offers', { p_endpoint: sub.endpoint });
}
