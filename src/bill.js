import { supabase } from './supabase';
import { optsText } from './menu';

// Shop details printed on every bill
export const SHOP = {
  name: 'POP & POUR',
  address: ['Shop No. 20, Balaji Angan, Service Road,', 'Sector 3, Belpada, Kharghar,', 'Navi Mumbai - 410210, Maharashtra'],
  phone: '98922 45514',
};

const rs = (n) => `Rs. ${(Number(n) || 0).toFixed(2)}`; // the PDF's built-in font has no ₹ sign
const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

// Builds the 80 mm receipt; jsPDF is loaded only when a bill is asked for.
export function buildBill(jsPDF, b, H = 0) {
  const W = 80, M = 5;
  const doc = new jsPDF({ unit: 'mm', format: [W, H || 400] });
  let y = 10;
  const text = (t, x, opts = {}) => doc.text(String(t), x, y, opts);
  const font = (size, bold) => doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size);
  const center = (t, size, bold) => { font(size, bold); text(t, W / 2, { align: 'center' }); y += size * 0.42 + 0.8; };
  const row = (l, r, size = 8.5, bold = false) => { font(size, bold); text(l, M); text(r, W - M, { align: 'right' }); y += size * 0.42 + 1.4; };
  const rule = () => { doc.setLineDashPattern([0.8, 0.8], 0).setLineWidth(0.2).line(M, y - 1.5, W - M, y - 1.5); y += 2.5; };

  center(SHOP.name, 15, true);
  SHOP.address.forEach((l) => center(l, 7.5));
  center(`Ph: ${SHOP.phone}`, 7.5);
  y += 1.5; rule();
  center('BILL', 10, true); y += 0.5;
  row(`Bill No: ${b.order_no}`, when(b.created_at), 8);
  if (b.customer_name) row(`Name: ${b.customer_name}`.slice(0, 30), b.phone_last4 ? `Mob: xxxxxx${b.phone_last4}` : '', 8);
  rule();
  row('Item', 'Amount', 8.5, true);
  b.items.forEach((it) => {
    font(8.5, true);
    const name = doc.splitTextToSize(`${it.qty} x ${it.name}${it.size === 'L' ? ' (L)' : ''}`, 50);
    text(name, M); font(8.5); text(rs(it.line_total), W - M, { align: 'right' });
    y += name.length * 3.8;
    const detail = [optsText(it), `@ ${rs(Number(it.line_total) / it.qty)}`].filter(Boolean).join(' · ');
    font(6.8); const d = doc.splitTextToSize(detail, W - 2 * M); text(d, M); y += d.length * 3 + 1.2;
  });
  rule();
  row('Subtotal', rs(b.subtotal));
  const other = Number(b.discount) - Number(b.promo_discount) - Number(b.reward_discount) - Number(b.birthday_discount);
  if (Number(b.promo_discount) > 0) row(`Promo ${b.promo_code || ''}`, `- ${rs(b.promo_discount)}`);
  if (Number(b.reward_discount) > 0) row('Free Sparkling Soda (stamps)', `- ${rs(b.reward_discount)}`);
  if (Number(b.birthday_discount) > 0) row('Birthday treat', `- ${rs(b.birthday_discount)}`);
  if (other > 0.005) row('Discount', `- ${rs(other)}`);
  rule();
  row('TOTAL', rs(b.total), 11, true);
  row(b.paid_at ? 'PAID' : 'NOT PAID', b.paid_at ? when(b.paid_at) : '', 8, true);
  if (b.status === 'cancelled') row('ORDER CANCELLED', '', 8, true);
  y += 3;
  center('Thank you! Sip happy · Stay happy', 8);
  return H ? doc : buildBill(jsPDF, b, Math.ceil(y + 6)); // 2nd pass: page exactly as long as the bill
}

export async function downloadBill(orderId) {
  const [{ jsPDF }, { data, error }] = await Promise.all([import('jspdf'), supabase.rpc('order_bill', { p_id: orderId })]);
  if (error || !data) throw new Error(error?.message || 'Bill not found');
  buildBill(jsPDF, data).save(`PopAndPour-Bill-${data.order_no}.pdf`);
}
