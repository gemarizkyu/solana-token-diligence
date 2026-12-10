
// Browser fetch throws 'Illegal invocation' when called unbound;
// bind once and use everywhere as the default implementation.
const defaultFetch = typeof fetch === 'function' ? fetch.bind(globalThis) : null;

// CoinGecko API client.
// Works fully WITHOUT a key on the public tier (api.coingecko.com).
// With a key (e.g. the complimentary hackathon Analyst key) it switches to
// pro-api.coingecko.com and unlocks pool detail, OHLCV and megafilter.
// Endpoints that 401 without a key degrade gracefully instead of failing
// the whole analysis — every call returns { ok, data, error, needsKey }.
//
// Docs: https://docs.coingecko.com/reference/introduction
// Attribution: data shown in the UI is attributed per the CoinGecko
// brand guide ("Powered by CoinGecko").

const PUBLIC_HOST = 'https://api.coingecko.com/api/v3';
const PRO_HOST = 'https://pro-api.coingecko.com/api/v3';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CoinGecko {
  constructor({ apiKey = '', proxyBase = '', fetchImpl = defaultFetch } = {}) {
    this.apiKey = (apiKey || '').trim();
    // Server-side proxy (e.g. the Vercel deployment's /api/coingecko):
    // the Analyst key lives on the server, so the browser sends no key
    // at all. A personal key, when given, takes precedence over the proxy.
    this.proxyBase = (proxyBase || '').replace(/\/$/, '');
    this.fetch = fetchImpl;
    this.viaProxy = !this.apiKey && Boolean(this.proxyBase);
    this.host = this.apiKey ? PRO_HOST : this.viaProxy ? this.proxyBase : PUBLIC_HOST;
    this.hasKey = Boolean(this.apiKey) || this.viaProxy;
    this._lastCall = 0;
  }

  // Gentle pacing: public tier is roughly 5-30 calls/min. Space calls out
  // and retry a 429 with backoff so a demo never dies on rate limits.
  async _get(path, { retries = 2 } = {}) {
    // Proxy mode: the path travels as ?path= (the server holds the key),
    // so the browser never sees an API URL with credentials.
    let url;
    if (this.viaProxy) {
      const [pathname, qs] = path.split('?');
      url = `${this.host}?path=${encodeURIComponent(pathname)}${qs ? `&${qs}` : ''}`;
    } else {
      url = `${this.host}${path}`;
    }
    for (let attempt = 0; attempt <= retries; attempt++) {
      const gap = Date.now() - this._lastCall;
      if (gap < 350) await sleep(350 - gap);
      this._lastCall = Date.now();
      let res;
      try {
        res = await this.fetch(url, {
          headers: {
            Accept: 'application/json',
            ...(this.apiKey ? { 'x-cg-pro-api-key': this.apiKey } : {}),
          },
        });
      } catch (e) {
        return { ok: false, data: null, error: `network: ${e.message}`, needsKey: false };
      }
      if (res.status === 429 && attempt < retries) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      let body = null;
      try { body = await res.json(); } catch { /* non-JSON body */ }
      if (!res.ok) {
        const needsKey = res.status === 401;
        const msg = body?.status?.error_message || body?.error || `HTTP ${res.status}`;
        return { ok: false, data: null, error: msg, needsKey };
      }
      return { ok: true, data: body, error: null, needsKey: false };
    }
    return { ok: false, data: null, error: 'rate limited after retries', needsKey: false };
  }

  // --- Onchain (GeckoTerminal) endpoints ---------------------------------
  // GET /onchain/networks/solana/tokens/{address}
  // Public tier: works. Returns price, mcap, fdv, 24h volume, supply.
  async tokenInfo(mint) {
    return this._get(`/onchain/networks/solana/tokens/${mint}`);
  }

  // GET /onchain/networks/solana/tokens/{address}/pools
  // NEEDS a key on the public host (401 without one). Returns pool detail:
  // dex, liquidity, volume, price changes, transactions.
  async tokenPools(mint) {
    return this._get(`/onchain/networks/solana/tokens/${mint}/pools?include=base_token,quote_token,dex`);
  }

  // GET /onchain/networks/solana/tokens/{address}/ohlcv/day
  // NEEDS a key. Returns [timestamp, open, high, low, close, volume] rows.
  async tokenOhlcv(mint, days = 30) {
    return this._get(`/onchain/networks/solana/tokens/${mint}/ohlcv/day?aggregate=1&limit=${days}`);
  }

  // --- Core CoinGecko endpoints (public tier) -----------------------------
  // GET /search?query= — resolve a ticker/name to a CoinGecko coin id.
  async search(query) {
    return this._get(`/search?query=${encodeURIComponent(query)}`);
  }

  // GET /coins/{id} — market data, categories, links, platforms.
  async coin(id) {
    return this._get(`/coins/${id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`);
  }

  // GET /coins/{id}/market_chart — price history for listed coins.
  async marketChart(id, days = 7) {
    return this._get(`/coins/${id}/market_chart?vs_currency=usd&days=${days}`);
  }

  // GET /coins/markets — same-category comparables by market cap.
  async marketsByCategory(category, perPage = 5) {
    return this._get(`/coins/markets?vs_currency=usd&category=${encodeURIComponent(category)}&order=market_cap_desc&per_page=${perPage}&page=1&sparkline=false&price_change_percentage=24h`);
  }

  // GET /coins/categories — category list (used to validate a category id).
  async categories() {
    return this._get('/coins/categories');
  }
}

// --- Small pure helpers shared by the engine -------------------------------

// Base58 alphabet check for a Solana mint address (32-44 chars).
export function looksLikeMint(s) {
  return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
}

export function fmtUsd(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
  if (v >= 1) return `$${v.toFixed(digits)}`;
  if (v > 0) return `$${v.toPrecision(3)}`;
  return '$0';
}

export function fmtPct(n, digits = 1) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
}
