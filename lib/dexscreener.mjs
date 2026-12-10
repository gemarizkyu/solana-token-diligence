
// Browser fetch throws 'Illegal invocation' when called unbound;
// bind once and use everywhere as the default implementation.
const defaultFetch = typeof fetch === 'function' ? fetch.bind(globalThis) : null;

// DexScreener public API client (free, no key).
// Role in this agent: FALLBACK price/liquidity source for tokens when the
// CoinGecko onchain endpoints answer 401 without an Analyst key. CoinGecko
// stays the core source (identity, coin page, history, categories,
// comparables, and full onchain data when a key is present). Every figure
// taken from DexScreener is labelled as such in the memo and the UI.
//
// Endpoint: GET https://api.dexscreener.com/latest/dex/tokens/{mint}
// Rate limit is generous (~300 req/min); we add a small delay anyway.

const HOST = 'https://api.dexscreener.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function dexToken(mint, { fetchImpl = defaultFetch } = {}) {
  await sleep(150);
  let res;
  try {
    res = await fetchImpl(`${HOST}/latest/dex/tokens/${mint}`, {
      headers: { Accept: 'application/json' },
    });
  } catch (e) {
    return { ok: false, data: null, error: `network: ${e.message}` };
  }
  if (!res.ok) return { ok: false, data: null, error: `HTTP ${res.status}` };
  let body = null;
  try { body = await res.json(); } catch { return { ok: false, data: null, error: 'bad json' }; }
  const pairs = (body?.pairs || []).filter((p) => p.chainId === 'solana');
  if (!pairs.length) return { ok: false, data: null, error: 'no Solana pairs found' };
  const byLiquidity = [...pairs].sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
  const best = byLiquidity[0];
  return {
    ok: true,
    data: {
      name: best.baseToken?.name || null,
      symbol: best.baseToken?.symbol || null,
      image: best.info?.imageUrl || null,
      priceUsd: best.priceUsd ? Number(best.priceUsd) : null,
      marketCap: best.marketCap ? Number(best.marketCap) : null,
      fdv: best.fdv ? Number(best.fdv) : null,
      volume24h: best.volume?.h24 ? Number(best.volume.h24) : null,
      priceChange: {
        m5: best.priceChange?.m5 ?? null,
        h1: best.priceChange?.h1 ?? null,
        h6: best.priceChange?.h6 ?? null,
        h24: best.priceChange?.h24 ?? null,
      },
      txns24h: best.txns?.h24 || null,
      liquidityUsd: byLiquidity.slice(0, 5).reduce((a, p) => a + (p.liquidity?.usd || 0), 0),
      pairs: byLiquidity.slice(0, 5).map((p) => ({
        dex: p.dexId,
        pairAddress: p.pairAddress,
        url: p.url,
        priceUsd: p.priceUsd ? Number(p.priceUsd) : null,
        liquidityUsd: p.liquidity?.usd ? Number(p.liquidity.usd) : null,
        volume24h: p.volume?.h24 ? Number(p.volume.h24) : null,
        priceChange24h: p.priceChange?.h24 ?? null,
        txns24h: p.txns?.h24 || null,
        createdAt: p.pairCreatedAt || null,
        quoteSymbol: p.quoteToken?.symbol || null,
      })),
    },
    error: null,
  };
}
