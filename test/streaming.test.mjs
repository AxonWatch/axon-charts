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


function assertValidViewport(chart, label) {
  const ctx = chart.getContext();
  const r = ctx.viewport.visibleRange;
  const len = chart.getData().length;
  assert.ok(Number.isFinite(r.fromIndex) && Number.isFinite(r.toIndex), `${label}: index finite`);
  assert.ok(r.fromIndex >= 0 && r.fromIndex <= len - 1, `${label}: fromIndex ${r.fromIndex} in [0,${len - 1}]`);
  assert.ok(r.toIndex >= r.fromIndex && r.toIndex <= len - 1, `${label}: toIndex ${r.toIndex} >= fromIndex ${r.fromIndex} (len ${len})`);
  assert.ok(Number.isFinite(r.fromTime), `${label}: fromTime finite`);
  assert.ok(Number.isFinite(r.toTime), `${label}: toTime finite`);
  assert.ok(Number.isFinite(chart.state.offsetX), `${label}: offset finite`);
}

test('AX-16: historical viewport stays valid across long eviction runs (standard/fast/append)', () => {
  const maxBars = 100;
  const checkpoints = [10, 20, 50, 60, 100, 110, 500];
  const methods = ['updateLastBar', 'updateLastBarFast', 'appendBar'];
  const visibleRanges = [{ from: 20, to: 50 }, { from: 20, to: 80 }];
  const observedWidths = new Set();
  for (const method of methods) {
    for (let wi = 0; wi < visibleRanges.length; wi++) {
      const vr = visibleRanges[wi];
      const bw = wi;
      const bars = makeBars(maxBars);
      const chart = createChart({ data: { maxBars, autoCleanup: true } }, bars);
      chart.timeScale().setVisibleRange(bars[vr.from].time, bars[vr.to].time);
      chart.refreshAutoScrollState();
      observedWidths.add(chart.timeScale().getBarSpacing().toFixed(3));
      assert.equal(chart.isAutoScrolling(), false, `${method}/${bw}: pinned`);
      let last = bars[bars.length - 1];
      let next = 0;
      for (let i = 1; i <= 500; i++) {
        last = nextBar(last, 300 + i);
        chart[method](last);
        if (i === checkpoints[next]) {
          const label = `${method}/bw${bw}/evictions${i}`;
          assertValidViewport(chart, label);
          assert.equal(chart.getData().length, maxBars);
          if (i >= 60) {
            // Once the original visible window is fully evicted, the earliest
            // retained data is accessible again (bounded fallback, no empty view).
            const r = chart.getContext().viewport.visibleRange;
            assert.equal(r.fromIndex, 0, `${label}: fallback to earliest retained`);
            assert.ok(chart.state.offsetX >= -chart.state.barWidth && chart.state.offsetX <= (chart.state.w - chart.state.axisWidth), `${label}: bounded offset ${chart.state.offsetX}`);
          }
          next++;
        }
      }
      // User can still return to the latest candle normally
      chart.scrollToLatest();
      assert.equal(chart.isAutoScrolling(), true);
      const latest = chart.getData()[chart.getData().length - 1];
      assert.equal(chart.getContext().viewport.visibleRange.toTime, latest.time);
      assertValidViewport(chart, method + '/latest');
      chart.destroy();
    }
  }
  assert.equal(observedWidths.size, 2, 'test exercised two genuinely different effective candle widths: ' + [...observedWidths]);
});

test('AX-16: historical viewport with retention smaller than visible capacity and autoScroll disabled', () => {
  // Retention smaller than the visible candle capacity
  {
    const bars = makeBars(10);
    const chart = createChart({ data: { maxBars: 10, autoCleanup: true }, timeScale: { barSpacing: 8 } }, bars);
    chart.timeScale().setVisibleRange(bars[2].time, bars[8].time);
    chart.refreshAutoScrollState();
    let last = bars[9];
    for (let i = 0; i < 80; i++) {
      last = nextBar(last, 500 + i);
      chart.updateLastBar(last);
      if (i % 10 === 9) assertValidViewport(chart, 'small-maxBars/' + i);
    }
    assertValidViewport(chart, 'small-maxBars/final');
    chart.destroy();
  }
  // Auto-scroll option disabled while viewing historical data
  {
    const bars = makeBars(100);
    const chart = createChart({ data: { maxBars: 100, autoCleanup: true }, behavior: { autoScroll: false } }, bars);
    chart.timeScale().setVisibleRange(bars[20].time, bars[50].time);
    chart.refreshAutoScrollState();
    assert.equal(chart.isAutoScrolling(), false);
    let last = bars[99];
    for (let i = 0; i < 120; i++) {
      last = nextBar(last, 900 + i);
      chart.updateLastBar(last);
      if (i % 20 === 19) assertValidViewport(chart, 'autoScroll-off/' + i);
    }
    assertValidViewport(chart, 'autoScroll-off/final');
    assert.equal(chart.isAutoScrolling(), false);
    chart.destroy();
  }
});


