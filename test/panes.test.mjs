import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars } from './helpers/harness.mjs';

installHarness();

test('sub-pane budget keeps main chart >= 55% with 4 panes and reports effective heights', () => {
  const chart = createChart({ context: { exposeData: true } }, makeBars(300));
  chart.setOptions({ rsi: { show: true }, macd: { show: true }, stochastic: { show: true }, williamsR: { show: true } });
  const ctx = chart.getContext();
  assert.ok(ctx.subPaneBudget.mainChartPercent >= 0.55);
  assert.ok(ctx.subPaneBudget.requestedTotal > ctx.subPaneBudget.maxTotal);
  for (const id of ['rsi', 'macd', 'stochastic', 'williamsR']) {
    assert.ok(ctx.subPanes[id].effectiveHeightPercent > 0);
  }
  chart.destroy();
});

test('all sub-panes render with the shared layout stack', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true } });
  const layout = chart._subPaneLayout;
  assert.equal(layout.length, 1);
  assert.equal(layout[0].pane.id, 'volume');
  assert.ok(layout[0].height > 0);
  chart.destroy();
});
