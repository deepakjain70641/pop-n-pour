# Pop & Pour — ordering site

Customer kiosk / phone ordering, barista screen and management for Pop & Pour, Kharghar.
React + Vite, Supabase (database & login), hosted on Netlify. All free plans.

## Run on this PC
`dev.bat` (or `npm install` once, then `npm run dev`). Needs a `.env` with:
```
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
```
`.env` is in GitHub on purpose: Netlify builds from GitHub and needs it. It holds only the public browser key, never the secret service key.

## Database (Supabase → SQL Editor), run in this order, once each
1. `supabase.sql` — tables
2. `supabase-v2.sql` — menu, sold-out, birthday
3. `supabase-v3.sql` — mobile login, live status
4. `supabase-v4.sql` — security, refunds, audit log, sugar/ice, ratings, bills, photos

All files are safe to re-run. Also in Supabase → Authentication: keep **Anonymous sign-ins** ON (barista PIN login uses it).

## After v4
- Management → Settings → **Staff PINs**: add a 6-digit PIN for each barista (the old shared PIN no longer works).
- Management → Settings → **Owner 2-step login**: turn on (free, Google Authenticator).

## Publish
Push to GitHub (`push-live.bat`) — Netlify builds and publishes automatically.
`public/_headers` adds the security headers on Netlify.
