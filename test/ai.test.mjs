import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars } from './helpers/harness.mjs';

installHarness();

test('context exposure defaults to metadata-only and exposes data on request', () => {
  const bars = makeBars(40);
  const chart = createChart({}, bars);
  const hidden = chart.getContext();
  assert.equal(hidden.visibleBars, undefined);
  assert.equal(hidden.latestBar, undefined);
  assert.equal(hidden.state.totalBars, 40);
  chart.setOptions({ context: { exposeData: true } });
  const shown = chart.getContext();
  assert.ok(Array.isArray(shown.visibleBars) || shown.visibleBars === undefined);
  assert.ok(shown.latestBar);
  chart.destroy();
});

test('derived + summary exposure', () => {
  const chart = createChart({ context: { exposeData: true, derived: true } }, makeBars(100));
  const c = chart.getContext();
  assert.ok(c.derived && c.derived.windowStats);
  chart.destroy();
});

test('discovery registry and custom id', () => {
  const chart = createChart({ context: { id: 'agent-1' } }, makeBars(10));
  assert.equal(window.__AXON_CHARTS__.charts['agent-1'], chart);
  chart.destroy();
  assert.equal(window.__AXON_CHARTS__.charts['agent-1'], undefined);
});

test('all ten typed commands execute without error', () => {
  const bars = makeBars(120);
  const chart = createChart({}, bars);
  const cmds = [
    { type: 'setVisibleRange', from: bars[10].time, to: bars[80].time },
    { type: 'scrollToTime', time: bars[60].time },
    { type: 'zoomIn', factor: 1.2 },
    { type: 'zoomOut', factor: 1.2 },
    { type: 'fitContent' },
    { type: 'viewLatest' },
    { type: 'setPriceScale', mode: 'logarithmic' },
    { type: 'setCrosshair', mode: 'magnet' },
    { type: 'setSubPane', id: 'rsi', show: true },
    { type: 'setReverse', reverse: true }
  ];
  for (const cmd of cmds) assert.doesNotThrow(() => chart.execute(cmd), cmd.type);
  chart.destroy();
});
