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


test('snapshot objects are isolated from live chart and caller input (AX-09)', () => {
  const bars = makeBars(30);
  const originalClose = bars[0].close;
  const chart = createChart({}, bars);
  chart.addDrawing({ id: 'd1', type: 'box', time: bars[2].time, price: 102, time2: bars[8].time, price2: 105, color: '#fff', data: { fill: 'rgba(1,2,3,0.2)', lines: ['a'] } });
  const snap = chart.saveState();
  // Live edits do not alter the snapshot
  chart.getDrawings()[0].price = 999;
  chart.getDrawings()[0].data.fill = 'red';
  chart.getData()[0].close = 12345;
  assert.equal(snap.drawings[0].price, 102);
  assert.equal(snap.drawings[0].data.fill, 'rgba(1,2,3,0.2)');
  assert.equal(snap.data[0].close, originalClose);
  // Snapshot edits do not alter the live chart
  snap.drawings[0].price = 777;
  snap.drawings[0].data.fill = 'blue';
  snap.data[0].close = -1;
  assert.equal(chart.getDrawings()[0].price, 999);
  assert.equal(chart.getDrawings()[0].data.fill, 'red');
  assert.equal(chart.getData()[0].close, 12345);

  // Loading a snapshot isolates the chart from later input mutation
  const source = chart.saveState();
  const chart2 = createChart();
  chart2.loadState(source);
  source.drawings[0].price = 1;
  source.data[0].close = -99;
  source.options.layout.background = '#000000';
  assert.equal(chart2.getDrawings()[0].price, 999);
  assert.equal(chart2.getData()[0].close, 12345);
  assert.equal(chart2.getOptions().layout.background, '#1a1a1a');
  // JSON round-trip remains functional
  const json = JSON.parse(JSON.stringify(snap));
  const chart3 = createChart();
  chart3.loadState(json);
  assert.equal(chart3.getData().length, 30);
  assert.equal(chart3.getDrawings().length, 1);
  chart.destroy(); chart2.destroy(); chart3.destroy();
});
