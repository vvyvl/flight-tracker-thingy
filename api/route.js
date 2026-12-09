import { guard, reply, upstream } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  const cs = String(req.query.callsign || '').toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(cs)) return reply(res, 400, { error: 'invalid_callsign' });
  try {
    const r = await upstream('https://api.adsbdb.com/v0/callsign/' + encodeURIComponent(cs));
    if (r.status !== 200 && r.status !== 404) return reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=30');
    reply(res, 200, r.json || {}, 'public, s-maxage=3600, stale-while-revalidate=86400');
  } catch {
    reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=30');
  }
}
