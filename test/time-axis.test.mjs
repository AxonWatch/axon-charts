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


test('real calendar-month datasets (variable month lengths, leap year) render month boundaries', () => {
  // 24 calendar months starting Jan 2024 (includes leap Feb 2024)
  const monthly = [];
  for (let i = 0; i < 24; i++) {
    const y = 2024 + Math.floor(i / 12);
    const m = i % 12;
    const open = 100 + i;
    monthly.push({ time: Date.UTC(y, m, 1), open, high: open + 1, low: open - 1, close: open + 0.5, volume: 10 });
  }
  for (const tz of ['UTC', 'America/New_York', 'Asia/Kolkata']) {
    const chart = createChart({ timeScale: { timezone: tz } }, monthly);
    chart.timeScale().setVisibleRange(monthly[0].time, monthly[5].time);
    clearOps(); chart.render();
    const lines = captureVerticalGridSegmentsFiltered(chart);
    assert.ok(lines.length > 0, `calendar-month boundaries expected for ${tz}`);
    // Verify grid boundary timestamps correspond to local month starts using
    // the robust median interval the renderer uses for irregular bars.
    const deltas = [];
    for (let i = 1; i < monthly.length; i++) deltas.push(monthly[i].time - monthly[i - 1].time);
    deltas.sort((a, b) => a - b);
    const interval = deltas[Math.floor(deltas.length / 2)];
    const s = chart.state;
    const tsList = lines.map(x => monthly[0].time + ((x - s.offsetX - s.barWidth / 2) / s.barWidth) * interval);
    for (const t of tsList) {
      const p = wallParts(t, tz);
      assert.equal(p.day, 1, `${tz} month boundary day at ${new Date(t).toISOString()}`);
      assert.equal(p.hour, 0); assert.equal(p.minute, 0);
    }
    const hasFeb2024 = tsList.some(t => { const p = wallParts(t, tz); return p.year === 2024 && p.month === 2 && p.day === 1; });
    assert.ok(hasFeb2024, `${tz} leap-year Feb 1 boundary present`);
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
    const tsList = lines.map(x => leapBars[0].time + ((x - s.offsetX - s.barWidth / 2) / s.barWidth) * 86400000);
    const hasLeapDay = tsList.some(t => { const p = wallParts(t, tz); return p.year === 2024 && p.month === 2 && p.day === 29; });
    assert.ok(hasLeapDay, `${tz} includes Feb 29 2024 boundary`);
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
    assert.ok(labels.some(s => /Jan|Feb|[A-Z][a-z]{2}|2026/.test(s)), 'explicit date labels: ' + JSON.stringify(labels.slice(0, 3)));
  }
  chart.destroy();
});
