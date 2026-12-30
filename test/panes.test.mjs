import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, lib, createChart, makeBars, clearOps, ops } from './helpers/harness.mjs';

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


test('rendered sub-pane clips use budget-adjusted effective geometry', () => {
  const chart = createChart({ subPane: { maxTotalHeightPercent: 0.45 } }, makeBars(300));
  chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true }, stochastic: { show: true } });
  const layout = chart._subPaneLayout;
  assert.equal(layout.length, 4);
  clearOps();
  chart.render();
  const bgId = chart.bgCtx.__id;
  const clips = ops.filter(o => o.ctx === bgId && o.op === 'rect' && o.args[0] === 0 && o.args[2] === chart.state.w && o.args[3] < chart.state.h);
  assert.equal(clips.length, layout.length);
  for (let i = 0; i < layout.length; i++) {
    assert.ok(Math.abs(clips[i].args[1] - (chart.state.chartBottom + layout[i].top)) < 0.01);
    assert.ok(Math.abs(clips[i].args[3] - layout[i].height) < 0.51);
  }
  const usable = chart.state.h - chart.state.topMargin - chart.state.bottomMargin;
  const total = layout.reduce((s, l) => s + l.height, 0);
  assert.ok(total <= 0.45 * usable + 0.01);
  assert.ok((chart.state.chartBottom - chart.state.topMargin) / usable >= 0.55);
  // Content drawn by panes stays inside its allocated stack (never below chartBottom + total)
  const paneBottom = chart.state.chartBottom + total;
  const paneFills = ops.filter(o => o.ctx === bgId && o.op === 'fillRect' && o.args[1] >= chart.state.chartBottom - 0.01 && o.args[3] >= 1 && o.args[2] < chart.state.w);
  for (const f of paneFills) {
    assert.ok(f.args[1] + f.args[3] <= paneBottom + 1.5, `pane content overflow: y=${f.args[1]} h=${f.args[3]} limit=${paneBottom}`);
  }
  chart.destroy();
});

test('small containers with many panes render without invalid geometry', () => {
  const chart = createChart({ subPane: { maxTotalHeightPercent: 0.8 } }, makeBars(60), { w: 300, h: 120 });
  assert.doesNotThrow(() => {
    chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true }, stochastic: { show: true }, williamsR: { show: true } });
    chart.render();
  });
  for (const layout of chart._subPaneLayout) {
    assert.ok(layout.height >= 0);
    assert.ok(layout.top >= 0);
  }
  chart.destroy();
});

test('agent context reports effective pane geometry matching rendered layout', () => {
  const chart = createChart({ context: { exposeData: true } }, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true }, stochastic: { show: true } });
  const ctx = chart.getContext();
  for (const layout of chart._subPaneLayout) {
    const reported = ctx.subPanes[layout.pane.id].effectiveHeightPercent;
    assert.ok(Math.abs(reported - layout.height / chart.state.h) < 1e-9);
  }
  chart.destroy();
});


test('fast streaming with price-range expansion restores sub-pane content (AX-13)', () => {
  const bars = makeBars(200);
  const chart = createChart({ volume: { show: true }, rsi: { show: true } }, bars);
  chart.render();
  const layout = chart._subPaneLayout;
  const bgId = chart.bgCtx.__id;
  const last = { ...bars[bars.length - 1] };
  // Expand the visible price range > 1.5% in a single same-candle fast tick
  const tick = { ...last, close: last.close + 5, high: last.high + 5 };
  clearOps();
  chart.updateLastBarFast(tick);
  const clips = ops.filter(o => o.ctx === bgId && o.op === 'rect' && o.args[0] === 0 && o.args[2] === chart.state.w && o.args[3] < chart.state.h);
  assert.equal(clips.length, layout.length, 'panes restored after background invalidation');
  for (let i = 0; i < layout.length; i++) {
    assert.ok(Math.abs(clips[i].args[1] - (chart.state.chartBottom + layout[i].top)) < 0.01);
    assert.ok(Math.abs(clips[i].args[3] - layout[i].height) < 0.51);
  }
  // Full-canvas background repaint occurs before pane restoration, never after
  const fullBg = ops.map((o, i) => ({ o, i })).filter(x => x.o.ctx === bgId && x.o.op === 'fillRect' && x.o.args[0] === 0 && x.o.args[1] === 0 && x.o.args[2] === chart.state.w && x.o.args[3] === chart.state.h);
  assert.ok(fullBg.length > 0);
  const firstClipIdx = ops.findIndex(o => o.ctx === bgId && o.op === 'clip');
  assert.ok(firstClipIdx > fullBg[fullBg.length - 1].i, 'pane content drawn after the background repaint');
  // Pane content/labels exist in the restored pass
  const paneTexts = ops.filter(o => o.ctx === bgId && o.op === 'fillText').map(o => String(o.args[0]));
  assert.ok(paneTexts.some(s => s.includes('RSI') || s.includes('Volume')), 'pane labels restored');
  chart.destroy();
});

