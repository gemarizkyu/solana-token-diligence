// LongTail Lens — analysis engine.
// Input: a Solana mint address or a ticker/name.
// Output: a fully sourced due-diligence memo (JSON).
//
// Data flow (all live, read-only):
//   CoinGecko (public tier, no key) — search, coin page, price history,
//     same-category comparables. Onchain token lookup works for some
//     tokens on the public tier and 401s for others.
//   CoinGecko (with Analyst key)   — full onchain data: token info, pool
//     detail, OHLCV.
//   DexScreener (public, no key)   — FALLBACK price/liquidity/pairs for
//     tokens whose CoinGecko onchain lookup 401s. Every figure taken from
//     DexScreener is labelled as such.
//   Solana RPC (public, fallback chain) — supply, top holders, mint/freeze
//     authority, recent signatures.
// Scoring is deterministic (see score.mjs). An optional Gemini call only
// writes a short narrative paragraph from the computed facts — it never
// invents numbers, and the memo is complete without it.

import { CoinGecko, looksLikeMint } from './coingecko.mjs';
import { dexToken } from './dexscreener.mjs';
import {
  getTokenSupply,
  getLargestAccounts,
  getMintAuthorities,
  getRecentSignatures,
  DEFAULT_RPCS,
} from './solana.mjs';
import { scoreAll, volatilityFromPrices } from './score.mjs';

// Browser fetch throws 'Illegal invocation' when called unbound;
// bind once and use everywhere as the default implementation.
const defaultFetch = typeof fetch === 'function' ? fetch.bind(globalThis) : null;


export async function resolveInput(input, cg, fetchImpl) {
  const q = String(input || '').trim();
  if (!q) throw new Error('empty input: paste a Solana mint address or a ticker (e.g. BONK)');
  if (looksLikeMint(q)) {
    // Mint address: identity comes from CoinGecko onchain if it answers,
    // otherwise from DexScreener (name/symbol) + CoinGecko search.
    const t = await cg.tokenInfo(q);
    if (t.ok) {
      const a = t.data?.data?.attributes || {};
      return { mint: q, coinId: a.coingecko_coin_id || null, name: a.name || null, symbol: a.symbol || null, resolvedVia: 'mint address → CoinGecko onchain' };
    }
    const d = await dexToken(q, { fetchImpl });
    if (d.ok) {
      let coinId = null;
      if (d.data.symbol) {
        const s = await cg.search(d.data.symbol);
        if (s.ok) {
          const exact = (s.data?.coins || []).find((c) => c.symbol?.toLowerCase() === d.data.symbol.toLowerCase());
          coinId = exact?.id || null;
        }
      }
      return { mint: q, coinId, name: d.data.name, symbol: d.data.symbol, resolvedVia: 'mint address → DexScreener + CoinGecko search' };
    }
    throw new Error(`could not identify mint ${q}: CoinGecko onchain returned "${t.error}" and DexScreener found no Solana pairs`);
  }
  // Ticker / name: CoinGecko search -> coin id -> Solana mint from platforms.
  const r = await cg.search(q);
  if (!r.ok) throw new Error(`CoinGecko search failed: ${r.error}`);
  const coins = (r.data?.coins || []).filter((c) => c.symbol && c.symbol.toLowerCase() === q.toLowerCase());
  const pick = coins[0] || (r.data?.coins || [])[0];
  if (!pick) throw new Error(`no token found for "${q}"`);
  const coin = await cg.coin(pick.id);
  let mint = coin.ok ? coin.data?.platforms?.solana : null;
  let resolvedVia = `ticker ${q.toUpperCase()} → CoinGecko id "${pick.id}"`;
  if (!mint) {
    // SOL is Solana's native token, so CoinGecko lists no contract address
    // for it — analyse its wrapped form (same price, same market data).
    if (pick.id === 'solana') {
      mint = 'So11111111111111111111111111111111111111112';
      resolvedVia += ' (native SOL → Wrapped SOL mint)';
    } else {
      throw new Error(`"${pick.name}" (${pick.symbol}) has no Solana mint on CoinGecko — paste its mint address instead`);
    }
  }
  return { mint, coinId: pick.id, name: pick.name, symbol: pick.symbol, resolvedVia };
}

