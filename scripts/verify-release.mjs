#!/usr/bin/env node
// Strict final release verification: requires exact version agreement across
// package metadata, docs, hosted pages, CDN pins, built bundles and CHANGELOG.
// Run explicitly during release preparation (`npm run verify:release`) after
// both the version-bump and reference-update commits (not part of intermediate
// npm test runs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

export function verifyRelease(root) {
  const errors = [];
  const pkg = JSON.parse(read(root, 'package.json'));
  const v = pkg.version;
  if (!/^\d+\.\d+\.\d+$/.test(v)) errors.push(`package.json version invalid: ${v}`);

  const lock = JSON.parse(read(root, 'package-lock.json'));
  if (lock.version !== v) errors.push(`package-lock.json version ${lock.version} != ${v}`);
  if (lock.packages && lock.packages[''] && lock.packages[''].version !== v) errors.push(`package-lock packages[""] version ${lock.packages[''].version} != ${v}`);

  const readme = read(root, 'README.md');
  const badge = /version-(\d+\.\d+\.\d+)-green/.exec(readme);
  if (!badge) errors.push('README version badge missing');
  else if (badge[1] !== v) errors.push(`README version badge ${badge[1]} != ${v}`);

  const api = read(root, 'docs/API.md');
  if (!api.includes(`Axon Charts v${v}`)) errors.push(`docs/API.md header/examples != v${v}`);
  const settings = read(root, 'docs/SETTINGS.md');
  if (!settings.includes(`Axon Charts v${v}`)) errors.push(`docs/SETTINGS.md header != v${v}`);
  const llm = read(root, 'docs/LLM.md');
  if (!llm.includes(`"version": "${v}"`)) errors.push(`docs/LLM.md context version != ${v}`);

  const html = {
    demo: read(root, 'html/demo.html'),
    docs: read(root, 'html/docs.html'),
    index: read(root, 'html/index.html'),
    examples: read(root, 'html/examples.html'),
    bench: read(root, 'html/bench.html')
  };
  if (!html.demo.includes(`v${v}`)) errors.push('html/demo.html version badge mismatch');
  if (!html.docs.includes(`v${v}`)) errors.push('html/docs.html version mismatch');
  if (!html.index.includes(`v${v}`)) errors.push('html/index.html version badge mismatch');
  for (const name of ['demo', 'index', 'examples', 'bench']) {
    const pins = [...html[name].matchAll(/axon-charts@(\d+\.\d+\.\d+)\/dist\/chart\.js/g)].map(m => m[1]);
    if (pins.length === 0) errors.push(`html/${name}.html missing pinned CDN script`);
    for (const pin of pins) if (pin !== v) errors.push(`html/${name}.html CDN pin ${pin} != ${v}`);
  }

  for (const f of ['dist/chart.js', 'dist/chart.esm.js', 'dist/chart.cjs']) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) { errors.push(`${f} missing (run npm run build)`); continue; }
    const content = fs.readFileSync(p, 'utf8');
    if (!content.includes(`Axon Charts v${v}`)) errors.push(`${f} bundle banner version != ${v}`);
    if (!content.includes(`version:"${v}"`)) errors.push(`${f} runtime version != ${v}`);
  }

  const changelog = read(root, 'CHANGELOG.md');
  const header = new RegExp(`^## \\[${v.replace(/\./g, '\\.')}\\] - (\\d{4}-\\d{2}-\\d{2})$`, 'm');
  if (!header.test(changelog)) errors.push(`CHANGELOG.md missing dated release header for ${v} (not UNRELEASED)`);

  return errors;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = process.argv.includes('--root') ? path.resolve(process.argv[process.argv.indexOf('--root') + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const errors = verifyRelease(root);
  if (errors.length) {
    console.error('verify:release FAILED:');
    for (const e of errors) console.error(' - ' + e);
    process.exit(1);
  }
  console.log(`verify:release PASS — all version references match ${JSON.parse(read(root, 'package.json')).version}`);
}
