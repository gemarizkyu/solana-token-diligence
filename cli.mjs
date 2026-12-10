// CLI: node cli.mjs <mint-or-symbol> [--json] [--key COINGECKO_KEY] [--gemini KEY] [--rpc SOLANA_RPC_URL]
// Prints the due-diligence memo as Markdown (or raw JSON with --json).
// No keys are required: the public CoinGecko tier + public Solana RPC
// are enough for a complete memo. Keys only unlock extra depth.

import { analyzeToken, memoMarkdown } from './lib/analyze.mjs';
import { readFileSync, existsSync } from 'node:fs';

function loadEnv() {
  if (!existsSync('.env')) return {};
  const out = {};
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith('--'));
const json = args.includes('--json');
const keyIdx = args.indexOf('--key');
const gemIdx = args.indexOf('--gemini');
const rpcIdx = args.indexOf('--rpc');
const env = loadEnv();

if (!input) {
  console.error('Usage: node cli.mjs <solana-mint-or-ticker> [--json] [--key COINGECKO_KEY] [--gemini GEMINI_KEY] [--rpc SOLANA_RPC_URL]');
  console.error('Examples: node cli.mjs BONK   |   node cli.mjs So11111111111111111111111111111111111111112');
  process.exit(2);
}

const t0 = Date.now();
try {
  const report = await analyzeToken(input, {
    coingeckoApiKey: keyIdx >= 0 ? args[keyIdx + 1] : env.COINGECKO_API_KEY || '',
    geminiApiKey: gemIdx >= 0 ? args[gemIdx + 1] : env.GEMINI_API_KEY || '',
    solanaRpcUrl: rpcIdx >= 0 ? args[rpcIdx + 1] : env.SOLANA_RPC_URL || '',
  });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(memoMarkdown(report));
    console.log('');
    console.log(`(analysis took ${((Date.now() - t0) / 1000).toFixed(1)}s · CoinGecko tier: ${report.dataSources.coingeckoTier})`);
  }
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
