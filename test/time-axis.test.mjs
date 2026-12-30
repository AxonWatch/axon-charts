import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars, clearOps, ops, emitEl } from './helpers/harness.mjs';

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


function wallParts(ts, tz) {
  const fmt = new Intl.DateTimeFormat('en', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const m = {};
  for (const p of fmt.formatToParts(new Date(ts))) m[p.type] = p.value;
  return { year: +m.year, month: +m.month, day: +m.day, hour: +m.hour, minute: +m.minute, second: +m.second };
}
function captureGridTimestamps(chart, bars, interval) {
  clearOps();
  chart.render();
  const xs = [];
  for (let i = 0; i < ops.length - 1; i++) {
    const a = ops[i], b = ops[i + 1];
    if (a.op === 'moveTo' && b.op === 'lineTo' && a.args[1] === 0 && Math.abs(a.args[0] - b.args[0]) < 0.01 && b.args[1] >= 300) {
      xs.push(a.args[0]);
    }
  }
  const s = chart.state;
  return xs.map(x => bars[0].time + ((x - s.offsetX - s.barWidth / 2) / s.barWidth) * interval);
}
const TZS = ['UTC', 'Europe/Athens', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland'];

test('daily charts draw vertical grid lines and labels across timezone matrix', () => {
  for (const tz of TZS) {
    const bars = makeBars(300, { interval: 86400000, start: Date.UTC(2025, 5, 1) });
    const chart = createChart({ timeScale: { timezone: tz } }, bars);
    const labels = (() => {
      clearOps(); chart.render();
      return ops.filter(o => o.op === 'fillText').map(o => String(o.args[0]));
    })();
    assert.ok(labels.some(s => /[A-Z][a-z]{2}/.test(s) || /\d{4}/.test(s)), `daily labels expected for ${tz}: ${JSON.stringify(labels.slice(0, 5))}`);
    const tsList = captureGridTimestamps(chart, bars, 86400000);
    assert.ok(tsList.length > 0, `vertical lines expected for ${tz}`);
    // Every boundary lands on exact local midnight of its local calendar date.
    for (const t of tsList) {
      const p = wallParts(t, tz);
      assert.equal(p.hour, 0, `${tz} hour at ${new Date(t).toISOString()}`);
      assert.equal(p.minute, 0, `${tz} minute`);
      assert.equal(p.second, 0, `${tz} second`);
    }
    chart.destroy();
  }
});

test('month-tier daily charts land on local month starts (day 1, 00:00) including Jan 1', () => {
  const bars = makeBars(300, { interval: 86400000, start: Date.UTC(2025, 5, 1) });
  for (const tz of TZS) {
    const chart = createChart({ timeScale: { timezone: tz } }, bars);
    // Narrow bars force the month tier (monthly step fits ~121px if month step 1)
    chart.timeScale().setBarSpacing(4);
    chart.scrollToLatest();
    const tsList = captureGridTimestamps(chart, bars, 86400000);
    assert.ok(tsList.length >= 2, `month boundaries expected for ${tz} (got ${tsList.length})`);
    for (const t of tsList) {
      const p = wallParts(t, tz);
      assert.equal(p.day, 1, `${tz} month boundary day at ${new Date(t).toISOString()}`);
      assert.equal(p.hour, 0); assert.equal(p.minute, 0); assert.equal(p.second, 0);
    }
    const expectedJan = tsList.some(t => { const p = wallParts(t, tz); return p.year === 2026 && p.month === 1 && p.day === 1; });
    assert.ok(expectedJan, `${tz} should include Jan 1 boundary: ${tsList.map(t => JSON.stringify(wallParts(t, tz))).join(' ')}`);
    chart.destroy();
  }
});

test('DST transitions: local midnights resolve to correct UTC instants and progress forward', () => {
  const cases = [
    { tz: 'America/New_York', start: Date.UTC(2026, 2, 4), from: 2, to: 9,
      check: [[2026, 3, 8, 5], [2026, 3, 9, 4]] },
    { tz: 'Europe/Athens', start: Date.UTC(2026, 2, 26), from: 1, to: 8,
      check: [[2026, 3, 29, 22], [2026, 3, 30, 21]] },
    { tz: 'Pacific/Auckland', start: Date.UTC(2026, 3, 1), from: 1, to: 8,
      check: [[2026, 4, 5, 11], [2026, 4, 6, 12]] }
  ];
  for (const { tz, start, from, to, check } of cases) {
    const bars = makeBars(14, { interval: 86400000, start });
    const chart = createChart({ timeScale: { timezone: tz } }, bars);
    chart.timeScale().setVisibleRange(bars[from].time, bars[to].time);
    const tsList = captureGridTimestamps(chart, bars, 86400000);
    assert.ok(tsList.length >= 3, tz + ' boundaries');
    for (let i = 0; i < tsList.length; i++) {
      const p = wallParts(tsList[i], tz);
      assert.equal(p.hour, 0, `${tz} midnight hour`);
      assert.equal(p.minute, 0); assert.equal(p.second, 0);
      if (i > 0) assert.ok(tsList[i] > tsList[i - 1], tz + ' forward order');
    }
    for (const [y, mo, d, utcHour] of check) {
      const match = tsList.find(ts => { const p = wallParts(ts, tz); return p.year === y && p.month === mo && p.day === d; });
      assert.ok(match !== undefined, `${tz} missing boundary ${y}-${mo}-${d}: ${tsList.map(ts => JSON.stringify(wallParts(ts, tz))).join(' ')}`);
      assert.equal(new Date(match).getUTCHours(), utcHour, `${tz} ${y}-${mo}-${d} UTC hour`);
    }
    chart.destroy();
  }
});

test('changing display timezone preserves data timestamps and drawing anchors', () => {
  const bars = makeBars(80, { interval: 86400000 });
  const chart = createChart({ timeScale: { timezone: 'UTC' } }, bars);
  const copy = bars.map(b => b.time);
  chart.addDrawing({ id: 'd', type: 'vline', time: bars[10].time, color: '#fff' });
  const anchor = chart.getDrawings()[0].time;
  chart.setOptions({ timeScale: { timezone: 'America/New_York' } });
  assert.deepEqual(chart.getData().map(b => b.time), copy);
  assert.equal(chart.getDrawings()[0].time, anchor);
  chart.render();
  chart.destroy();
});


test('timeframe × timezone matrix renders vertical grid and labels consistently', () => {
  const intervals = [
    ['1m', 60000], ['5m', 5 * 60000], ['15m', 15 * 60000], ['30m', 30 * 60000],
    ['1h', 3600000], ['4h', 4 * 3600000], ['1D', 86400000], ['1W', 7 * 86400000], ['1M', 31 * 86400000]
  ];
  const tzs = [undefined, 'UTC', 'Europe/Athens', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland'];
  for (const [label, interval] of intervals) {
    for (const tz of tzs) {
      const bars = makeBars(120, { interval });
      const chart = createChart({ timeScale: { timezone: tz } }, bars);
      const lines = verticalLineXs();
      clearOps(); chart.render();
      const lineCount = verticalLineXs().length;
      const texts = labelTexts();
      assert.ok(lineCount > 0, `${label} ${tz} vertical lines`);
      assert.ok(texts.some(s => s.length > 0), `${label} ${tz} labels`);
      chart.destroy();
    }
  }
});


function captureVerticalGridSegmentsFiltered(chart) {
  const bgId = chart.bgCtx.__id;
  const xs = [];
  for (let i = 0; i < ops.length - 1; i++) {
    const a = ops[i], b = ops[i + 1];
    if (a.ctx === bgId && a.op === 'moveTo' && b.op === 'lineTo' && a.args[1] === 0 && Math.abs(a.args[0] - b.args[0]) < 0.01 && b.args[1] >= 200) xs.push(a.args[0]);
  }
  return xs;
}
function captureVerticalSegments(chart) {
  const bgId = chart.bgCtx.__id;
  const segs = [];
  for (let i = 0; i < ops.length - 1; i++) {
    const a = ops[i], b = ops[i + 1];
    if (a.ctx === bgId && a.op === 'moveTo' && b.op === 'lineTo' && Math.abs(a.args[0] - b.args[0]) < 0.01 && b.args[1] > a.args[1] + 5) {
      segs.push({ x: a.args[0], y0: a.args[1], y1: b.args[1] });
    }
  }
  return segs;
}
function captureTimeLabelTexts(chart) {
  const bgId = chart.bgCtx.__id;
  const labelY = chart.state.h - chart.state.bottomMargin / 2;
  return ops.filter(o => o.ctx === bgId && o.op === 'fillText' && Math.abs(o.args[2] - labelY) < 0.5).map(o => String(o.args[0]));
}

test('vertical grid and time-label visibility are independent per configuration matrix', () => {
  const bars = makeBars(60, { interval: 86400000 });
  const cases = [
    { gridShow: true, vertShow: true, timeVisible: true, lines: true, labels: true },
    { gridShow: true, vertShow: true, timeVisible: false, lines: true, labels: false },
    { gridShow: true, vertShow: false, timeVisible: true, lines: false, labels: true },
    { gridShow: true, vertShow: false, timeVisible: false, lines: false, labels: false },
    { gridShow: false, vertShow: true, timeVisible: true, lines: false, labels: true },
    { gridShow: false, vertShow: true, timeVisible: false, lines: false, labels: false }
  ];
  for (const cse of cases) {
    const chart = createChart({
      grid: { show: cse.gridShow, vertLines: { show: cse.vertShow } },
      timeScale: { visible: cse.timeVisible, timezone: 'UTC' }
    }, bars);
    clearOps(); chart.render();
    const segs = captureVerticalSegments(chart);
    const mainVert = segs.filter(s => Math.abs(s.y0) < 0.01);
    const labels = captureTimeLabelTexts(chart);
    const key = JSON.stringify(cse);
    assert.equal(mainVert.length > 0, cse.lines, 'vertical lines ' + key);
    assert.equal(labels.length > 0, cse.labels, 'labels ' + key);
    chart.destroy();
  }
});

test('vertical grid appears once across main chart and all active sub-panes', () => {
  const bars = makeBars(200, { interval: 86400000 });
  const base = createChart({ timeScale: { timezone: 'UTC' } }, bars);
  clearOps(); base.render();
  const baseSegs = captureVerticalSegments(base).filter(s => Math.abs(s.y0) < 0.01);
  base.destroy();

  const chart = createChart({ timeScale: { timezone: 'UTC' } }, bars);
  chart.setOptions({ volume: { show: true }, rsi: { show: true } });
  clearOps(); chart.render();
  const segs = captureVerticalSegments(chart);
  const mainSegs = segs.filter(s => Math.abs(s.y0) < 0.01);
  const paneSegs = segs.filter(s => s.y0 > 0);
  assert.ok(mainSegs.length > 0);
  assert.equal(paneSegs.length, 0, 'no sub-pane-only vertical grid segments');
  assert.equal(mainSegs.length, baseSegs.length, 'no duplicate vertical lines when panes are active');
  const chartBottom = chart.state.chartBottom;
  const bottomEdge = chart.state.h - chart.state.bottomMargin;
  assert.ok(mainSegs.every(s => s.y1 >= bottomEdge - 0.01), 'grid lines continue to the time-axis boundary');
  // Independent horizontal value grid inside the pane region is still drawn
  const paneHorz = [];
  for (let i = 0; i < ops.length - 1; i++) {
    const a = ops[i], b = ops[i + 1];
    if (a.op === 'moveTo' && b.op === 'lineTo' && Math.abs(a.args[1] - b.args[1]) < 0.01 && Math.abs(a.args[0]) < 0.5 && a.args[1] > chartBottom) paneHorz.push(a.args[1]);
  }
  assert.ok(paneHorz.length > 0, 'horizontal indicator grids remain');
  chart.destroy();
});


// Independent timestamp/index mapping used by assertions (does not call the
// library's mapping helpers): piecewise-linear through actual bar timestamps,
// linear with estimated interval in virtual regions.
function testIndexToTime(data, index, interval) {
  const n = data.length;
  if (index <= 0) return data[0].time + index * interval;
  if (index >= n - 1) return data[n - 1].time + (index - (n - 1)) * interval;
  const i = Math.floor(index);
  return data[i].time + (index - i) * (data[i + 1].time - data[i].time);
}
function testTimeToIndex(data, time, interval) {
  const n = data.length;
  if (time <= data[0].time) return (time - data[0].time) / interval;
  if (time >= data[n - 1].time) return (n - 1) + (time - data[n - 1].time) / interval;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (data[mid].time <= time) lo = mid; else hi = mid;
  }
  return lo + (time - data[lo].time) / (data[lo + 1].time - data[lo].time);
}
function medianInterval(data) {
  const deltas = [];
  for (let i = 1; i < data.length; i++) deltas.push(data[i].time - data[i - 1].time);
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}

test('real calendar-month datasets (variable month lengths, leap year) render month boundaries', () => {
  // 24 calendar months starting Jan 2024 (includes leap Feb 2024)
  const monthly = [];
  for (let i = 0; i < 24; i++) {
    const y = 2024 + Math.floor(i / 12);
    const m = i % 12;
    const open = 100 + i;
    monthly.push({ time: Date.UTC(y, m, 1), open, high: open + 1, low: open - 1, close: open + 0.5, volume: 10 });
  }
  const interval = medianInterval(monthly);
  for (const tz of ['UTC', 'America/New_York', 'Asia/Kolkata']) {
    const chart = createChart({ timeScale: { timezone: tz } }, monthly);
    chart.timeScale().setVisibleRange(monthly[0].time, monthly[5].time);
    clearOps(); chart.render();
    const lines = captureVerticalGridSegmentsFiltered(chart);
    assert.ok(lines.length > 0, `calendar-month boundaries expected for ${tz}`);
    const s = chart.state;
    const tsList = lines.map(x => testIndexToTime(monthly, (x - s.offsetX - s.barWidth / 2) / s.barWidth, interval));
    for (const t of tsList) {
      const p = wallParts(t, tz);
      assert.equal(p.day, 1, `${tz} month boundary day at ${new Date(t).toISOString()}`);
      assert.equal(p.hour, 0); assert.equal(p.minute, 0);
    }
    // Every month boundary in the visible range corresponds to an actual local
    // month start and is positioned via actual timestamps (no drift accumulation).
    const hasFeb2024 = tsList.some(t => { const p = wallParts(t, tz); return p.year === 2024 && p.month === 2 && p.day === 1; });
    assert.ok(hasFeb2024, `${tz} leap-year Feb 1 boundary present`);
    if (tz === 'UTC') {
      // UTC month starts coincide with the actual monthly candles -> exact candle centers
      for (const t of tsList) {
        const idx = testTimeToIndex(monthly, t, interval);
        assert.ok(Math.abs(idx - Math.round(idx)) < 1e-6, 'UTC month boundary exactly on candle index: ' + idx);
      }
    }
    chart.destroy();
  }
});

test('leap day, missing trading days, irregular gaps and multiple zoom levels keep valid calendar ticks', () => {
  // Leap day 2024 daily bars around it
  const leapBars = makeBars(10, { interval: 86400000, start: Date.UTC(2024, 1, 24) }); // Feb 24 .. Mar 4
  for (const tz of ['UTC', 'Europe/Athens']) {
    const chart = createChart({ timeScale: { timezone: tz } }, leapBars);
    chart.timeScale().setVisibleRange(leapBars[0].time, leapBars[leapBars.length - 1].time);
    clearOps(); chart.render();
    const lines = captureVerticalGridSegmentsFiltered(chart);
    assert.ok(lines.length >= 5, 'daily boundaries around leap day');
    const s = chart.state;
    const interval = medianInterval(leapBars);
    const tsList = lines.map(x => testIndexToTime(leapBars, (x - s.offsetX - s.barWidth / 2) / s.barWidth, interval));
    const leapTime = Date.UTC(2024, 1, 29);
    const hasLeapDay = tsList.some(t => { const p = wallParts(t, tz); return p.year === 2024 && p.month === 2 && p.day === 29; });
    assert.ok(hasLeapDay, `${tz} includes Feb 29 2024 boundary`);
    if (tz === 'UTC') {
      // Feb 29 2024 is a candle timestamp (index 5); boundary must sit exactly on that candle center
      const idx = testTimeToIndex(leapBars, leapTime, interval);
      assert.ok(Math.abs(idx - 5) < 1e-9);
      const expectedX = 5 * s.barWidth + s.offsetX + s.barWidth / 2;
      assert.ok(lines.some(x => Math.abs(x - expectedX) < 0.01), 'leap-day line aligns with its candle');
    }
    chart.destroy();
  }
  // Weekday-only daily data (missing trading days / irregular intervals)
  const weekdays = [];
  for (let d = 1; d <= 60; d++) {
    const t = Date.UTC(2026, 0, d);
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) weekdays.push({ time: t, open: 100 + d, high: 101 + d, low: 99 + d, close: 100.5 + d, volume: 10 });
  }
  const chart = createChart({ timeScale: { timezone: 'UTC' } }, weekdays);
  clearOps(); chart.render();
  assert.ok(captureVerticalGridSegmentsFiltered(chart).length > 0);
  assert.ok(captureTimeLabelTexts(chart).length > 0);
  // Multiple zoom levels + explicit rendered month/day labels
  for (const spacing of [4, 12, 40]) {
    clearOps();
    chart.timeScale().setBarSpacing(spacing);
    chart.scrollToLatest();
    clearOps(); chart.render();
    assert.ok(captureVerticalGridSegmentsFiltered(chart).length > 0, 'zoom ' + spacing + ' grid');
    const labels = captureTimeLabelTexts(chart);
    assert.ok(labels.length > 0, 'zoom ' + spacing + ' labels');
    assert.ok(labels.some(s => /Jan|Feb|[A-Z][a-z]{2}|2026/.test(s) || /^[0-9]{1,2}$/.test(s)), 'explicit date labels: ' + JSON.stringify(labels.slice(0, 3)));
  }
  chart.destroy();
});


test('AX-20: weekday-only and missing-candle datasets place grid lines via actual timestamps (no date drift)', () => {
  // Daily dataset Jan-Feb 2026: weekdays only, additionally remove Jan 29 and Feb 3
  const barsData = [];
  for (let d = 0; d < 60; d++) {
    const t = Date.UTC(2026, 0, 1 + d);
    const dt = new Date(t);
    const dow = dt.getUTCDay();
    const day = dt.getUTCDate(), month = dt.getUTCMonth();
    if (dow === 0 || dow === 6) continue;
    if (month === 0 && day === 29) continue;
    if (month === 1 && day === 3) continue;
    barsData.push({ time: t, open: 100 + d, high: 101 + d, low: 99 + d, close: 100.5 + d, volume: 10 });
  }
  const idxOf = (y, m, d) => barsData.findIndex(b => b.time === Date.UTC(y, m - 1, d));
  const iJan27 = idxOf(2026, 1, 27), iFeb4 = idxOf(2026, 2, 4);
  const chart = createChart({ timeScale: { timezone: 'UTC' } }, barsData);
  chart.timeScale().setVisibleRange(barsData[iJan27].time, barsData[iFeb4].time);
  chart.refreshAutoScrollState();
  clearOps(); chart.render();
  const s = chart.state;
  const interval = medianInterval(barsData);
  const lines = captureVerticalGridSegmentsFiltered(chart);
  assert.ok(lines.length > 0);
  const chartW = s.w - s.axisWidth;
  // Copy contains expected actual timestamps; verify NO label/timestamp drift by
  // comparing every rendered line against independent actual-timestamp mapping
  // of calendar-day boundaries in the visible range.
  const expected = [];
  for (let d = 24; d <= 39; d++) {
    const t = Date.UTC(2026, 0, d);
    const idx = testTimeToIndex(barsData, t, interval);
    const x = idx * s.barWidth + s.offsetX + s.barWidth / 2;
    if (x >= -0.01 && x <= chartW + 0.01) expected.push({ t, idx, x });
  }
  for (const e of expected) {
    assert.ok(lines.some(x => Math.abs(x - e.x) < 0.05), `expected boundary line at ${new Date(e.t).toISOString()} x=${e.x}; got lines ${JSON.stringify(lines.map(v => +v.toFixed(2)))}`);
  }
  // A candle that sits exactly on a calendar boundary agrees with the line.
  const jan27Idx = testTimeToIndex(barsData, Date.UTC(2026, 0, 27), interval);
  assert.ok(Math.abs(jan27Idx - iJan27) < 1e-9);
  const jan27X = iJan27 * s.barWidth + s.offsetX + s.barWidth / 2;
  assert.ok(lines.some(x => Math.abs(x - jan27X) < 0.01), 'Jan 27 grid line exactly at Jan 27 candle center');
  // Missing weekday Jan 29 (between Jan 28 and Jan 30) maps proportionally between neighbors
  const jan28 = idxOf(2026, 1, 28), jan30 = idxOf(2026, 1, 30);
  const jan29Idx = testTimeToIndex(barsData, Date.UTC(2026, 0, 29), interval);
  assert.ok(Math.abs(jan29Idx - (jan28 + 0.5)) < 1e-9);
  const jan29X = jan29Idx * s.barWidth + s.offsetX + s.barWidth / 2;
  assert.ok(lines.some(x => Math.abs(x - jan29X) < 0.05), 'missing-candle boundary interpolated between neighbors');
  // Labels for visible weekday boundaries use the right calendar dates
  const labelTexts = captureTimeLabelTexts(chart);
  assert.ok(labelTexts.includes('28') && labelTexts.includes('29') && labelTexts.includes('30'), 'labels: ' + JSON.stringify(labelTexts));
  assert.ok(labelTexts.includes('Feb'), 'month transition label: ' + JSON.stringify(labelTexts));
  // Crosshair at the Jan 27 candle reports the same timestamp as the axis date
  let crossTime = null;
  chart.onCrosshairMove = (p) => { crossTime = p.time; };
  emitEl(chart.mainCanvas, 'mousemove', { offsetX: jan27X, offsetY: 150 });
  assert.equal(crossTime, Date.UTC(2026, 0, 27));
  chart.destroy();
});

test('AX-20: regular continuous datasets preserve existing uniform grid placement', () => {
  const barsData = makeBars(10, { interval: 86400000, start: Date.UTC(2026, 0, 1) });
  const chart = createChart({ timeScale: { timezone: 'UTC' } }, barsData);
  chart.timeScale().setVisibleRange(barsData[0].time, barsData[9].time);
  clearOps(); chart.render();
  const s = chart.state;
  const interval = 86400000;
  const lines = captureVerticalGridSegmentsFiltered(chart);
  assert.ok(lines.length > 0);
  for (const x of lines) {
    const t = testIndexToTime(barsData, (x - s.offsetX - s.barWidth / 2) / s.barWidth, interval);
    const p = wallParts(t, 'UTC');
    assert.equal(p.hour, 0); assert.equal(p.minute, 0);
  }
  // continuous daily candles: boundaries land on exact candle centers
  for (const x of lines) {
    const idx = (x - s.offsetX - s.barWidth / 2) / s.barWidth;
    assert.ok(Math.abs(idx - Math.round(idx)) < 1e-6, 'boundary index exact: ' + idx);
  }
  chart.destroy();
});
