import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewriteHtml, startServer } from '../scripts/dev-server.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathRoot } from './helpers/harness.mjs';

test('rewriteHtml replaces only real pinned CDN script tags', () => {
  const src = fs.readFileSync(path.join(pathRoot, 'html/examples.html'), 'utf8');
  const out = rewriteHtml(src, '123');
  assert.ok(out.includes('<script src="/dist/chart.js?v=123"></script>'));
  assert.ok(!/src="https:\/\/unpkg\.com\/axon-charts@/.test(out));
  // Repository file must remain untouched with its production pin
  assert.ok(src.includes('https://unpkg.com/axon-charts@'));
  // Documentation code examples (escaped) must remain unchanged
  const docs = '<pre><code>&lt;script src="https://unpkg.com/axon-charts/dist/chart.js"&gt;&lt;/script&gt;</code></pre>';
  assert.equal(rewriteHtml(docs, '1'), docs);
});

test('dev server serves rewritten pages and local dist', async () => {
  const { server, port, host } = await startServer({ port: 0 });
  try {
    const page = await fetch(`http://${host}:${port}/examples.html`).then(r => r.text());
    assert.ok(page.includes('<script src="/dist/chart.js?v='));
    assert.ok(page.includes('local preview') === false);
    const js = await fetch(`http://${host}:${port}/dist/chart.js`);
    assert.equal(js.status, 200);
    assert.ok((await js.text()).includes('Axon Charts v'));
  } finally {
    await new Promise(r => server.close(r));
  }
});
