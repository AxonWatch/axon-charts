import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, lib, createChart, makeBars } from './helpers/harness.mjs';

installHarness();

test('saveState/loadState preserves data, options, drawings and viewport', () => {
  const bars = makeBars(60);
  const chart = createChart({ layout: { background: '#112233' } }, bars);
  chart.addDrawing({ id: 'd1', type: 'hline', price: 100, color: '#fff', data: { label: 'L' } });
  const snap = chart.saveState();
  assert.equal(snap.version, '1.1.0');
  assert.equal(snap.data.length, 60);
  const chart2 = createChart();
  chart2.loadState(snap);
  assert.equal(chart2.getData().length, 60);
  assert.equal(chart2.getOptions().layout.background, '#112233');
  assert.equal(chart2.getDrawings().length, 1);
  chart.destroy(); chart2.destroy();
});

test('migrateSnapshot upgrades v1.0 snapshots', () => {
  const old = { version: '1.0.0', options: {}, data: [], viewport: {} };
  const out = lib.migrateSnapshot(old);
  assert.equal(out.version, '1.1.0');
  assert.deepEqual(out.drawings, []);
  assert.deepEqual(out.overlays, []);
});
