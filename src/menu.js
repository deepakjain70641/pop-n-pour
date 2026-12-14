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

// Pop & Pour branded-cup photo for each drink (public/drinks). A photo the owner uploads in Management wins.
const CUPS = [
  [/strawberry matcha/, 'straw_matcha'], [/mango matcha/, 'matcha_mango'], [/matcha/, 'matcha'],
  [/peach/, 'peach'], [/kiwi/, 'kiwi'], [/cherry/, 'cherry'], [/strawberry (milk|boba)/, 'strawberry'], [/berry/, 'berry'], [/blue/, 'blue'], [/pineapple/, 'pineapple'], [/lemon/, 'lemon'],
  [/taro/, 'taro'], [/thai/, 'thai'], [/tiramisu/, 'tiramisu'], [/choc|mocha/, 'choco'], [/mango/, 'mango'],
  [/americano|espresso/, 'mocha'], [/coffee/, 'coffee'],
];
const SODA = new Set(['peach', 'kiwi', 'cherry', 'blue', 'pineapple', 'lemon', 'berry']);
const MILK = new Set(['taro', 'thai', 'strawberry', 'mango', 'choco', 'tiramisu']);
const CAT_CUP = { sparkling: 'peach', popping: 'peach', milktea: 'taro', boba: 'taro', matcha: 'matcha', sugarfree: 'lemon' };
export const photoOf = (item) => {
  if (item.photo_url && item.photo_url.includes('/storage/')) return item.photo_url;
  const n = (item.name || '').toLowerCase();
  const hit = CUPS.find(([re]) => re.test(n));
  const cup = hit ? hit[1] : CAT_CUP[item.cat] || 'peach';
  // Sparkling and no-sugar sodas have no boba: use the plain-soda version of the cup
  if (SODA.has(cup) && !['popping', 'milktea', 'boba'].includes(item.cat)) return `/drinks/soda_${cup}.jpg`;
  if (item.cat === 'milktea' && MILK.has(cup)) return `/drinks/milk_${cup}.jpg`; // Milk Tea is served without boba
  return `/drinks/${cup}.jpg`;
};
