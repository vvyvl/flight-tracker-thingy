// Shared helpers for the serverless proxies. Files starting with "_" are not exposed as routes.
const UA = 'SkylineFlightTracker/1.0';

/** GET/HEAD only. Returns false (and responds) for anything else. */
export function guard(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).json({ error: 'method_not_allowed' });
    return false;
  }
  return true;
}

export function reply(res, status, body, cache = 'no-store') {
  res.setHeader('Cache-Control', cache);
  res.status(status).json(body);
}

/** Fetch JSON from a fixed upstream host with a timeout, size cap and no redirects. */
export async function upstream(url, { headers = {}, max = 2_000_000, ms = 8000 } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, {
      headers: { 'user-agent': UA, accept: 'application/json', ...headers },
      signal: ac.signal,
      redirect: 'error',
    });
    const text = await r.text();
    if (text.length > max) throw new Error('too_large');
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON upstream body */ }
    return { status: r.status, json, retry: r.headers.get('x-rate-limit-retry-after-seconds') };
  } finally {
    clearTimeout(timer);
  }
}
