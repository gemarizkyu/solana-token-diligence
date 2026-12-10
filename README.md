# LongTail Lens — Solana Token Due-Diligence Agent

> **Built for the CoinGecko × Superteam “Long Tail” hackathon — AI Agents track (1–15 Dec 2026).**
> Live demo: https://gemarizkyu.github.io/solana-token-diligence/
>
> The demo is also deployed on Vercel, where a server-side proxy
> (`api/coingecko/[...path].js`) forwards allowlisted CoinGecko endpoints
> to the Analyst API with the key held as a server environment variable —
> so the live demo shows full pool data without any key in the browser.
> The GitHub Pages demo calls the public CoinGecko API directly.

Paste a Solana mint address or a ticker (e.g. `BONK`). LongTail Lens gathers
**live CoinGecko market data** and **Solana onchain data**, then writes a
sourced due-diligence memo with a deterministic **0–100 score** and a verdict:

- ✅ **WORTH A CLOSER LOOK** (70–100)
- ⚠️ **PROCEED WITH CAUTION** (45–69)
- 🔴 **HIGH RISK** (0–44)

Every figure in the memo links to the data behind it. The agent is **read-only**:
it never trades, signs, or moves funds.

![LongTail Lens — BONK analysis](screenshots/shot-bonk-top.png)
![LongTail Lens — score breakdown](screenshots/shot-bonk-breakdown.png)

## Quick start

No build step, no dependencies — Node 20+ only.

```bash
git clone https://github.com/gemarizkyu/solana-token-diligence.git
cd solana-token-diligence

# Web UI (same engine as the CLI)
node server.mjs            # -> http://localhost:3000

# CLI — prints the memo as Markdown
node cli.mjs BONK
node cli.mjs So11111111111111111111111111111111111111112
node cli.mjs BONK --json   # raw report JSON
```

