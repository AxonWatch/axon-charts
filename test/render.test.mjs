import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars, clearOps, ops } from './helpers/harness.mjs';

installHarness();

test('all six series types render without error and produce draw operations', () => {
  for (const type of ['candlestick', 'line', 'area', 'bar', 'heiken-ashi', 'hollow']) {
    clearOps();
    const chart = createChart({ series: { type } }, makeBars(80));
    chart.render();
    assert.ok(ops.some(o => o.op === 'fillRect' || o.op === 'stroke' || o.op === 'fill' || o.op === 'lineTo'), type);
    chart.destroy();
  }
});

test('linear, logarithmic, percentage and reverse price scale modes render', () => {
  for (const mode of ['linear', 'logarithmic', 'percentage']) {
    for (const reverse of [false, true]) {
      clearOps();
      const chart = createChart({ priceScale: { mode, reverse } }, makeBars(80));
      assert.doesNotThrow(() => chart.render(), `${mode}/${reverse}`);
      assert.ok(ops.length > 0);
      chart.destroy();
    }
  }
});
