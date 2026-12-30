import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, lib, createChart, makeBars } from './helpers/harness.mjs';

function nextBar(prev, close = 200) {
  return { time: prev.time + 60000, open: close, high: close + 1, low: close - 1, close: close + 0.5, volume: 1 };
}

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


test('candle-close fires at maxBars capacity (standard + fast)', () => {
  for (const fast of [false, true]) {
    const bars = makeBars(3);
    let closes = [], updates = 0;
    const chart = createChart({
      data: { maxBars: 3, autoCleanup: true },
      onCandleClose: b => closes.push(b),
      onDataUpdate: () => updates++
    }, bars);
    updates = 0; closes = [];
    const prevLast = { ...bars[2] };
    (fast ? chart.updateLastBarFast : chart.updateLastBar).call(chart, nextBar(bars[2]));
    assert.equal(closes.length, 1, 'fast=' + fast);
    assert.equal(closes[0].time, prevLast.time);
    assert.equal(closes[0].close, prevLast.close);
    assert.equal(updates, 1);
    assert.equal(chart.getData().length, 3);
    assert.equal(chart.getData()[2].time, prevLast.time + 60000);
    chart.destroy();
  }
});

test('callback matrix is consistent across standard and fast streaming', () => {
  for (const fast of [false, true]) {
    const method = fast ? 'updateLastBarFast' : 'updateLastBar';
    // initial live candle on an empty chart
    let closes = [], updates = 0;
    let chart = createChart({ onCandleClose: b => closes.push(b), onDataUpdate: () => updates++ });
    chart[method]({ time: 1700000000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 });
    assert.equal(closes.length, 0, method + ' initial close');
    assert.equal(updates, 1, method + ' initial update');
    chart.destroy();

    // same-candle update
    let bars = makeBars(5);
    chart = createChart({ onCandleClose: b => closes.push(b), onDataUpdate: () => updates++ }, bars);
    closes = []; updates = 0;
    chart[method]({ ...bars[4], close: bars[4].close + 0.1 });
    assert.equal(closes.length, 0, method + ' same close');
    assert.equal(updates, 1, method + ' same update');
    // rollover
    chart[method](nextBar(bars[4]));
    assert.equal(closes.length, 1, method + ' rollover close');
    assert.equal(updates, 2, method + ' rollover update');
    chart.destroy();
  }
});

test('fast rollover delivers close then update', () => {
  const bars = makeBars(5);
  const log = [];
  const chart = createChart({
    onCandleClose: () => log.push('close'),
    onDataUpdate: () => log.push('update')
  }, bars);
  log.length = 0;
  chart.updateLastBarFast(nextBar(bars[4]));
  assert.deepEqual(log, ['close', 'update']);
  chart.destroy();
});

test('callback ordering: close before render/update, update after render for standard', () => {
  const bars = makeBars(5);
  const log = [];
  const chart = createChart({
    onCandleClose: () => log.push('close'),
    onDataUpdate: () => log.push('update')
  }, bars);
  log.length = 0;
  chart.updateLastBar(nextBar(bars[4]));
  assert.deepEqual(log, ['close', 'update']);
  chart.destroy();
});

test('100 consecutive rollovers at maxBars keep the latest bar and right gap stable', () => {
  const maxBars = 50;
  const bars = makeBars(maxBars);
  let closes = 0;
  const chart = createChart({ data: { maxBars, autoCleanup: true }, onCandleClose: () => closes++ }, bars);
  chart.scrollToLatest();
  const chartArea = chart.state.w - chart.state.axisWidth;
  const rightGap = chart.state.rightGap;
  const expectedRightEdge = chartArea - rightGap - 1;
  let last = bars[bars.length - 1];
  const offsets = [];
  for (let i = 0; i < 100; i++) {
    last = nextBar(last, 200 + i);
    chart.updateLastBar(last);
    const data = chart.getData();
    assert.equal(data.length, maxBars);
    assert.equal(data[data.length - 1].time, last.time);
    const edge = data.length * chart.state.barWidth + chart.state.offsetX;
    assert.ok(Math.abs(edge - expectedRightEdge) < 1e-6, `edge drift at iteration ${i}: ${edge} vs ${expectedRightEdge}`);
    offsets.push(chart.state.offsetX);
  }
  assert.equal(closes, 100);
  assert.equal(chart.isAutoScrolling(), true);
  assert.equal(new Set(offsets.map(o => o.toFixed(6))).size, 1);
  chart.destroy();
});

test('historical viewport timestamps stay stable across evictions', () => {
  const maxBars = 100;
  const bars = makeBars(maxBars);
  const chart = createChart({ data: { maxBars, autoCleanup: true } }, bars);
  chart.timeScale().setVisibleRange(bars[20].time, bars[50].time);
  // ensure pinned follow state matches the view
  chart.refreshAutoScrollState();
  assert.equal(chart.isAutoScrolling(), false);
  const before = chart.getContext().viewport.visibleRange;
  let last = bars[bars.length - 1];
  for (let i = 0; i < 10; i++) {
    last = nextBar(last, 300 + i);
    chart.updateLastBar(last);
  }
  const after = chart.getContext().viewport.visibleRange;
  assert.equal(after.fromTime, before.fromTime);
  assert.equal(after.toTime, before.toTime);
  assert.equal(chart.isAutoScrolling(), false);
  chart.destroy();
});

test('100 rollovers via fast path at maxBars do not drift or lose close events', () => {
  const maxBars = 40;
  const bars = makeBars(maxBars);
  let closes = 0;
  const chart = createChart({ data: { maxBars, autoCleanup: true }, onCandleClose: () => closes++ }, bars);
  chart.scrollToLatest();
  let last = bars[bars.length - 1];
  for (let i = 0; i < 100; i++) {
    last = nextBar(last, 400 + i);
    chart.updateLastBarFast(last);
  }
  assert.equal(closes, 100);
  const edge = chart.getData().length * chart.state.barWidth + chart.state.offsetX;
  assert.ok(Math.abs(edge - (chart.state.w - chart.state.axisWidth - chart.state.rightGap - 1)) < 1e-6);
  chart.destroy();
});


test('numeric validation rejects non-finite OHLC fields and invalid volume, allows absent volume', () => {
  const bars = makeBars(5);
  const chart = createChart({}, bars);
  const base = { time: bars[4].time, open: 1, high: 2, low: 0.5, close: 1.5 };
  for (const field of ['time', 'open', 'high', 'low', 'close']) {
    assert.throws(() => chart.updateLastBar({ ...base, [field]: Infinity }), /finite number/, field);
    assert.throws(() => chart.updateLastBar({ ...base, [field]: NaN }), /finite number/, field);
  }
  assert.throws(() => chart.updateLastBar({ ...base, volume: Infinity }), /volume/);
  assert.throws(() => chart.updateLastBar({ ...base, volume: NaN }), /volume/);
  assert.doesNotThrow(() => chart.updateLastBar({ ...base, volume: undefined }));
  assert.doesNotThrow(() => chart.updateLastBar({ ...base, volume: null }));
  assert.throws(() => chart.setData([{ ...base, time: 1, close: Infinity }]), /finite number/);
  chart.destroy();
});
