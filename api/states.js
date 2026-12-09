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

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  try {
    const t = await token();
    const r = await upstream('https://opensky-network.org/api/states/all?extended=1', {
      headers: t ? { authorization: 'Bearer ' + t } : {}, max: 40_000_000, ms: 9000,
    });
    if (r.status === 429) {
      res.setHeader('X-Rate-Limit-Retry-After-Seconds', String(Math.min(Math.max(+r.retry || 120, 30), 600)));
      return reply(res, 429, { error: 'rate_limited' }, 'public, s-maxage=30');
    }
    if (r.status !== 200 || !r.json || !Array.isArray(r.json.states)) {
      return reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=10');
    }
    // Slim the payload (Vercel caps responses at 4.5 MB): [hex, callsign, country, lon, lat, alt_m, v_ms, hdg, vrate, category]
    const f = [];
    for (const s of r.json.states) {
      if (s[8] || s[5] == null || s[6] == null) continue; // skip on-ground / no position
      f.push([s[0], String(s[1] || '').trim().slice(0, 8), String(s[2] || '').slice(0, 40),
        +s[5].toFixed(3), +s[6].toFixed(3), Math.round(s[13] ?? s[7] ?? 0), Math.round(s[9] || 0),
        Math.round(s[10] || 0), +(+(s[11] || 0)).toFixed(1), s[17] ?? 0]);
    }
    // CDN-cached: all visitors share one upstream call per ~30 s.
    reply(res, 200, { t: r.json.time, f }, 'public, s-maxage=30, stale-while-revalidate=120');
  } catch {
    reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=10');
  }
}
