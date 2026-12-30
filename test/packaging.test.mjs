import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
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
  assert.ok(pkg.files.includes('LICENSE'));
  assert.ok(pkg.files.includes('NOTICE'));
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

function parseVer(s) { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(s); return m ? { major: +m[1], minor: +m[2], patch: +m[3] } : null; }
// Release convention: the version-bump commit updates package.json first while
// docs still reference the previous version; the reference commit then updates
// docs. Both intermediate and final states must satisfy consistency.
function versionsCompatible(pkgVersion, docVersion) {
  const p = parseVer(pkgVersion), d = parseVer(docVersion);
  if (!p || !d || p.major !== d.major) return false;
  if (p.minor === d.minor && p.patch === d.patch) return true;
  if (p.minor === d.minor && p.patch === d.patch + 1) return true;
  if (p.minor === d.minor + 1 && p.patch === 0) return true;
  return false;
}

test('version references are consistent and accommodate the two-commit release flow', () => {
  assert.equal(versionsCompatible('1.8.1', '1.8.0'), true);
  assert.equal(versionsCompatible('1.8.1', '1.8.1'), true);
  assert.equal(versionsCompatible('1.9.0', '1.8.1'), true);
  assert.equal(versionsCompatible('1.8.1', '1.8.2'), false);
  assert.equal(versionsCompatible('2.0.0', '1.8.0'), false);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const badge = /version-(\d+\.\d+\.\d+)-green/.exec(readme);
  assert.ok(badge, 'README version badge');
  const docV = badge[1];
  assert.ok(versionsCompatible(pkg.version, docV), `package ${pkg.version} vs docs ${docV}`);
  const api = fs.readFileSync(path.join(root, 'docs/API.md'), 'utf8');
  assert.ok(api.includes(`Axon Charts v${docV}`), 'API header');
  assert.ok(api.includes(`version: '${docV}'`), 'API version examples');
  const settings = fs.readFileSync(path.join(root, 'docs/SETTINGS.md'), 'utf8');
  assert.ok(settings.includes(`Axon Charts v${docV}`), 'SETTINGS header');
  const llm = fs.readFileSync(path.join(root, 'docs/LLM.md'), 'utf8');
  assert.ok(llm.includes(`"version": "${docV}"`), 'LLM context version example');
  for (const f of ['html/demo.html', 'html/docs.html', 'html/index.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(html.includes(`v${docV}`), `${f} version`);
  }
  for (const f of ['html/demo.html', 'html/examples.html', 'html/bench.html', 'html/index.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(html.includes(`axon-charts@${docV}/dist/chart.js`), `${f} CDN pin matches docs version`);
  }
});


test('npm pack contents include distribution files and NOTICE, exclude dev files', () => {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const info = JSON.parse(r.stdout)[0];
  const files = info.files.map(f => f.path.replace(/\\/g, '/'));
  for (const required of ['dist/chart.js', 'dist/chart.esm.js', 'dist/chart.cjs', 'dist/index.d.ts', 'LICENSE', 'NOTICE', 'README.md', 'CHANGELOG.md', 'package.json']) {
    assert.ok(files.includes(required), `missing ${required}`);
  }
  for (const f of files) {
    assert.ok(!f.startsWith('src/'), `source leaked: ${f}`);
    assert.ok(!f.startsWith('test/'), `tests leaked: ${f}`);
    assert.ok(!f.startsWith('scripts/'), `dev script leaked: ${f}`);
    assert.ok(!f.startsWith('html/'), `html leaked: ${f}`);
    assert.ok(!f.startsWith('.github/'), `CI leaked: ${f}`);
    assert.ok(!f.endsWith('.png') || f.startsWith('dist/'), `artifact leaked: ${f}`);
  }
});


test('generated declarations compile for a strict TypeScript consumer (AX-18)', () => {
  const tsc = path.join(root, 'node_modules', '.bin', 'tsc');
  const r = spawnSync(tsc, [
    '--noEmit', '--strict', '--skipLibCheck',
    '--moduleResolution', 'bundler', '--module', 'ES2020', '--target', 'ES2020',
    '--lib', 'ES2020,DOM', 'test/types-consumer.ts'
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The DataManager return type must remain void in the published declarations.
  const dts = fs.readFileSync(path.join(root, 'dist/core/data.d.ts'), 'utf8');
  assert.match(dts, /updateLastBar\(bar: Bar\): void;/);
});