test('retention limit of one bar and autoCleanup disabled streaming', () => {
  // maxBars = 1
  {
    const bars = makeBars(1);
    let closes = 0, updates = 0;
    const chart = createChart({ data: { maxBars: 1, autoCleanup: true }, onCandleClose: () => closes++, onDataUpdate: () => updates++ }, bars);
    updates = 0; closes = 0;
    let last = bars[0];
    for (let i = 0; i < 5; i++) {
      last = nextBar(last, 200 + i);
      chart.updateLastBar(last);
    }
    assert.equal(chart.getData().length, 1);
    assert.equal(chart.getData()[0].time, last.time);
    assert.equal(closes, 5);
    assert.equal(updates, 5);
    assertValidViewport(chart, 'maxBars1');
    chart.destroy();
  }
  // autoCleanup disabled: data grows past maxBars and rollover callbacks still fire
  {
    const bars = makeBars(3);
    let closes = 0;
    const chart = createChart({ data: { maxBars: 3, autoCleanup: false }, onCandleClose: () => closes++ }, bars);
    let last = bars[2];
    for (let i = 0; i < 5; i++) {
      last = nextBar(last, 400 + i);
      chart.updateLastBar(last);
    }
    assert.equal(chart.getData().length, 8);
    assert.equal(closes, 5);
    assertValidViewport(chart, 'autoCleanupOff');
    chart.destroy();
  }
});


test('AX-19: historical viewport settles at a stable oldest boundary without contraction/reset cycles', () => {
  const maxBars = 100;
  const bars = makeBars(maxBars);
  const chart = createChart({ data: { maxBars, autoCleanup: true } }, bars);
  chart.timeScale().setVisibleRange(bars[20].time, bars[50].time);
  chart.refreshAutoScrollState();
  assert.equal(chart.isAutoScrolling(), false);
  const zoom = chart.state.barWidth;
  let last = bars[bars.length - 1];
  let stableOffset = null;
  let stableSpan = null;
  const spans = [];
  for (let i = 1; i <= 200; i++) {
    last = nextBar(last, 700 + i);
    chart.updateLastBar(last);
    assertValidViewport(chart, 'AX19/' + i);
    assert.equal(chart.state.barWidth, zoom, 'zoom unchanged at ' + i);
    assert.equal(chart.isAutoScrolling(), false, 'stays non-following');
    const r = chart.getContext().viewport.visibleRange;
    const span = r.toIndex - r.fromIndex + 1;
    spans.push(span);
    if (stableOffset === null && chart.state.offsetX >= 0) {
      stableOffset = chart.state.offsetX;
      stableSpan = span;
    }
    if (stableOffset !== null) {
      assert.equal(chart.state.offsetX, stableOffset, 'no displacement after boundary at eviction ' + i);
      assert.equal(span, stableSpan, 'no contraction/reset cycle at eviction ' + i);
    }
  }
  assert.ok(stableOffset !== null, 'reached stable historical boundary');
  assert.ok(stableSpan >= 30, 'stable populated viewport: ' + stableSpan);
  // Return to latest still works
  chart.scrollToLatest();
  assert.equal(chart.isAutoScrolling(), true);
  assert.equal(chart.getContext().viewport.visibleRange.toTime, chart.getData()[chart.getData().length - 1].time);
  chart.destroy();
});

test('AX-19: intentional empty-region navigation is preserved on eviction', () => {
  const maxBars = 100;
  const bars = makeBars(maxBars);
  const chart = createChart({ data: { maxBars, autoCleanup: true } }, bars);
  chart.timeScale().setVisibleRange(bars[20].time, bars[50].time);
  chart.refreshAutoScrollState();
  // Intentionally pan right so an empty region exists left of the earliest bar
  const boundary = 0;
  chart.state.offsetX = boundary + 120;
  const offset = chart.state.offsetX;
  let last = bars[bars.length - 1];
  for (let i = 0; i < 5; i++) {
    last = nextBar(last, 800 + i);
    chart.updateLastBar(last);
    assert.equal(chart.state.offsetX, offset, 'intentional offset preserved');
    assertValidViewport(chart, 'AX19-intentional/' + i);
  }
  chart.destroy();
});
