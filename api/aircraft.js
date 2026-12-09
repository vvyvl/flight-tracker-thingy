import { guard, reply, upstream } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res)) return;
  const hex = String(req.query.hex || '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return reply(res, 400, { error: 'invalid_hex' });
  try {
    const r = await upstream('https://api.adsbdb.com/v0/aircraft/' + hex.toLowerCase());
    if (r.status !== 200 && r.status !== 404) return reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=30');
    const a = r.json?.response?.aircraft;
    if (a) for (const k of ['url_photo', 'url_photo_thumbnail']) if (a[k] && !/^https:\/\//.test(a[k])) a[k] = null;
    reply(res, 200, r.json || {}, 'public, s-maxage=86400, stale-while-revalidate=604800');
  } catch {
    reply(res, 502, { error: 'upstream_unavailable' }, 'public, s-maxage=30');
  }
}