// Optional Gemini narrative: grounded ONLY on the computed facts.
// Model: gemini-2.0-flash (free tier). Failure is silent — the memo stands.
export async function geminiTake({ facts, apiKey, fetchImpl = defaultFetch }) {
  if (!apiKey) return null;
  const prompt = [
    'You are a cautious crypto analyst. Write ONE short paragraph (max 3 sentences) summarising this Solana token due-diligence result for a reader who may buy the token.',
    'Use ONLY the facts below. Do not invent numbers, dates or claims. If a fact is missing, say it is unknown.',
    'End with a plain-language one-line bottom line.',
    '',
    facts,
  ].join('\n');
  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 300 },
        }),
      },
    );
    const body = await res.json();
    const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('')?.trim();
    return text || null;
  } catch {
    return null;
  }
}

export async function analyzeToken(input, opts = {}) {
  const fetchImpl = opts.fetchImpl || defaultFetch;
  const cg = new CoinGecko({ apiKey: opts.coingeckoApiKey || '', proxyBase: opts.coingeckoProxyBase || '', fetchImpl });
  const steps = [];
  const note = (s) => steps.push(s);

  // 1. Resolve input to a mint address + identity.
  note('Resolving token…');
  const resolved = await resolveInput(input, cg, fetchImpl);
  const { mint } = resolved;

  // 2. CoinGecko onchain token info (works for some tokens on public tier;
  //    401s for others — then DexScreener is the fallback below).
  note('Fetching CoinGecko onchain data…');
  const tokenRes = await cg.tokenInfo(mint);
  let cgOnchain = null;
  if (tokenRes.ok) {
    const t = tokenRes.data?.data?.attributes || {};
    cgOnchain = {
      priceUsd: t.price_usd ? Number(t.price_usd) : null,
      marketCapUsd: t.market_cap_usd ? Number(t.market_cap_usd) : null,
      fdvUsd: t.fdv_usd ? Number(t.fdv_usd) : null,
      volume24hUsd: t.volume_usd?.h24 ? Number(t.volume_usd.h24) : null,
      totalSupply: t.total_supply ? Number(t.total_supply) : null,
      normalizedSupply: t.normalized_total_supply ? Number(t.normalized_total_supply) : null,
      decimals: t.decimals ?? null,
      image: t.image_url || null,
      topPoolIds: (tokenRes.data?.data?.relationships?.top_pools?.data || []).map((p) => p.id),
    };
  }

  // 3. DexScreener fallback — used when CoinGecko onchain 401s (price /
  //    liquidity fallback) AND whenever there is no Analyst key (the pools
  //    table has no other source then — e.g. WSOL, whose onchain lookup
  //    succeeds but whose pools need a key).
  let dex = null;
  if (!cgOnchain || !cg.hasKey) {
    note('CoinGecko onchain needs a key for this token — using DexScreener as fallback…');
    const d = await dexToken(mint, { fetchImpl });
    if (d.ok) dex = d.data;
  }

  // 4. CoinGecko coin page + history (listed coins only).
  const coinId = resolved.coinId || cgOnchain?.coingeckoCoinId || null;
  let coin = null;
  let chart7d = null;
  let change7d = null;
  let volatility = null;
  if (coinId) {
    const c = await cg.coin(coinId);
    if (c.ok) {
      const d = c.data;
      const md = d.market_data || {};
      coin = {
        id: d.id,
        name: d.name,
        symbol: (d.symbol || '').toUpperCase(),
        marketCapRank: d.market_cap_rank ?? null,
        categories: d.categories || [],
        homepage: (d.links?.homepage || []).filter(Boolean)[0] || null,
        twitter: d.links?.twitter_screen_name ? `https://x.com/${d.links.twitter_screen_name}` : null,
        telegram: d.links?.telegram_channel_identifier || null,
        priceUsd: md.current_price?.usd ?? null,
        marketCapUsd: md.market_cap?.usd ?? null,
        volume24hUsd: md.total_volume?.usd ?? null,
        change24h: md.price_change_percentage_24h ?? null,
        change7d: md.price_change_percentage_7d ?? null,
        change30d: md.price_change_percentage_30d ?? null,
        athUsd: md.ath?.usd ?? null,
        atlUsd: md.atl?.usd ?? null,
        circulatingSupply: md.circulating_supply ?? null,
        totalSupply: md.total_supply ?? null,
        maxSupply: md.max_supply ?? null,
        fdvUsd: md.fully_diluted_valuation?.usd ?? null,
        image: d.image?.small || null,
      };
      change7d = coin.change7d;
    }
    const mc = await cg.marketChart(coinId, 7);
    if (mc.ok && Array.isArray(mc.data?.prices)) {
      chart7d = mc.data.prices;
      // market_chart returns hourly points for a 7d window; resample to
      // one close per UTC day so volatility is a DAILY figure.
      const byDay = new Map();
      for (const [ts, p] of chart7d) byDay.set(new Date(ts).toISOString().slice(0, 10), [ts, p]);
      volatility = volatilityFromPrices([...byDay.values()]);
      if (change7d === null && chart7d.length >= 2) {
        const first = chart7d[0][1];
        const last = chart7d[chart7d.length - 1][1];
        if (first > 0) change7d = ((last - first) / first) * 100;
      }
    }
  }

  // 5. Pool detail + OHLCV — only with an Analyst key (401 on public tier).
  let pools = [];
  let poolLiquidityUsd = null;
  let ohlcv = null;
  if (cg.hasKey) {
    note('Fetching pool detail (Analyst key active)…');
    const p = await cg.tokenPools(mint);
    if (p.ok) {
      pools = (p.data?.data || []).slice(0, 5).map((pool) => {
        const a = pool.attributes || {};
        const rel = pool.relationships || {};
        return {
          id: pool.id,
          name: a.name || null,
          dex: rel.dex?.data?.id || null,
          address: a.address || null,
          liquidityUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
          fdvUsd: a.fdv_usd ? Number(a.fdv_usd) : null,
          volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : null,
          priceChange24h: a.price_change_percentage?.h24 ? Number(a.price_change_percentage.h24) : null,
          txns24h: a.transactions?.h24 || null,
          createdAt: a.pool_created_at || null,
          url: `https://www.coingecko.com/en/pools/${pool.id}`,
        };
      });
      poolLiquidityUsd = pools.reduce((a, x) => a + (x.liquidityUsd || 0), 0) || null;
    }
    const o = await cg.tokenOhlcv(mint, 30);
    if (o.ok && Array.isArray(o.data?.data?.attributes?.ohlcv_list)) {
      ohlcv = o.data.data.attributes.ohlcv_list;
      if (volatility === null && ohlcv.length >= 3) {
        volatility = volatilityFromPrices(ohlcv.map(([ts, , , , close]) => [ts, close]));
      }
    }
  }

  // 6. Solana RPC — supply, holders, authorities, recent activity.
  note('Reading Solana onchain data…');
  // A personal RPC URL (free Helius/Alchemy key) goes first: browsers get
  // 403s from the public endpoints, so a key restores full onchain data.
  const rpcOpts = { fetchImpl, endpoints: opts.solanaRpcUrl ? [opts.solanaRpcUrl, ...DEFAULT_RPCS] : DEFAULT_RPCS };
  const [supplyRes, holdersRes, authRes, sigRes] = await Promise.all([
    getTokenSupply(mint, rpcOpts),
    getLargestAccounts(mint, rpcOpts),
    getMintAuthorities(mint, rpcOpts),
    getRecentSignatures(mint, 50, rpcOpts),
  ]);
  const supplyUi = supplyRes.ok ? supplyRes.result.uiAmount : (cgOnchain?.normalizedSupply ?? null);
  const shares = (() => {
    if (!holdersRes.ok || !supplyUi || supplyUi <= 0) return { top1: null, top5: null, top10: null };
    const sorted = [...holdersRes.result].sort((a, b) => (b.uiAmount || 0) - (a.uiAmount || 0));
    const sum = (n) => sorted.slice(0, n).reduce((a, x) => a + (x.uiAmount || 0), 0) / supplyUi;
    return { top1: sum(1), top5: sum(5), top10: sum(10) };
  })();
  const holders = holdersRes.ok
    ? holdersRes.result.slice(0, 10).map((h, i) => ({
        rank: i + 1, address: h.address, uiAmount: h.uiAmount,
        share: supplyUi ? (h.uiAmount || 0) / supplyUi : null,
      }))
    : [];
  const authorities = authRes.ok
    ? { available: true, mintRenounced: authRes.result.mintAuthorityRenounced, freezeRenounced: authRes.result.freezeAuthorityRenounced }
    : { available: false, mintRenounced: null, freezeRenounced: null };
  const now = Date.now() / 1000;
  const recentSigs = sigRes.ok ? sigRes.result : [];
  const sigs24h = recentSigs.filter((s) => s.blockTime && now - s.blockTime <= 86400).length;

  // 7. Same-category comparables (listed coins only).
  // /coins/{id} returns category NAMES, but /coins/markets needs category
  // IDs — resolve via /coins/categories (with a slug fallback).
  let comparables = [];
  if (coin?.categories?.length) {
    // Prefer a Solana category when the token has one — its peers are
    // other Solana tokens, not whatever category CoinGecko lists first.
    const catName = coin.categories.find((c) => /solana/i.test(c)) || coin.categories[0];
    let catId = catName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const cats = await cg.categories();
    if (cats.ok) {
      const hit = cats.data.find((c) => c.name?.toLowerCase() === catName.toLowerCase());
      if (hit) catId = hit.id;
    }
    const m = await cg.marketsByCategory(catId, 5);
    if (m.ok) {
      comparables = m.data.map((c) => ({
        id: c.id, name: c.name, symbol: (c.symbol || '').toUpperCase(),
        priceUsd: c.current_price ?? null, marketCapUsd: c.market_cap ?? null,
        change24h: c.price_change_percentage_24h ?? null, rank: c.market_cap_rank ?? null,
      }));
    }
  }

  // 8. Merge market figures with an explicit source label per figure.
  // Headline figures prefer the CoinGecko coin page (total market volume),
  // then CoinGecko onchain, then DexScreener (DEX-only figures).
  const priceUsd = coin?.priceUsd ?? cgOnchain?.priceUsd ?? dex?.priceUsd ?? null;
  const priceSource = coin?.priceUsd ? 'CoinGecko coin page' : cgOnchain?.priceUsd ? 'CoinGecko onchain' : dex?.priceUsd ? 'DexScreener' : null;
  const marketCapUsd = coin?.marketCapUsd ?? cgOnchain?.marketCapUsd ?? dex?.marketCap ?? null;
  const volume24hUsd = coin?.volume24hUsd ?? cgOnchain?.volume24hUsd ?? dex?.volume24h ?? null;
  const fdvUsd = coin?.fdvUsd ?? cgOnchain?.fdvUsd ?? dex?.fdv ?? null;
  const name = resolved.name || coin?.name || cgOnchain?.name || dex?.name || null;
  const symbol = (resolved.symbol || coin?.symbol || dex?.symbol || '').toUpperCase() || null;
  const change24h = coin?.change24h ?? dex?.priceChange?.h24 ?? null;
  // DexScreener has no 7-day series; when the token is unlisted, momentum
  // is scored from the 24h change only (see checkMomentum).

  // 9. Deterministic score.
  const scoring = scoreAll({
    liquidityUsd: poolLiquidityUsd ?? dex?.liquidityUsd ?? null,
    liquidityNote: pools.length
      ? 'Top-pool liquidity from CoinGecko onchain (Analyst key).'
      : dex?.pairs?.length
        ? 'Combined liquidity across the top 5 DexScreener pools.'
        : null,
    volume24h: volume24hUsd,
    marketCap: marketCapUsd,
    top10Share: shares.top10,
    top1Share: shares.top1,
    holdersAvailable: holdersRes.ok,
    mintRenounced: authorities.mintRenounced,
    freezeRenounced: authorities.freezeRenounced,
    authoritiesAvailable: authorities.available,
    change24h,
    change7d,
    volatility,
    fdv: fdvUsd,
    listed: Boolean(coin),
    categories: coin?.categories || [],
    links: Boolean(coin?.homepage || coin?.twitter),
  });

  // 10. Optional grounded Gemini paragraph.
  let aiTake = null;
  if (opts.geminiApiKey) {
    const facts = [
      `Token: ${name || 'unknown'} (${symbol || '?'}) on Solana, mint ${mint}.`,
      `Price: ${priceUsd ? `$${priceUsd}` : 'unknown'} (source: ${priceSource || 'unknown'}); market cap: ${marketCapUsd ? `$${Math.round(marketCapUsd).toLocaleString()}` : 'unknown'}; 24h volume: ${volume24hUsd ? `$${Math.round(volume24hUsd).toLocaleString()}` : 'unknown'}.`,
      `Due-diligence score: ${scoring.score}/100 — ${scoring.verdict.label}.`,
      `Red flags: ${scoring.redFlags.length ? scoring.redFlags.map((f) => f.label).join('; ') : 'none'}.`,
      `Holder concentration: top 10 hold ${shares.top10 !== null ? `${(shares.top10 * 100).toFixed(1)}%` : 'unknown'}. Mint authority ${authorities.available ? (authorities.mintRenounced ? 'renounced' : 'still live') : 'unknown'}.`,
    ].join('\n');
    aiTake = await geminiTake({ facts, apiKey: opts.geminiApiKey, fetchImpl });
  }

  const generatedAt = new Date().toISOString();
  return {
    version: 1,
    generatedAt,
    input: String(input),
    resolvedVia: resolved.resolvedVia,
    token: {
      mint,
      name,
      symbol,
      image: coin?.image || cgOnchain?.image || dex?.image || null,
      decimals: cgOnchain?.decimals ?? (supplyRes.ok ? supplyRes.result.decimals : null),
      priceUsd, priceSource,
      marketCapUsd, volume24hUsd, fdvUsd,
      totalSupply: cgOnchain?.totalSupply ?? null,
      normalizedSupply: cgOnchain?.normalizedSupply ?? supplyUi,
      coingeckoCoinId: coinId,
      links: {
        coingecko: coinId
          ? `https://www.coingecko.com/en/coins/${coinId}`
          : `https://www.coingecko.com/en/onchain/solana/token/${mint}`,
        solscan: `https://solscan.io/token/${mint}`,
        dexscreener: `https://dexscreener.com/solana/${mint}`,
      },
    },
    coin,
    pools: pools.length ? pools : (dex?.pairs || []).map((p) => ({
      id: `dexscreener-${p.pairAddress}`,
      name: `${symbol || ''}/${p.quoteSymbol || ''}`,
      dex: p.dex,
      address: p.pairAddress,
      liquidityUsd: p.liquidityUsd,
      fdvUsd: null,
      volume24hUsd: p.volume24h,
      priceChange24h: p.priceChange24h,
      txns24h: p.txns24h,
      createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
      url: p.url,
    })),
    poolsSource: pools.length ? 'CoinGecko onchain' : dex?.pairs?.length ? 'DexScreener' : null,
    poolLiquidityUsd: poolLiquidityUsd ?? dex?.liquidityUsd ?? null,
    ohlcvDays: ohlcv ? ohlcv.length : 0,
    chart7d: chart7d ? chart7d.map(([ts, p]) => ({ t: ts, p })) : [],
    solana: {
      supplyUi,
      supplyDecimals: supplyRes.ok ? supplyRes.result.decimals : null,
      holders,
      topShares: shares,
      authorities,
      signatures24h: sigRes.ok ? sigs24h : null,
      signaturesSampled: recentSigs.length,
    },
    comparables,
    category: coin?.categories?.find((c) => /solana/i.test(c)) || coin?.categories?.[0] || null,
    scoring,
    aiTake,
    dataSources: {
      coingeckoTier: cg.hasKey ? (cg.viaProxy ? 'Analyst (server proxy)' : 'Analyst (key provided)') : 'public (no key)',
      coingeckoOnchainOk: Boolean(cgOnchain),
      dexFallbackUsed: Boolean(dex),
      poolsAvailable: pools.length > 0 || (dex?.pairs?.length || 0) > 0,
      holdersAvailable: holdersRes.ok,
      authoritiesAvailable: authorities.available,
    },
    steps,
  };
}

