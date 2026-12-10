
// Browser fetch throws 'Illegal invocation' when called unbound;
// bind once and use everywhere as the default implementation.
const defaultFetch = typeof fetch === 'function' ? fetch.bind(globalThis) : null;

// Solana RPC client (read-only — no signing, no transactions, no funds).
// Fallback chain of public RPCs, each tried with a short timeout and one
// retry. If a method fails everywhere, the caller gets { ok: false } and
// degrades gracefully instead of failing the whole analysis.
//
// Methods used:
//   getTokenSupply          — total supply of the mint (cross-check vs CoinGecko)
//   getTokenLargestAccounts — top-20 holders -> holder concentration
//   getAccountInfo (mint)   — parse the 82-byte Mint account: mint authority
//                             and freeze authority (renounced or still live)
//   getSignaturesForAddress — recent onchain activity (blockTime is returned)
//
// Mint account layout (SPL Token, 82 bytes):
//   0..4   mintAuthorityOption  u32 LE (0 = none / renounced)
//   4..36  mintAuthority        pubkey (if option != 0)
//   36..44 supply              u64 LE
//   44     decimals             u8
//   45     isInitialized        u8
//   46..50 freezeAuthorityOption u32 LE (0 = none)
//   50..82 freezeAuthority      pubkey (if option != 0)

export const DEFAULT_RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana.drpc.org',
  'https://solana-rpc.publicnode.com',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpcCall(url, method, params, fetchImpl, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
    const body = await res.json();
    if (body.error) return { ok: false, error: body.error.message || JSON.stringify(body.error) };
    return { ok: true, result: body.result };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(timer);
  }
}

// Try each RPC in order until one answers. Returns { ok, result, error, rpc }.
// Pass endpoints: [customUrl, ...DEFAULT_RPCS] to prefer a personal RPC
// (e.g. a free Helius/Alchemy key) — browsers hit 403s on the public ones.
export async function rpc(method, params, { fetchImpl = defaultFetch, endpoints = DEFAULT_RPCS } = {}) {
  let lastError = 'no rpc responded';
  for (const url of endpoints) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await rpcCall(url, method, params, fetchImpl);
      if (r.ok) return { ...r, rpc: url };
      lastError = r.error;
      // Only transient failures (timeout / network) deserve a retry.
      // Permanent errors (403 forbidden, 400 bad request, 429 rate limit,
      // "blocked", "not available") fail fast — retrying them only burns
      // the analysis budget while the fallback endpoints wait.
      if (!/timeout|fetch failed|ECONN|ENOTFOUND|socket/i.test(String(r.error))) break;
      await sleep(400);
    }
  }
  return { ok: false, result: null, error: lastError, rpc: null };
}

export async function getTokenSupply(mint, opts) {
  const r = await rpc('getTokenSupply', [mint], opts);
  if (!r.ok) return r;
  const v = r.result?.value;
  return {
    ok: true,
    result: {
      amount: v?.amount ?? null,
      decimals: v?.decimals ?? null,
      uiAmount: v?.uiAmount ?? null,
    },
    rpc: r.rpc,
  };
}

export async function getLargestAccounts(mint, opts) {
  const r = await rpc('getTokenLargestAccounts', [mint], opts);
  if (!r.ok) return r;
  const accounts = (r.result?.value || []).map((a) => ({
    address: a.address,
    uiAmount: a.uiAmount ?? null,
    amount: a.amount ?? null,
    decimals: a.decimals ?? null,
  }));
  return { ok: true, result: accounts, rpc: r.rpc };
}

// Parse a base64 Mint account into authority state.
// Works in Node (Buffer) and in the browser (atob).
export function parseMintAccount(base64Data) {
  let bytes;
  if (typeof Buffer !== 'undefined') {
    bytes = Buffer.from(base64Data, 'base64');
  } else {
    const bin = atob(base64Data);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  const buf = bytes;
  if (buf.length < 82) return { ok: false, error: `mint account too short: ${buf.length} bytes` };
  const u32 = (o) => buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24);
  const u64 = (o) => {
    let v = 0n;
    for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(buf[o + i]);
    return v;
  };
  const mintAuthorityOption = u32(0);
  const supply = u64(36);
  const decimals = buf[44];
  const isInitialized = buf[45] === 1;
  const freezeAuthorityOption = u32(46);
  return {
    ok: true,
    mintAuthorityRenounced: mintAuthorityOption === 0,
    freezeAuthorityRenounced: freezeAuthorityOption === 0,
    supply: supply.toString(),
    decimals,
    isInitialized,
  };
}

export async function getMintAuthorities(mint, opts) {
  const r = await rpc('getAccountInfo', [mint, { encoding: 'base64' }], opts);
  if (!r.ok) return r;
  const data = r.result?.value?.data;
  if (!data || !Array.isArray(data) || data[1] !== 'base64') {
    return { ok: false, result: null, error: 'mint account not found or unexpected encoding' };
  }
  const parsed = parseMintAccount(data[0]);
  return parsed.ok ? { ok: true, result: parsed, rpc: r.rpc } : { ok: false, result: null, error: parsed.error };
}

export async function getRecentSignatures(mint, limit = 50, opts) {
  const r = await rpc('getSignaturesForAddress', [mint, { limit }], opts);
  if (!r.ok) return r;
  const sigs = (r.result || []).map((s) => ({
    signature: s.signature,
    slot: s.slot,
    blockTime: s.blockTime ?? null,
    err: s.err ?? null,
  }));
  return { ok: true, result: sigs, rpc: r.rpc };
}
