-- v8 (Dec 2026) — safe to re-run. Run once in Supabase → SQL Editor.
--  · barista and owner choose which drinks show "🔥 Bestseller" (if none is chosen, the site shows the top sellers automatically)
--  · Peach Pop goes back to the Pop & Pour branded cup photo (the uploaded photo is no longer used)

alter table menu_items add column if not exists bestseller boolean not null default false;

create or replace function set_bestseller(p_id text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if staff_role() is null then raise exception 'Not authorised — please log in again'; end if;
  update menu_items set bestseller = coalesce(p_on, false) where id = p_id and cat <> 'addon';
  if not found then raise exception 'Item not found'; end if;
end $$;
revoke execute on function set_bestseller(text, boolean) from public, anon;
grant execute on function set_bestseller(text, boolean) to authenticated;

update menu_items set photo_url = null where id = 'sp0' and photo_url like '%/storage/v1/object/public/menu/%';

-- Fun, true-to-recipe descriptions (only changed where the drink still has the same name)
update menu_items m set descr = v.d from (values
 ('sp0','Peach Pop','Sunny peach syrup, chilled soda and lots of ice — summer in a cup'),
 ('sp1','Kiwi Cooler','Zingy kiwi syrup over ice-cold soda — sweet, tangy and super fresh'),
 ('sp2','Cherry Lime','Juicy cherry meets a squeeze of lime, topped with fizzy soda'),
 ('sp3','Berry Bloom','A burst of mixed berries over sparkling soda — sweet, bright, bubbly'),
 ('sp4','Blue Punch','Ocean-blue, alcohol-free curaçao-style syrup with fizz — the coolest-looking drink here'),
 ('sp5','Pineapple Chilli Twist','Tropical pineapple with a cheeky hint of chilli and fizzy soda'),
 ('sp6','Berry Blast','Strawberry and berry mix with sparkling soda — a pink, fizzy treat'),
 ('po0','Peach Pop','Peach soda loaded with popping boba — little bursts of juice in every sip'),
 ('po1','Kiwi Cooler','Tangy kiwi soda with popping boba that bursts as you sip'),
 ('po2','Cherry Lime','Cherry-lime fizz with juicy popping boba pearls'),
 ('po3','Berry Bloom','Mixed-berry fizz with popping boba bursting in every sip'),
 ('po4','Blue Punch','Bright blue fizz with popping boba — fun to look at, more fun to drink'),
 ('po5','Pineapple Chilli Twist','Pineapple, a hint of chilli and soda, with popping boba surprises'),
 ('po6','Berry Blast','Strawberry-berry fizz with popping boba bursts'),
 ('mt0','Taro Milk Tea','Creamy, nutty taro with milk — soft purple and super smooth'),
 ('mt1','Thai Milk Tea','Bold Thai tea with milk — rich, sweet and that famous orange colour'),
 ('mt2','Tiramisu Milk Tea','Dessert in a cup: tiramisu flavour with creamy milk'),
 ('mt3','Chocolate Milk Tea','Rich chocolate with milk — creamy and comforting'),
 ('mt4','Strawberry Milk Tea','Sweet strawberry and milk — pink, creamy and dreamy'),
 ('mt5','Mango Milk Tea','Mango and milk — a creamy, tropical favourite'),
 ('mt6','Iced Coffee','Coffee and milk over ice — smooth, cool and wide awake'),
 ('mb0','Taro Boba','Creamy taro milk with soft, chewy boba pearls'),
 ('mb1','Thai Tea Boba','Bold Thai milk tea with chewy boba waiting at the bottom'),
 ('mb2','Tiramisu Boba','Tiramisu milk with chewy boba — dessert you can sip'),
 ('mb3','Chocolate Boba','Chocolate milk with chewy boba pearls — a chocolate lover''s pick'),
 ('mb4','Strawberry Boba','Strawberry milk with chewy boba — sweet, pink and fun'),
 ('mb5','Mango Boba','Mango milk with chewy boba — tropical and creamy'),
 ('mb6','Coffee Boba','Coffee and milk with chewy boba — your caffeine fix, with a chew'),
 ('ma0','Matcha','Premium matcha with milk — earthy, creamy and calm'),
 ('ma1','Mango Matcha','Matcha with sweet mango and milk — green meets sunshine'),
 ('ma2','Strawberry Matcha','Matcha with strawberry and milk — as pretty as it tastes'),
 ('sf0','Lemon Mint Soda','Fresh lemon and mint with fizzy soda — no added sugar, all refreshment'),
 ('sf1','Iced Americano','Black coffee over ice — bold and clean, no added sugar'),
 ('sf2','Espresso Soda','Espresso topped with sparkling soda — fizzy coffee, no added sugar'),
 ('sf3','Iced Coffee','Coffee and milk over ice — smooth and cool, no added sugar'),
 ('sf4','Dark Mocha Latte','Coffee and chocolate with milk — dark, smooth, no added sugar'),
 ('sf5','Matcha Latte','Matcha with milk — calm and creamy, no added sugar')
) as v(id, name, d)
where m.id = v.id and m.name = v.name;