test('ordinary fast ticks do not trigger background or pane repaint', () => {
  const bars = makeBars(200);
  const chart = createChart({ volume: { show: true } }, bars);
  chart.render();
  const bgId = chart.bgCtx.__id;
  const last = { ...bars[bars.length - 1] };
  clearOps();
  chart.updateLastBarFast({ ...last, close: last.close + 0.0001 });
  const fullBg = ops.filter(o => o.ctx === bgId && o.op === 'fillRect' && o.args[0] === 0 && o.args[1] === 0 && o.args[2] === chart.state.w && o.args[3] === chart.state.h);
  const clips = ops.filter(o => o.ctx === bgId && o.op === 'clip');
  assert.equal(fullBg.length, 0);
  assert.equal(clips.length, 0);
  chart.destroy();
});


test('dynamic indicator modification sequences keep effective layout and clips consistent (AX-11)', () => {
  const bars = makeBars(300);
  const chart = createChart({}, bars);
  const bgId = chart.bgCtx.__id;
  const assertStable = (label) => {
    clearOps();
    chart.render();
    const layout = chart._subPaneLayout;
    const total = layout.reduce((s, l) => s + l.height, 0);
    const usable = chart.state.h - chart.state.topMargin - chart.state.bottomMargin;
    assert.ok(total <= 0.45 * usable + 1, `${label}: budget ${total}`);
    const clips = ops.filter(o => o.ctx === bgId && o.op === 'rect' && o.args[0] === 0 && o.args[2] === chart.state.w && o.args[3] < chart.state.h);
    assert.equal(clips.length, layout.length, `${label}: clip count`);
    for (let i = 0; i < layout.length; i++) {
      assert.ok(Math.abs(clips[i].args[3] - layout[i].height) < 0.51, `${label}: clip height`);
    }
  };
  const steps = [
    ['volume on', () => chart.setOptions({ volume: { show: true } })],
    ['rsi on', () => chart.setOptions({ rsi: { show: true } })],
    ['macd on', () => chart.setOptions({ macd: { show: true } })],
    ['stochastic on', () => chart.setOptions({ stochastic: { show: true } })],
    ['period/color change', () => chart.setIndicatorOptions('rsi', { period: 21, color: '#f59e0b' })],
    ['volume off', () => chart.setOptions({ volume: { show: false } })],
    ['volume on again', () => chart.setOptions({ volume: { show: true } })],
    ['execute setSubPane false', () => chart.execute({ type: 'setSubPane', id: 'rsi', show: false })],
    ['execute setSubPane true', () => chart.execute({ type: 'setSubPane', id: 'rsi', show: true })],
    ['rsi off/macd off', () => { chart.setOptions({ rsi: { show: false }, macd: { show: false } }); }],
    ['rsi back', () => chart.setOptions({ rsi: { show: true } })]
  ];
  for (const [name, fn] of steps) {
    assert.doesNotThrow(fn, name);
    assertStable(name);
  }
  // Saved state with indicators restores the same effective layout
  const snap = chart.saveState();
  const chart2 = createChart();
  chart2.loadState(snap);
  assertStable('loaded state');
  chart.destroy(); chart2.destroy();
});

test('overlays and indicators activate during active streaming without incomplete frames', () => {
  const bars = makeBars(250);
  const chart = createChart({}, bars);
  chart.setOptions({ volume: { show: true } });
  const sma = new lib.SMAOverlay({ period: 20 });
  chart.addOverlay(sma);
  chart.setOptions({ rsi: { show: true } });
  const layout = chart._subPaneLayout;
  const last = { ...bars[bars.length - 1] };
  const tick = { ...last, close: last.close + 5, high: last.high + 5 };
  clearOps();
  chart.updateLastBarFast(tick);
  const bgId = chart.bgCtx.__id;
  const clips = ops.filter(o => o.ctx === bgId && o.op === 'rect' && o.args[0] === 0 && o.args[2] === chart.state.w && o.args[3] < chart.state.h);
  assert.equal(clips.length, layout.length, 'panes restored during streaming range expansion');
  // Overlay labels are drawn on the main canvas on the fast path
  const overlayText = ops.filter(o => o.op === 'fillText').map(o => String(o.args[0]));
  assert.ok(overlayText.some(s => s.includes('SMA') || s.includes('RSI')), 'overlay/indicator labels present: ' + JSON.stringify(overlayText.slice(0, 5)));
  chart.removeOverlay(sma.id);
  chart.render();
  assert.equal(chart.getOverlays().length, 0);
  chart.destroy();
});
