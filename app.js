// LongTail Lens — browser UI controller.
// Runs the same engine as the CLI (lib/analyze.mjs) directly in the
// browser: CoinGecko + DexScreener + Solana RPC all allow CORS, so the
// demo needs no backend. Optional keys live only in localStorage.
// On the Vercel deployment the CoinGecko Analyst key lives server-side
// behind the same-origin /api/coingecko proxy, so the live demo gets
// full pool data without any key in the browser. On GitHub Pages the
// demo calls the public CoinGecko API directly (same behaviour as before).

import { analyzeToken, memoMarkdown } from './lib/analyze.mjs';
import { fmtUsd, fmtPct } from './lib/coingecko.mjs';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const qInput = $('q');
const goBtn = $('go');
const errBox = $('err');
const progress = $('progress');
const stepsEl = $('steps');
const result = $('result');

const PHASES = ['Resolving token…', 'Fetching CoinGecko data…', 'Reading Solana onchain data…', 'Scoring & writing the memo…'];

// Optional keys (localStorage only, never leave the browser except to the
// API they belong to).
const cgKeyInput = $('cgkey');
const gemKeyInput = $('gemkey');
const rpcUrlInput = $('rpcurl');
cgKeyInput.value = localStorage.getItem('ltl-cg-key') || '';
gemKeyInput.value = localStorage.getItem('ltl-gemini-key') || '';
rpcUrlInput.value = localStorage.getItem('ltl-rpc-url') || '';
cgKeyInput.addEventListener('change', () => localStorage.setItem('ltl-cg-key', cgKeyInput.value.trim()));
gemKeyInput.addEventListener('change', () => localStorage.setItem('ltl-gemini-key', gemKeyInput.value.trim()));
rpcUrlInput.addEventListener('change', () => localStorage.setItem('ltl-rpc-url', rpcUrlInput.value.trim()));

document.querySelectorAll('.chips button[data-q]').forEach((b) => {
  b.addEventListener('click', () => { qInput.value = b.dataset.q; run(); });
});
qInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
goBtn.addEventListener('click', run);

let currentReport = null;
let phaseTimer = null;

// Shareable prefilled links: ?q=BONK or ?q=<mint>&auto=1
const params = new URLSearchParams(location.search);
if (params.get('q')) {
  qInput.value = params.get('q');
  if (params.get('auto') === '1') run();
}

async function run() {
  const q = qInput.value.trim();
  if (!q) { showError('Paste a Solana mint address or a ticker first.'); return; }
  errBox.hidden = true;
  result.hidden = true;
  progress.hidden = false;
  goBtn.disabled = true;
  goBtn.textContent = 'Analyzing…';
  stepsEl.innerHTML = PHASES.map((p, i) => `<li data-i="${i}">${esc(p)}</li>`).join('');
  let phase = 0;
  const tick = () => {
    const items = stepsEl.querySelectorAll('li');
    items.forEach((li, i) => { if (i < phase) li.classList.add('done'); });
    phase = Math.min(phase + 1, PHASES.length);
  };
  tick();
  phaseTimer = setInterval(tick, 4000);
  try {
    // A personal CoinGecko key (localStorage) takes precedence. Otherwise,
    // on the Vercel deployment use the server-side proxy (same origin);
    // anywhere else fall back to the public CoinGecko API directly.
    // ?proxy=1 forces the proxy (e.g. on a custom domain).
    const cgKey = cgKeyInput.value.trim();
    const cgProxy = !cgKey && (/\.vercel\.app$/.test(location.hostname) || params.get('proxy') === '1')
      ? '/api/coingecko'
      : '';
    currentReport = await analyzeToken(q, {
      coingeckoApiKey: cgKey,
      coingeckoProxyBase: cgProxy,
      geminiApiKey: gemKeyInput.value.trim(),
      solanaRpcUrl: rpcUrlInput.value.trim(),
    });
    clearInterval(phaseTimer);
    stepsEl.querySelectorAll('li').forEach((li) => li.classList.add('done'));
    render(currentReport);
    progress.hidden = true;
    result.hidden = false;
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    clearInterval(phaseTimer);
    progress.hidden = true;
    showError(e.message || 'Analysis failed. Please try again.');
  } finally {
    goBtn.disabled = false;
    goBtn.textContent = 'Analyze →';
  }
}

