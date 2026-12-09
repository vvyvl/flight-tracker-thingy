import { guard, reply, upstream } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  const id = String(req.query.id || '').toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(id)) return reply(res, 400, { error: 'invalid_airport' });
  try {
    const r = await upstream('https://aviationweather.gov/api/data/metar?format=json&ids=' + encodeURIComponent(id));
    const raw = Array.isArray(r.json) && r.json[0] && r.json[0].rawOb;
    reply(res, 200, raw ? [{ rawOb: String(raw).slice(0, 400) }] : [], 'public, s-maxage=300, stale-while-revalidate=900');
  } catch {
    reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=30');
  }
}
