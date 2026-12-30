import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, lib, createChart, makeBars } from './helpers/harness.mjs';

installHarness();

test('setData is silent; appendBar and prependData notify onDataUpdate once', () => {
  let closes = 0, updates = 0;
  const chart = createChart({ onCandleClose: () => closes++, onDataUpdate: () => updates++ }, makeBars(20));
  assert.equal(closes, 0);
  assert.equal(updates, 0);
  const bars = chart.getData();
  chart.appendBar({ time: bars[bars.length - 1].time + 60000, open: 1, high: 2, low: 0, close: 1, volume: 1 });
  assert.equal(updates, 1);
  chart.prependData(makeBars(5, { start: bars[0].time - 5 * 60000 }));
  assert.equal(updates, 2);
  assert.equal(closes, 0);
  chart.destroy();
});

test('same-candle update (standard + fast) emits onDataUpdate once, no close', () => {
  for (const fast of [false, true]) {
    let closes = 0, updates = 0;
    const bars = makeBars(20);
    const chart = createChart({ onCandleClose: () => closes++, onDataUpdate: () => updates++ }, bars);
    updates = 0; closes = 0;
    const last = { ...bars[bars.length - 1], close: bars[bars.length - 1].close + 0.2 };
    (fast ? chart.updateLastBarFast : chart.updateLastBar).call(chart, last);
    assert.equal(closes, 0);
    assert.equal(updates, 1);
    chart.destroy();
  }
});

test('rollover below capacity emits close + update for standard streaming', () => {
  let closes = [], updates = 0;
  const bars = makeBars(20);
  const chart = createChart({ onCandleClose: b => closes.push(b), onDataUpdate: () => updates++ }, bars);
  updates = 0; closes = [];
  const prev = { ...bars[bars.length - 1] };
  const next = { time: prev.time + 60000, open: 200, high: 201, low: 199, close: 200.5, volume: 1 };
  chart.updateLastBar(next);
  assert.equal(closes.length, 1);
  assert.equal(closes[0].time, prev.time);
  assert.equal(closes[0].close, prev.close);
  assert.equal(updates, 1);
  assert.equal(chart.getData().length, 21);
  chart.destroy();
});


test('auto-scroll follows appended bars', () => {
  const bars = makeBars(50);
  const chart = createChart({}, bars);
  chart.scrollToLatest();
  assert.equal(chart.isAutoScrolling(), true);
  const last = bars[bars.length - 1];
  chart.updateLastBar({ time: last.time + 60000, open: 500, high: 501, low: 499, close: 500.5, volume: 1 });
  assert.equal(chart.isAutoScrolling(), true);
  chart.destroy();
});

test('empty dataset updates initialize without a close event', () => {
  let closes = 0, updates = 0;
  const chart = createChart({ onCandleClose: () => closes++, onDataUpdate: () => updates++ });
  chart.updateLastBar({ time: 1700000000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 });
  assert.equal(closes, 0);
  assert.equal(updates, 1);
  assert.equal(chart.getData().length, 1);
  chart.destroy();
});