Optional keys (copy `.env.example` to `.env`, or paste them in the web UI —
they are stored only in your browser's localStorage):

```bash
COINGECKO_API_KEY=   # unlocks pool detail + OHLCV (Analyst plan)
GEMINI_API_KEY=      # adds a grounded "analyst take" paragraph (free tier)
```

The memo is **complete without any key**: the public CoinGecko tier plus
public Solana RPC cover everything except pool-level detail and OHLCV.

## How CoinGecko API is used

CoinGecko is the core data source of the agent — every market figure comes
from it:

| Call | What it powers |
| --- | --- |
| `GET /search?query=` | Resolves a ticker/name to a CoinGecko coin id |
| `GET /coins/{id}` | Coin page: price, market cap, volume, ATH/ATL, categories, links, Solana mint address |
| `GET /coins/{id}/market_chart` | 7-day price history → momentum + daily volatility |
| `GET /coins/markets?category=` | Same-category comparables (peers by market cap) |
| `GET /coins/categories` | Maps category names to category ids |
| `GET /onchain/networks/solana/tokens/{address}` | Onchain token info: price, mcap, FDV, 24h volume, supply (works for some tokens on the public tier) |
| `GET /onchain/.../tokens/{address}/pools` | Top-pool detail: DEX, liquidity, volume, price change *(needs Analyst key)* |
| `GET /onchain/.../tokens/{address}/ohlcv/day` | Daily OHLCV for volatility *(needs Analyst key)* |

**Verified during the build (10 Dec 2026):** on the public tier the onchain
token lookup answers for some tokens (e.g. Wrapped SOL) and returns `401`
for others (e.g. BONK, USDC, JUP). Pools, OHLCV and onchain search always
401 without a key. The agent handles this honestly: it falls back to
DexScreener **only** for price/liquidity/pairs of tokens whose CoinGecko
onchain lookup 401s, and every such figure is labelled with its source in
the memo and the UI. With a complimentary Analyst key (claim via the
hackathon access form by 12 Dec 23:59 UTC) the CoinGecko onchain endpoints
become the primary source for everything.

Market data by CoinGecko, attributed wherever it is shown.

## How Solana is used

Solana is not a label — the onchain checks are a third of the score:

| Call (public RPC, fallback chain) | What it powers |
| --- | --- |
| `getTokenSupply` | Total supply (cross-checked against CoinGecko) |
| `getTokenLargestAccounts` | Top-20 holders → top-1 / top-5 / top-10 concentration |
| `getAccountInfo` (mint) | Parses the 82-byte Mint account: mint authority and freeze authority renounced or still live |
| `getSignaturesForAddress` | Recent onchain activity (signatures in the last 24h) |

No wallet is connected, nothing is signed, and no transaction is ever sent.
All Solana reads go through public RPC endpoints
(`api.mainnet-beta.solana.com`, `solana.drpc.org`,
`solana-rpc.publicnode.com`) with timeout + retry + fallback.

## How the score works

Deterministic, no black box — see `lib/score.mjs`:

| Check | Weight | What it measures |
| --- | --- | --- |
| Pool liquidity | 25 | Combined top-pool liquidity (or 24h volume proxy) |
| Holder concentration | 20 | Top-10 share of supply |
| Mint / freeze authority | 15 | Both renounced = safe; live mint = can dilute; live freeze = can freeze |
| Volume / market cap | 10 | Turnover + absolute 24h volume floor |
| Price momentum (7d) | 10 | 7-day move + daily volatility (extreme moves count as risk) |
| Circulating float | 10 | Market cap / FDV — low float means future unlock dilution |
| Listing & transparency | 10 | Listed on CoinGecko, categories, homepage/social links |

Each check prints the value it was computed from and a one-line explanation,
so a judge can trace every point to its source. When a data source is
temporarily unavailable (e.g. public RPC rate limits on holder data) the
check is scored neutral and says so instead of failing the analysis.

An optional Gemini call (`gemini-2.0-flash`, free tier) may add one short
"analyst take" paragraph. It is prompted **only** with the computed facts
and instructed not to invent numbers — and the memo is complete without it.

## Screenshots

| | |
| --- | --- |
| ![BONK memo — top](screenshots/shot-bonk-top.png) | ![BONK memo — breakdown](screenshots/shot-bonk-breakdown.png) |
| ![SOL memo](screenshots/shot-sol-top.png) | ![Mobile view](screenshots/shot-mobile.png) |

Screenshots are real runs against live data (10 Dec 2026): BONK scored
73/100 (Worth a closer look), SOL 80–85/100.

## Project layout

```
index.html / styles.css / app.js   Web UI (static — works on GitHub Pages)
lib/
  analyze.mjs      Analysis engine (shared by UI, server and CLI)
  coingecko.mjs    CoinGecko client (public tier + Analyst key, pacing, 429 retry)
  dexscreener.mjs  Fallback price/liquidity source (labelled, key-less)
  solana.mjs       Solana RPC client (fallback chain, Mint parsing)
  score.mjs        Deterministic scoring
cli.mjs            CLI: prints the memo as Markdown or JSON
server.mjs         Local dev server (serves the UI + POST /api/analyze)
docs/demo-script.md  Shot list + script for the ≤3-minute demo video
```

## Known limitations

- **Holder data depends on public RPC rate limits.** `getTokenLargestAccounts`
  is heavily rate-limited on `api.mainnet-beta.solana.com` from some networks;
  when it fails the holder check scores neutral and the memo says so. The
  Analyst key does not fix this — it is an RPC limit, not a CoinGecko one.
- **Browsers are second-class citizens on public Solana RPC.** Verified
  10 Dec 2026: `api.mainnet-beta.solana.com` answers `403 Access forbidden`
  to every method when the request carries an `Origin` header (i.e. from any
  web page, including this demo on GitHub Pages); `solana.drpc.org` answers
  `400 chain is not available on free plan`; `solana-rpc.publicnode.com`
  serves `getAccountInfo` (mint/freeze authorities) but blocks
  `getTokenSupply` and `getTokenLargestAccounts` on its free tier. So in the
  browser the Solana checks that survive are the authority checks, while
  supply/holder reads come from the CLI/server path (same engine, Node
  fetch, no `Origin` header) — and the memo always labels which source
  supplied each figure. A free Helius/Alchemy RPC key (paste it in the
  UI's key panel or `.env`) restores the full onchain picture in the
  browser.
- **CoinGecko onchain endpoints need the Analyst key for most tokens** on
  the public tier (verified 10 Dec 2026). Without it the agent uses
  DexScreener as a labelled fallback for price/liquidity.
- **Public CoinGecko tier is rate-limited** (~5–30 calls/min). The client
  paces calls and retries 429s; a single analysis makes 6–9 calls and
  takes ~10–15 seconds.
- **Prices are point-in-time.** Every memo is stamped with its generation
  time; re-run for fresh data.

## Attribution

Market data by [CoinGecko](https://www.coingecko.com/en/api). Solana data
from public Solana RPC. DexScreener figures (fallback only) by
[DexScreener](https://dexscreener.com). Built during the CoinGecko ×
Superteam “Long Tail” hackathon, 10–11 Dec 2026. MIT licensed.
