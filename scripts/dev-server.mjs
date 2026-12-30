#!/usr/bin/env node
// Local development preview server.
// Serves html/ at http://127.0.0.1:4173/ and the locally built dist/ bundle,
// rewriting only the real production <script src="https://unpkg.com/axon-charts@.../dist/chart.js">
// tags in the served HTML to /dist/chart.js?v=<mtime>. Repository HTML files and
// production CDN pins are never modified.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlRoot = path.join(root, 'html');
const distRoot = path.join(root, 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};
const CDN_SCRIPT_RE = /<script\s+[^>]*src=["']https:\/\/unpkg\.com\/axon-charts@[^"']+\/dist\/chart\.js["'][^>]*><\/script>/g;

export function rewriteHtml(html, rev) {
  return html.replace(CDN_SCRIPT_RE, `<script src="/dist/chart.js?v=${rev}"></script>`);
}

export function startServer({ port = Number(process.env.PORT) || 4173, host = '127.0.0.1' } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const server = http.createServer((req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
      if (safe.startsWith('/dist/')) {
        const file = path.join(distRoot, safe.slice('/dist/'.length));
        if (!file.startsWith(distRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(fs.readFileSync(file));
        return;
      }
      const rel = safe === '/' ? 'index.html' : safe.replace(/^\/+/, '');
      const file = path.join(htmlRoot, rel);
      if (!file.startsWith(htmlRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      const ext = path.extname(file);
      if (ext === '.html') {
        const rev = Math.trunc(Math.max(
          fs.statSync(path.join(distRoot, 'chart.js')).mtimeMs,
          fs.statSync(path.join(root, 'src/index.ts')).mtimeMs
        ));
        const body = rewriteHtml(fs.readFileSync(file, 'utf8'), rev);
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
        res.end(body);
        return;
      }
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(file));
    } catch (e) {
      res.writeHead(500); res.end('dev server error: ' + e.message);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      console.log(`Axon Charts local preview — LOCAL build v${pkg.version}`);
      console.log(`  http://${host}:${server.address().port}/  (html/demo.html, examples.html, bench.html, index.html)`);
      console.log(`  library: /dist/chart.js (rebuilt from src/; production pages keep pinned CDN builds)`);
      resolve({ server, port: server.address().port, host });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch(e => { console.error(e); process.exit(1); });
}
