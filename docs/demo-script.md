# Demo video — shot list & script (≤ 3 minutes)

Record this yourself by screen-recording the live demo
(https://gemarizkyu.github.io/solana-token-diligence/) — no voice-over
software needed, a phone mic over the recording is fine. Keep it under
3:00; the cut below runs about **2:15**.

## Shot list

| # | Shot | What to show |
| --- | --- | --- |
| 1 | Landing (0:00–0:15) | Demo URL, headline, example chips (SOL / USDC / BONK / JUP / RAY) |
| 2 | BONK analysis (0:15–1:00) | Click BONK → progress steps → verdict dial 73/100 "WORTH A CLOSER LOOK" |
| 3 | Breakdown (1:00–1:35) | Scroll the 7 score checks; pause on liquidity (25) and mint/freeze authority (15) |
| 4 | Sources (1:35–2:00) | Holders bar, pools table, comparables, "Data sources" list — point at the CoinGecko + Solana RPC labels |
| 5 | Second token (2:00–2:25) | Type a mint address (Wrapped SOL `So111…11112`) → 80/100, different verdict colour |
| 6 | Close (2:25–2:35) | Copy-memo button + download JSON; GitHub repo link in the footer |

## Script (read while recording)

> **0:00** — "This is LongTail Lens, my entry for the CoinGecko × Superteam
> Long Tail hackathon. Paste any Solana token — a ticker or a mint address —
> and it writes a due-diligence memo from live data."
>
> **0:15** — "Let's try BONK. [click] It resolves the token on CoinGecko,
> pulls the live market data, then reads the Solana chain itself — supply,
> holders, mint and freeze authority."
>
> **0:45** — "Seventy-three out of a hundred — worth a closer look. Every
> point is traced: the score breaks down into seven checks, each one printed
> with the number it was computed from."
>
> **1:10** — "Liquidity is strong, both authorities are renounced, so no one
> can mint more or freeze your tokens. The risk flags are honest too — the
> holder data was rate-limited on this run, so that check scored neutral
> instead of pretending."
>
> **1:40** — "Everything is sourced: CoinGecko for market data, Solana RPC
> for onchain facts, DexScreener only as a labelled fallback. You can copy
> the memo or download the full JSON report."
>
> **2:00** — "Same flow with a raw mint address — Wrapped SOL scores eighty.
> No wallet, no signing, no transactions. Read-only analysis, end to end."
>
> **2:25** — "LongTail Lens — grounded due diligence for Solana's long tail.
> Repo and live demo in the description."

## Recording tips

- Record at 1920×1080, browser window maximised, dark mode as-is.
- Use a real run: type BONK live (about 12 seconds to analyse) — do not
  fake the loading; the progress steps are part of the demo.
- If the holder section says "unavailable", keep it in — it proves the
  agent degrades honestly instead of inventing data.
- Export ≤ 3 minutes, upload to YouTube (unlisted is fine) or Loom, and
  paste the link in the Superteam submission.
