import { guard, reply, upstream } from './_lib.js';

const AUTH = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
let tok = null; // cached OAuth token (per warm function instance)

// Optional: set OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET in Vercel to get higher rate limits.
async function token() {
  const id = process.env.OPENSKY_CLIENT_ID, secret = process.env.OPENSKY_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (tok && tok.exp > Date.now() + 30_000) return tok.v;
  try {
    const r = await fetch(AUTH, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    tok = { v: j.access_token, exp: Date.now() + (j.expires_in || 1800) * 1000 };
    return tok.v;
  } catch { return null; }
}

// Row format sent to the browser:
// [hex, callsign, country, lon, lat, alt_m, speed_m/s, heading, vrate_m/s, category]
async function openSky() {
  const t = await token();
  const r = await upstream('https://opensky-network.org/api/states/all?extended=1', {
    headers: t ? { authorization: 'Bearer ' + t } : {}, max: 40_000_000, ms: 9000,
  });
  if (r.status !== 200 || !Array.isArray(r.json?.states)) return null;
  const f = [];
  for (const s of r.json.states) {
    if (s[8] || s[5] == null || s[6] == null) continue; // on ground / no position
    f.push([s[0], String(s[1] || '').trim().slice(0, 8), String(s[2] || '').slice(0, 40),
      +s[5].toFixed(3), +s[6].toFixed(3), Math.round(s[13] ?? s[7] ?? 0), Math.round(s[9] || 0),
      Math.round(s[10] || 0), +(+(s[11] || 0)).toFixed(1), s[17] ?? 0]);
  }
  return f.length ? f : null;
}

// Fallback: adsb.lol (free, no key) only offers "everything within N nm of a point",
// so we sample busy regions of the world with 250 nm circles and merge the results.
const CENTERS = [[40,-75],[41,-88],[33,-97],[34,-118],[47,-122],[39,-105],[28,-82],[45,-75],[19,-99],[10,-75],[-23,-46],[-34,-58],[-12,-77],
  [51,0],[50,10],[45,5],[41,-4],[42,14],[56,13],[48,28],[41,29],[25,55],[30,31],[6,3],[-26,28],[-1,37],
  [28,77],[19,73],[13,100],[1,104],[22,114],[35,116],[31,121],[37,127],[35,139],[55,37],[55,83],[-34,151],[-37,145],[-37,175]];
const CAT = { A1: 2, A2: 3, A3: 4, A4: 5, A5: 6, A6: 7, A7: 8, B1: 9, B2: 10, B4: 12, B6: 14 };

async function adsbLol() {
  const seen = new Map(); let ok = 0, i = 0;
  const worker = async () => {
    while (i < CENTERS.length) {
      const [la, lo] = CENTERS[i++];
      try {
        const r = await upstream(`https://api.adsb.lol/v2/lat/${la}/lon/${lo}/dist/250`, { max: 6_000_000, ms: 6000 });
        if (r.status === 200 && Array.isArray(r.json?.ac)) {
          ok++;
          for (const a of r.json.ac) {
            if (/^[0-9a-f]{6}$/i.test(a.hex || '') && typeof a.lat === 'number' && typeof a.lon === 'number' && typeof a.alt_baro === 'number') seen.set(a.hex.toLowerCase(), a);
          }
        }
      } catch { /* skip this circle */ }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  if (!ok || !seen.size) return null;
  return [...seen.values()].map(a => [a.hex.toLowerCase(), String(a.flight || '').trim().slice(0, 8), 'Unknown',
    +a.lon.toFixed(3), +a.lat.toFixed(3), Math.round(a.alt_baro * 0.3048), Math.round((a.gs || 0) * 0.5144),
    Math.round(a.track || 0), +((a.baro_rate || 0) * 0.00508).toFixed(1), CAT[a.category] ?? 0]);
}

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  let f = null, src = 'opensky';
  try { f = await openSky(); } catch { /* fall through to backup */ }
  if (!f) {
    src = 'adsb.lol';
    try { f = await adsbLol(); } catch { /* both failed */ }
  }
  if (!f) return reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=10');
  // CDN-cached so all visitors share one upstream round of calls.
  reply(res, 200, { t: Math.floor(Date.now() / 1000), src, f }, `public, s-maxage=${src === 'opensky' ? 30 : 60}, stale-while-revalidate=120`);
}
