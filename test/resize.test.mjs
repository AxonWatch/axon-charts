import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars } from './helpers/harness.mjs';

installHarness();

function windowOf(c) { return c.getContext().viewport.visibleRange; }

test('hidden-container resize preserves pinned viewport and gradual shrink does not corrupt', () => {
  const bars = makeBars(200);
  const chart = createChart({}, bars);
  chart.timeScale().setVisibleRange(bars[40].time, bars[120].time);
  chart.refreshAutoScrollState();
  const before = windowOf(chart);
  // hide (1px) and show
  chart.resize(1, 400); chart.resize(800, 400);
  assert.deepEqual(windowOf(chart), before);
  // gradual shrink through degenerate widths then return at a different size
  chart.resize(40, 400); chart.resize(20, 400); chart.resize(5, 400); chart.resize(600, 400);
  const after = windowOf(chart);
  assert.equal(after.fromTime, before.fromTime, 'anchor kept, no future jump');
  assert.ok(after.fromTime <= before.fromTime + 2 * 60000);
  // hidden show cycle at the same size preserves the window exactly
  chart.resize(1, 400); chart.resize(600, 400);
  assert.equal(windowOf(chart).fromTime, after.fromTime);
  chart.destroy();
});
