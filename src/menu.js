// Drinks and prices live in Supabase (table menu_items) — edit them in Management → Menu.
// This file only holds the series (categories), the drink options and the reward rule.
export const REWARD = { stamps: 8, label: 'a free Sparkling Soda' }; // also fixed in supabase-v4.sql (place_order / set_order_status)

export const SUGAR = ['100%', '75%', '50%', '25%', '0%'];
export const ICE = ['Normal ice', 'Less ice', 'No ice'];

// addons / sugar must match place_order in supabase-v4.sql
export const CATEGORIES = [
  { id: 'sparkling', name: 'Sparkling Soda', note: 'Without boba', addons: true, sugar: false, color: '#FADCDF', emoji: '🫧' },
  { id: 'popping', name: 'Popping Soda', note: 'With popping boba', addons: false, sugar: false, color: '#FCEBD2', emoji: '🍹' },
  { id: 'milktea', name: 'Milk Tea', note: 'Without boba', addons: true, sugar: true, color: '#EADBCB', emoji: '🧋' },
  { id: 'boba', name: 'Milk Boba', note: 'With chewy boba', addons: false, sugar: true, color: '#E6D9F1', emoji: '🟤' },
  { id: 'matcha', name: 'Matcha', note: 'Without boba', addons: true, sugar: true, color: '#DCEBD3', emoji: '🍵' },
  { id: 'sugarfree', name: 'No Added Sugar', note: 'Sugar-free powder · without boba', addons: true, sugar: false, color: '#E6F2EC', emoji: '🌿' },
];

export const catOf = (id) => CATEGORIES.find((c) => c.id === id) || { id, name: id, color: '#F4EBE1', addons: false, sugar: false };
export const catName = (id) => catOf(id).name;
export const addonsOf = (rows) => rows.filter((r) => r.cat === 'addon');
export const itemsOf = (rows, catId) => rows.filter((r) => r.cat === catId);

// "Less sugar 50% · No ice · + Chewy Boba" — shown on cart, barista card and bill
export const optsText = (it) => [it.sugar && it.sugar !== '100%' ? `Sugar ${it.sugar}` : '', it.ice && it.ice !== 'Normal ice' ? it.ice : '',
  it.addons?.length ? `+ ${it.addons.join(', ')}` : ''].filter(Boolean).join(' · ');
