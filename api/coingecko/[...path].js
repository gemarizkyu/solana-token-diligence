// Vercel Serverless Function: CoinGecko Analyst proxy.
//
// The CoinGecko Analyst API key lives ONLY as a server-side environment
// variable (COINGECKO_API_KEY) on the Vercel project. This function
// forwards allowlisted CoinGecko API paths to pro-api.coingecko.com with
// that key. The key is never sent to the browser and never appears in
// any response — the client only ever sees CoinGecko's own JSON.
//
// Only the endpoints the LongTail Lens app actually uses are allowed;
// anything else (or any non-GET request) is rejected. This is NOT an
// open proxy.

const PRO_HOST = 'https://pro-api.coingecko.com/api/v3';

const ALLOW = [
  /^\/search$/,
  /^\/coins\/[\w.-]+$/,
  /^\/coins\/[\w.-]+\/market_chart$/,
  /^\/coins\/markets$/,
  /^\/coins\/categories$/,
  /^\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  /^\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/pools$/,
  /^\/onchain\/networks\/solana\/tokens\/[1-9A-HJ-NP-Za-km-z]{32,44}\/ohlcv\/day$/,
];

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method not allowed' });
    return;
  }

  const key = process.env.COINGECKO_API_KEY;
  if (!key) {
    res.status(503).json({ error: 'CoinGecko proxy is not configured' });
    return;
  }

  const parts = req.query?.path;
  const path = '/' + (Array.isArray(parts) ? parts.join('/') : String(parts || ''));
  if (!ALLOW.some((re) => re.test(path))) {
    res.status(404).json({ error: 'unknown CoinGecko path' });
    return;
  }

  // Forward the query string, dropping the routing param and anything
  // that looks like an API key (keys travel in the header, never in a URL).
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query || {})) {
    if (k === 'path') continue;
    if (/api[_-]?key/i.test(k)) continue;
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, x));
    else qs.append(k, v);
  }
  const url = `${PRO_HOST}${path}${qs.toString() ? `?${qs.toString()}` : ''}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const upstream = await fetch(url, {
      headers: { Accept: 'application/json', 'x-cg-pro-api-key': key },
      signal: ctrl.signal,
    });
    const body = await upstream.text();
    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/json');
    res.send(body);
  } catch {
    res.status(502).json({ error: 'upstream CoinGecko request failed' });
  } finally {
    clearTimeout(timer);
  }
}
