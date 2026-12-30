import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathRoot } from './helpers/harness.mjs';

const root = pathRoot;
const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('package metadata and entry points', () => {
  assert.equal(pkg.name, 'axon-charts');
  assert.equal(pkg.type, 'module');
  assert.ok(pkg.files.includes('dist/'));
  assert.ok(fs.existsSync(path.join(root, 'dist/chart.js')));
  assert.ok(fs.existsSync(path.join(root, 'dist/chart.esm.js')));
  assert.ok(fs.existsSync(path.join(root, 'dist/chart.cjs')));
  assert.ok(fs.existsSync(path.join(root, 'dist/index.d.ts')));
});

test('CommonJS require exposes createChart', () => {
  const cjs = require(path.join(root, 'dist/chart.cjs'));
  assert.equal(typeof cjs.createChart, 'function');
  assert.equal(typeof cjs.Chart, 'function');
});

test('ESM import exposes createChart', async () => {
  const esm = await import(path.join(root, 'dist/chart.esm.js'));
  assert.equal(typeof esm.createChart, 'function');
});

test('version references match package.json', () => {
  const v = pkg.version;
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes(`version-${v}-green`), 'README version badge');
  const api = fs.readFileSync(path.join(root, 'docs/API.md'), 'utf8');
  assert.ok(api.includes(`Axon Charts v${v}`), 'API header');
  for (const f of ['html/demo.html', 'html/docs.html', 'html/index.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(html.includes(`v${v}`), `${f} version`);
  }
});