function showError(msg) {
  errBox.textContent = msg;
  errBox.hidden = false;
}

function render(r) {
  const t = r.token;
  const s = r.scoring;

  // Verdict dial.
  const circ = 326.7;
  $('dialArc').style.strokeDashoffset = String(circ * (1 - s.score / 100));
  $('dialArc').style.stroke = s.verdict.color === 'green' ? '#22c55e' : s.verdict.color === 'amber' ? '#f59e0b' : '#ef4444';
  $('dialScore').textContent = String(s.score);
  $('tokenName').textContent = t.name || 'Unknown token';
  $('tokenSymbol').textContent = t.symbol ? `(${t.symbol})` : '';
  const img = $('tokenImg');
  img.onerror = () => { img.hidden = true; };
  if (t.image) { img.src = t.image; img.hidden = false; } else img.hidden = true;
  const v = $('verdictLabel');
  v.textContent = `${s.verdict.emoji} ${s.verdict.label}`;
  v.className = `verdict ${s.verdict.color}`;
  $('generatedAt').textContent = `Generated ${new Date(r.generatedAt).toLocaleString()} · ${r.resolvedVia}`;
  $('linkCg').href = t.links.coingecko;
  $('linkSolscan').href = t.links.solscan;
  $('linkDex').href = t.links.dexscreener;

  // Metrics.
  $('mPrice').textContent = t.priceUsd ? fmtUsd(t.priceUsd, 4) : '—';
  $('mPriceSrc').textContent = t.priceSource ? `via ${t.priceSource}` : '';
  $('mCap').textContent = t.marketCapUsd ? fmtUsd(t.marketCapUsd) : '—';
  $('mVol').textContent = t.volume24hUsd ? fmtUsd(t.volume24hUsd) : '—';
  $('mFdv').textContent = t.fdvUsd ? fmtUsd(t.fdvUsd) : '—';
  const ch24 = r.coin?.change24h ?? null;
  const ch24El = $('mCh24');
  ch24El.textContent = fmtPct(ch24);
  ch24El.className = `m-val ${ch24 === null ? '' : ch24 >= 0 ? 'pos' : 'neg'}`;
  const ch7El = $('mCh7');
  const ch7 = r.coin?.change7d ?? null;
  ch7El.textContent = fmtPct(ch7);
  ch7El.className = `m-val ${ch7 === null ? '' : ch7 >= 0 ? 'pos' : 'neg'}`;

  // 7-day chart.
  const chartCard = $('chartCard');
  if (r.chart7d?.length > 3) {
    chartCard.hidden = false;
    drawChart($('chart'), r.chart7d);
  } else chartCard.hidden = true;

  // Score breakdown.
  $('checks').innerHTML = s.checks.map((c) => {
    const pct = Math.round((c.score / c.weight) * 100);
    const cls = pct >= 70 ? '' : pct >= 40 ? 'mid' : 'low';
    return `<div class="check">
      <div class="check-head"><span>${esc(c.label)}</span><span class="check-score">${c.score}/${c.weight}</span></div>
      <div class="bar ${cls}"><span style="width:${pct}%"></span></div>
      <p><span class="c-val">${esc(c.value)}</span> — ${esc(c.detail)}</p>
    </div>`;
  }).join('');

  // Red flags.
  const flagsCard = $('flagsCard');
  if (s.redFlags.length) {
    flagsCard.hidden = false;
    $('flags').innerHTML = s.redFlags.map((f) => `<li><b>${esc(f.label)}:</b> ${esc(f.detail)}</li>`).join('');
  } else flagsCard.hidden = true;

  // AI take.
  const aiCard = $('aiCard');
  if (r.aiTake) { aiCard.hidden = false; $('aiTake').textContent = r.aiTake; }
  else aiCard.hidden = true;

  // Holders.
  const holdersEl = $('holders');
  const sol = r.solana;
  if (sol.holders?.length) {
    $('holdersNote').textContent = `Top 10 holders control ${sol.topShares.top10 !== null ? `${(sol.topShares.top10 * 100).toFixed(1)}%` : '—'} of supply · largest holder ${sol.topShares.top1 !== null ? `${(sol.topShares.top1 * 100).toFixed(1)}%` : '—'} · via Solana RPC`;
    holdersEl.innerHTML = sol.holders.map((h) => {
      const short = `${h.address.slice(0, 6)}…${h.address.slice(-4)}`;
      const pct = h.share !== null ? h.share * 100 : 0;
      return `<div class="holder-row"><code title="${esc(h.address)}">${esc(short)}</code><div class="holder-bar"><span style="width:${Math.min(100, pct * 3)}%"></span></div><span class="pct">${pct.toFixed(1)}%</span></div>`;
    }).join('');
  } else {
    $('holdersNote').textContent = 'Top-holder data could not be read from the public Solana RPC on this run (rate limits). The holder check was scored neutral — re-run to confirm.';
    holdersEl.innerHTML = '';
  }

  // Pools.
  $('poolsSrc').textContent = r.poolsSource ? `(via ${r.poolsSource})` : '';
  $('poolsBody').innerHTML = (r.pools || []).map((p) => `<tr>
    <td>${esc(p.dex || '')} ${esc(p.name || '')}</td>
    <td class="num">${p.liquidityUsd ? fmtUsd(p.liquidityUsd) : '—'}</td>
    <td class="num">${p.volume24hUsd ? fmtUsd(p.volume24hUsd) : '—'}</td>
    <td class="num">${fmtPct(p.priceChange24h)}</td>
    <td><a href="${esc(p.url)}" target="_blank" rel="noopener">↗</a></td>
  </tr>`).join('') || '<tr><td colspan="5">No pool data available for this token.</td></tr>';

  // Comparables.
  const compCard = $('compCard');
  if (r.comparables?.length) {
    compCard.hidden = false;
    $('compCat').textContent = r.category ? `(category: ${r.category})` : '';
    $('compBody').innerHTML = r.comparables.map((c) => `<tr>
      <td>${c.rank ?? '—'}</td><td>${esc(c.name)} (${esc(c.symbol)})</td>
      <td class="num">${c.priceUsd ? fmtUsd(c.priceUsd, 4) : '—'}</td>
      <td class="num">${c.marketCapUsd ? fmtUsd(c.marketCapUsd) : '—'}</td>
      <td class="num">${fmtPct(c.change24h)}</td>
    </tr>`).join('');
  } else compCard.hidden = true;

  // Sources.
  const srcs = [
    `CoinGecko — ${esc(r.dataSources.coingeckoTier)}${r.dataSources.coingeckoOnchainOk ? ' (onchain lookup OK)' : ' (onchain lookup needs a key for this token)'}: ${esc(t.links.coingecko)}`,
    r.dataSources.dexFallbackUsed ? `DexScreener — fallback price/liquidity: ${esc(t.links.dexscreener)}` : null,
    `Solana RPC — supply, holders, authorities, signatures${r.dataSources.holdersAvailable ? '' : ' (holders unavailable this run)'}: ${esc(t.links.solscan)}`,
  ].filter(Boolean);
  $('sources').innerHTML = srcs.map((x) => `<li>${x}</li>`).join('');
}

function drawChart(svg, points) {
  // points: [{ t, p }] (report shape — objects, not [ts, price] pairs).
  const W = 600, H = 160, PAD = 8;
  const vals = points.map((p) => p.p);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const xy = points.map((pt, i) => {
    const x = PAD + (i / (points.length - 1)) * (W - PAD * 2);
    const y = H - PAD - ((pt.p - min) / span) * (H - PAD * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const up = vals[vals.length - 1] >= vals[0];
  svg.innerHTML = `<polyline points="${xy}" fill="none" stroke="${up ? '#22c55e' : '#ef4444'}" stroke-width="2"/>`;
}

$('copyMemo').addEventListener('click', async () => {
  if (!currentReport) return;
  try {
    await navigator.clipboard.writeText(memoMarkdown(currentReport));
    $('copyMemo').textContent = 'Copied ✓';
    setTimeout(() => { $('copyMemo').textContent = 'Copy memo as Markdown'; }, 2000);
  } catch {
    $('copyMemo').textContent = 'Copy failed — select manually';
  }
});

$('dlJson').addEventListener('click', () => {
  if (!currentReport) return;
  const blob = new Blob([JSON.stringify(currentReport, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `longtail-lens-${currentReport.token.symbol || 'token'}-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});
