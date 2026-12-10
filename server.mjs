// Local dev server (no dependencies, Node 20+).
//   node server.mjs            -> http://localhost:3000
// Serves the static UI and POST /api/analyze, which runs the same engine
// the CLI uses. Optional env: COINGECKO_API_KEY, GEMINI_API_KEY, PORT.
// The deployed demo is the same static UI hosted on GitHub Pages, where
// the browser calls CoinGecko + Solana RPC directly (see public/app.js).

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { analyzeToken } from './lib/analyze.mjs';

const PORT = Number(process.env.PORT || 3000);
const ROOT = new URL('.', import.meta.url).pathname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'POST' && url.pathname === '/api/analyze') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      try {
        const { input, coingeckoApiKey, geminiApiKey, solanaRpcUrl } = JSON.parse(body || '{}');
        const report = await analyzeToken(input, {
          coingeckoApiKey: coingeckoApiKey || process.env.COINGECKO_API_KEY || '',
          geminiApiKey: geminiApiKey || process.env.GEMINI_API_KEY || '',
          solanaRpcUrl: solanaRpcUrl || process.env.SOLANA_RPC_URL || '',
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(report));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = join(ROOT, decodeURIComponent(path));
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});

server.listen(PORT, () => {
  console.log(`LongTail Lens running at http://localhost:${PORT}`);
  console.log(`CoinGecko key: ${process.env.COINGECKO_API_KEY ? 'set (Analyst tier)' : 'not set (public tier)'}`);
  console.log(`Gemini key: ${process.env.GEMINI_API_KEY ? 'set' : 'not set (deterministic memo only)'}`);
});
