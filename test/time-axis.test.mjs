import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars, clearOps, ops } from './helpers/harness.mjs';

installHarness();

function verticalLineXs() {
  const xs = [];
  for (let i = 0; i < ops.length - 1; i++) {
    const a = ops[i], b = ops[i + 1];
    if (a.op === 'moveTo' && b.op === 'lineTo' && Math.abs(a.args[1]) < 0.01 && b.args[1] >= 300 && Math.abs(a.args[0] - b.args[0]) < 0.01) {
      xs.push(Math.round(a.args[0]));
    }
  }
  return xs;
}
function labelTexts() {
  return ops.filter(o => o.op === 'fillText').map(o => String(o.args[0]));
}

test('intraday 15m chart draws vertical grid lines and time labels', () => {
  clearOps();
  const chart = createChart({ timeScale: { timezone: 'UTC' } }, makeBars(200, { interval: 15 * 60000 }));
  chart.render();
  const xs = verticalLineXs();
  assert.ok(xs.length > 0, 'vertical grid lines expected');
  assert.ok(labelTexts().length > 0, 'time labels expected');
  chart.destroy();
});

test('invalid timezone falls back without throwing', () => {
  assert.doesNotThrow(() => {
    const chart = createChart({ timeScale: { timezone: 'Not/AZone' } }, makeBars(50, { interval: 60000 }));
    chart.render();
    chart.destroy();
  });
});