// Render the memo as Markdown (used by the CLI and the README examples).
export function memoMarkdown(r) {
  const t = r.token;
  const s = r.scoring;
  const L = [];
  L.push(`# Due-diligence memo: ${t.name || 'Unknown token'} (${t.symbol || '?'})`);
  L.push('');
  L.push(`**Verdict: ${s.verdict.emoji} ${s.verdict.label} — ${s.score}/100** (generated ${r.generatedAt})`);
  L.push('');
  L.push(`Mint: \`${t.mint}\``);
  L.push(`Price: ${t.priceUsd ? `$${t.priceUsd} (${t.priceSource})` : 'unknown'} · Market cap: ${t.marketCapUsd ? `$${Math.round(t.marketCapUsd).toLocaleString()}` : 'unknown'} · 24h volume: ${t.volume24hUsd ? `$${Math.round(t.volume24hUsd).toLocaleString()}` : 'unknown'} · FDV: ${t.fdvUsd ? `$${Math.round(t.fdvUsd).toLocaleString()}` : 'unknown'}`);
  L.push('');
  L.push('## Score breakdown');
  for (const c of s.checks) {
    L.push(`- **${c.label}**: ${c.score}/${c.weight} — ${c.value}. ${c.detail}`);
  }
  L.push('');
  if (s.redFlags.length) {
    L.push('## Red flags');
    for (const f of s.redFlags) L.push(`- **${f.label}**: ${f.detail}`);
    L.push('');
  }
  if (r.pools?.length) {
    L.push('## Top pools');
    for (const p of r.pools.slice(0, 3)) {
      L.push(`- ${p.dex || 'pool'} ${p.name || ''}: liquidity ${p.liquidityUsd ? `$${Math.round(p.liquidityUsd).toLocaleString()}` : '—'}, 24h vol ${p.volume24hUsd ? `$${Math.round(p.volume24hUsd).toLocaleString()}` : '—'} — ${p.url}`);
    }
    L.push('');
  }
  if (r.aiTake) {
    L.push('## Analyst take (Gemini, grounded on the facts above)');
    L.push(r.aiTake);
    L.push('');
  }
  L.push('## Sources');
  L.push(`- CoinGecko (${r.dataSources.coingeckoTier}): ${t.links.coingecko}`);
  if (r.dataSources.dexFallbackUsed) L.push(`- DexScreener (fallback price/liquidity): ${t.links.dexscreener}`);
  L.push(`- Solscan: ${t.links.solscan}`);
  L.push('');
  L.push('_Not financial advice. All figures are live data read at generation time; verify before acting._');
  return L.join('\n');
}
