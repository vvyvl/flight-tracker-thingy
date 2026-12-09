# Skyline – live 3D flight tracker

Aircraft on an interactive 3D globe with aircraft photos, routes, progress/ETA, trails, airport traffic boards, METAR and a weather-radar overlay. Static front end (`public/`) plus small serverless proxies (`api/`) that run on Vercel.

## Deploy
1. Push this folder to a GitHub repo.
2. In Vercel: **Add New → Project → import the repo**. No framework, build command or output directory needed (leave defaults).
3. Optional: add `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` (see `.env.example`) for higher OpenSky limits.

Local: `npm install && npx vercel dev`.

## Structure
- `public/` – `index.html`, `style.css`, `app.js`, `vendor/` (three.js, topojson, country outlines; no CDN at runtime)
- `api/states.js` – OpenSky proxy with automatic fallback to adsb.lol (no key; samples 40 regions of the world, so country names show as "Unknown"); slims the payload and CDN-caches it so all visitors share one upstream call
- `api/aircraft.js`, `api/route.js` – adsbdb.com lookups (photo, type, route)
- `api/metar.js` – airport weather report
- `vercel.json` – security headers and caching

## Security measures
- **Strict CSP**: `script-src 'self'`, `default-src 'none'`, no inline scripts/styles, no `eval`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`.
- **No third-party scripts at runtime**: libraries are bundled in `public/vendor` (pinned via `package-lock.json`), removing CDN supply-chain risk. Refresh with `npm run vendor`.
- **XSS**: every external string (callsigns, countries, operators, airports) is HTML-escaped before it reaches `innerHTML`; photo URLs must be `https:`; images use `referrerpolicy="no-referrer"`.
- **Headers**: HSTS (preload-ready), `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, locked-down `Permissions-Policy`, COOP/CORP `same-origin`.
- **API hardening**: GET/HEAD only; strict regex validation of every parameter; fixed upstream hosts (no user-controlled URLs, so no SSRF); upstream timeouts, size caps and `redirect: 'error'`; generic error bodies (no stack traces or upstream details); secrets only in server-side env vars.
- **Abuse protection**: responses are CDN-cached (`s-maxage`), so traffic spikes don't reach upstream APIs. For extra protection add a rate-limit rule in **Vercel → Firewall** (e.g. 60 requests/min per IP on `/api/*`) and turn on Attack Challenge Mode if you're ever attacked.
- **Repo hygiene**: `.env*` ignored; enable GitHub Dependabot and secret scanning.

## Data sources & terms
OpenSky Network (check their terms: free use is for research/non-commercial purposes), adsbdb.com, aviationweather.gov, RainViewer (keep their attribution if you publish it), Natural Earth via `world-atlas`. Be a good API citizen and keep the caching in place.
