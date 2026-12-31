import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, lib, createChart, makeBars, clearOps, ops, mouseDown, mouseMove, mouseUp, emitEl, emitWindow } from './helpers/harness.mjs';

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


// ---- Separator hover / drag feedback regressions ----

test('separator hover highlights only the hovered pane and normal chart cursors stay intact', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true } });
  chart.render();
  const layout = chart._subPaneLayout;
  const sepVolumeY = chart.state.chartBottom + layout[0].top;
  const sepRsiY = chart.state.chartBottom + layout[1].top;

  mouseMove(300, sepVolumeY);
  assert.equal(chart.volumeSubPane.separatorHovered, true, 'volume separator hovered');
  assert.equal(chart.rsiSubPane.separatorHovered, false, 'only one separator highlighted');
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');

  mouseMove(300, sepRsiY);
  assert.equal(chart.volumeSubPane.separatorHovered, false);
  assert.equal(chart.rsiSubPane.separatorHovered, true);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');

  // Chart area keeps its crosshair cursor; leaving the separator clears highlight.
  mouseMove(300, 100);
  assert.equal(chart.volumeSubPane.separatorHovered, false);
  assert.equal(chart.rsiSubPane.separatorHovered, false);
  assert.equal(chart.mainCanvas.style.cursor, 'crosshair');

  // Price-axis and time-axis hover cursors are unchanged.
  mouseMove(780, 100);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');
  mouseMove(300, 398);
  assert.equal(chart.mainCanvas.style.cursor, 'ew-resize');
  chart.destroy();
});

test('separator drag keeps highlight and resize cursor across rapid pointer moves into the chart area', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true } });
  chart.render();
  document.body.style = { cursor: 'grab' };
  const sepY = chart.state.chartBottom + chart._subPaneLayout[0].top;
  const before = chart.options.volume.heightPercent;

  mouseMove(300, sepY);
  mouseDown(chart, 300, sepY);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');
  assert.equal(document.body.style.cursor, 'ns-resize', 'body cursor locked during drag');

  // Fast upward drag far into the main chart area (previous behaviour lost the
  // separator highlight and reverted the cursor to crosshair).
  mouseMove(300, sepY - 120);
  assert.equal(chart.volumeSubPane.separatorHovered, true, 'highlight retained while dragging');
  assert.equal(chart.rsiSubPane.separatorHovered, false);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize', 'resize cursor retained while dragging');
  assert.ok(chart.options.volume.heightPercent > before, 'drag still resizes the pane');

  // Crossing the price axis / time axis during the same drag keeps resize feedback.
  mouseMove(780, 50);
  assert.equal(chart.volumeSubPane.separatorHovered, true);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');
  mouseMove(300, 398);
  assert.equal(chart.volumeSubPane.separatorHovered, true);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');

  // Gold: release over the chart area clears the drag feedback and restores
  // the normal chart cursor/hover behaviour.
  const resized = chart.options.volume.heightPercent;
  mouseUp(300, 80);
  assert.equal(chart.volumeSubPane.separatorHovered, false, 'highlight cleared after release away from separator');
  assert.equal(chart.mainCanvas.style.cursor, 'crosshair');
  assert.equal(document.body.style.cursor, 'grab', 'body cursor restored after drag');
  delete document.body.style;

  // Later moves still resize nothing and hover works normally again.
  mouseMove(300, sepY - 10);
  assert.equal(chart.options.volume.heightPercent, resized);
  const newSepY = chart.state.chartBottom + chart._subPaneLayout[0].top;
  mouseMove(300, newSepY);
  assert.equal(chart.volumeSubPane.separatorHovered, true);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');
  mouseMove(300, 100);
  assert.equal(chart.volumeSubPane.separatorHovered, false);
  assert.equal(chart.mainCanvas.style.cursor, 'crosshair');
  chart.destroy();
});

test('separator drag over a drawing is not stolen by drawing hover', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true } });
  chart.render();
  const sepY = chart.state.chartBottom;
  const drawingY = 150;
  chart.addDrawing({
    id: 'hline-hover',
    type: 'hline',
    price: lib.Projection.yToPrice(drawingY, chart.state),
    color: '#fff'
  });
  chart.render();
  mouseMove(300, drawingY);
  assert.ok(chart.getHoveredHandle()?.drawingId === 'hline-hover', 'drawing hover works normally');

  mouseMove(300, sepY);
  mouseDown(chart, 300, sepY);
  const before = chart.options.volume.heightPercent;
  mouseMove(300, sepY - 50);
  const mid = chart.options.volume.heightPercent;
  assert.ok(mid > before);
  // Cross the hline: with a chart-owned drag active the separator keeps the
  // gesture, cursor, and resize updates instead of switching to drawing hover.
  mouseMove(300, drawingY);
  assert.ok(Math.abs(chart.options.volume.heightPercent * chart.state.h - 146) < 1e-6, 'drag continued to the budget/main-chart clamp through drawing position');
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');
  assert.equal(chart.volumeSubPane.separatorHovered, true);
  assert.equal(chart.getHoveredHandle(), null, 'drawing hover did not steal the active drag');
  mouseUp(300, drawingY);
  assert.equal(chart.volumeSubPane.separatorHovered, false);
  chart.destroy();
});

test('separator drag survives mouseleave and resets cleanly on blur or destroy', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true } });
  chart.render();
  document.body.style = { cursor: '' };
  const sepY = chart.state.chartBottom;

  mouseDown(chart, 300, sepY);
  mouseMove(300, sepY - 80);
  assert.equal(chart.volumeSubPane.separatorHovered, true);
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');
  emitEl(chart.mainCanvas, 'mouseleave', {});
  assert.equal(chart.volumeSubPane.separatorHovered, true, 'mouseleave keeps active drag highlight');
  assert.equal(chart.mainCanvas.style.cursor, 'ns-resize');

  const resized = chart.options.volume.heightPercent;
  emitWindow('blur');
  assert.equal(chart.volumeSubPane.separatorHovered, false, 'blur clears separator highlight');
  assert.equal(chart.mainCanvas.style.cursor, 'crosshair');
  assert.equal(document.body.style.cursor, '', 'blur restores body cursor');
  mouseMove(300, sepY - 160);
  assert.equal(chart.options.volume.heightPercent, resized, 'blur ends the drag');

  // Destroy mid-drag also clears hover state and restores the body cursor.
  const chart2 = createChart({}, makeBars(200));
  chart2.setOptions({ volume: { show: true } });
  chart2.render();
  const sepY2 = chart2.state.chartBottom;
  mouseDown(chart2, 300, sepY2);
  mouseMove(300, sepY2 - 60);
  assert.equal(chart2.volumeSubPane.separatorHovered, true);
  assert.equal(document.body.style.cursor, 'ns-resize');
  chart2.destroy();
  assert.equal(chart2.volumeSubPane.separatorHovered, false);
  assert.equal(document.body.style.cursor, '', 'destroy restores body cursor');
  delete document.body.style;
  chart.destroy();
});


test('separator drag clamps at the total budget without shrinking unrelated panes', () => {
  // 0.8 budget = 260px for h=400/usable=325; volume+rsi+macd = 80+60+60 = 200px
  const chart = createChart({ subPane: { maxTotalHeightPercent: 0.8 } }, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true } });
  chart.render();
  const initial = chart._subPaneLayout.map(l => l.height);
  assert.deepEqual(initial, [80, 60, 60]);
  assert.equal(chart.state.chartBottom, 165);

  // Drag top separator up by 100px (target 65): only main <-> volume changes;
  // the combined budget (260px) clamps volume at 140px and leaves RSI/MACD untouched.
  const sepY = chart.state.chartBottom + chart._subPaneLayout[0].top; // 165
  mouseDown(chart, 300, sepY);
  mouseMove(300, sepY - 100);
  chart.render();
  let heights = chart._subPaneLayout.map(l => l.height);
  assert.equal(heights[0], 140, 'volume grows up to budget clamp');
  assert.equal(heights[1], 60, 'rsi unchanged');
  assert.equal(heights[2], 60, 'macd unchanged');
  assert.equal(chart.state.chartBottom, 105, 'main chart stops at its minimum');

  // Further upward movement cannot shrink the lower panes or the main chart.
  mouseMove(300, sepY - 180);
  chart.render();
  heights = chart._subPaneLayout.map(l => l.height);
  assert.deepEqual(heights, [140, 60, 60], 'lower panes keep their height at the budget ceiling');
  assert.equal(chart.state.chartBottom, 105);

  mouseUp(300, sepY - 180);

  // A fresh drag downward gives space back to the main chart, still leaving others unchanged.
  const newSepY = chart.state.chartBottom + chart._subPaneLayout[0].top;
  mouseDown(chart, 300, newSepY);
  mouseMove(300, newSepY + 20);
  chart.render();
  heights = chart._subPaneLayout.map(l => l.height);
  assert.deepEqual(heights, [120, 60, 60]);
  assert.equal(chart.state.chartBottom, 125);
  mouseUp(300, newSepY + 20);
  chart.destroy();
});

test('separator drag between adjacent panes transfers height locally (others unchanged)', () => {
  const chart = createChart({ subPane: { maxTotalHeightPercent: 0.8 } }, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true } });
  chart.render();
  const sepY = chart.state.chartBottom + chart._subPaneLayout[1].top; // volume bottom / rsi top = 245
  mouseDown(chart, 300, sepY);
  mouseMove(300, sepY - 20);
  chart.render();
  assert.deepEqual(chart._subPaneLayout.map(l => l.height), [60, 80, 60]);
  assert.equal(chart.state.chartBottom, 165, 'main chart unchanged');
  assert.equal(chart._subPaneLayout[1].top, 60, 'dragged separator tracks the pointer');

  // Clamp at the neighbour's minimum height, conserving their combined 140px.
  mouseMove(300, sepY - 120);
  chart.render();
  assert.deepEqual(chart._subPaneLayout.map(l => l.height), [20, 120, 60]);
  mouseUp(300, sepY - 120);
  chart.destroy();
});

test('over-budget stack materializes effective heights on drag and stays local', () => {
  // Default 0.45 budget on 3 panes: scaling produces effective [58, 43, 43].
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true } });
  chart.render();
  const before = chart._subPaneLayout.map(l => l.height);
  assert.deepEqual(before, [58, 43, 43]);
  const chartBottomBefore = chart.state.chartBottom;
  const sepY = chartBottomBefore + chart._subPaneLayout[1].top; // 58
  mouseDown(chart, 300, sepY);
  mouseMove(300, sepY - 10);
  chart.render();
  const after = chart._subPaneLayout.map(l => l.height);
  assert.deepEqual(after, [48, 53, 43], 'only adjacent volume/rsi change; macd stays 43');
  assert.equal(chart.state.chartBottom, chartBottomBefore, 'main chart height unchanged');
  assert.equal(chart._subPaneLayout[1].top, 48, 'rsi separator moved up 10px with the pointer');
  const total = after.reduce((s, v) => s + v, 0);
  const usable = chart.state.h - chart.state.topMargin - chart.state.bottomMargin;
  assert.ok(total <= 0.45 * usable + 1e-6, 'combined budget invariant preserved');

  // Drag further up: clamps at volume minimum, never shrinks macd.
  mouseMove(300, sepY - 120);
  chart.render();
  assert.deepEqual(chart._subPaneLayout.map(l => l.height), [20, 81, 43]);
  mouseUp(300, sepY - 120);
  chart.destroy();
});

test('subPane.maxTotalHeightPercent setOptions re-renders immediately', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({ volume: { show: true }, rsi: { show: true }, macd: { show: true } });
  chart.render();
  const beforeBottom = chart.state.chartBottom;
  const beforeHeights = chart._subPaneLayout.map(l => l.height);
  assert.deepEqual(beforeHeights, [58, 43, 43]);

  chart.setOptions({ subPane: { maxTotalHeightPercent: 0.8 } });
  assert.equal(chart.state.chartBottom, 165, 'budget change applied in the same setOptions call');
  assert.deepEqual(chart._subPaneLayout.map(l => l.height), [80, 60, 60]);

  chart.setOptions({ subPane: { maxTotalHeightPercent: 0.45 } });
  assert.equal(chart.state.chartBottom, beforeBottom);
  assert.deepEqual(chart._subPaneLayout.map(l => l.height), beforeHeights);
  chart.destroy();
});

test('pane heightPercent and subPane budget options are validated consistently', () => {
  const chart = createChart({}, makeBars(100));
  assert.throws(() => chart.setOptions({ rsi: { show: true, heightPercent: 0.9 } }), /rsi\.heightPercent/);
  assert.throws(() => chart.setOptions({ macd: { show: true, heightPercent: 0.01 } }), /macd\.heightPercent/);
  assert.throws(() => chart.setOptions({ stochastic: { show: true, heightPercent: NaN } }), /stochastic\.heightPercent/);
  assert.throws(() => chart.setOptions({ subPane: { maxTotalHeightPercent: 0.9 } }), /maxTotalHeightPercent/);
  assert.throws(() => chart.setOptions({ subPane: { maxTotalHeightPercent: NaN } }), /maxTotalHeightPercent/);
  // Valid boundary values remain accepted, including all indicator pane keys.
  assert.doesNotThrow(() => chart.setOptions({
    volume: { show: true, heightPercent: 0.05 },
    rsi: { show: true, heightPercent: 0.5 },
    macd: { show: true, heightPercent: 0.05 },
    awesomeOscillator: { show: true, heightPercent: 0.5 },
    subPane: { maxTotalHeightPercent: 0.2 }
  }));
  assert.equal(chart.options.rsi.heightPercent, 0.5);
  assert.equal(chart.options.subPane.maxTotalHeightPercent, 0.2);
  chart.destroy();
});

test('extreme many-pane stacks keep dragging safe and within the budget', () => {
  const chart = createChart({}, makeBars(200));
  chart.setOptions({
    volume: { show: true }, rsi: { show: true }, macd: { show: true }, stochastic: { show: true },
    williamsR: { show: true }, cci: { show: true }, mfi: { show: true }, atr: { show: true },
    adx: { show: true }, obv: { show: true }, roc: { show: true }, awesomeOscillator: { show: true }
  });
  chart.render();
  const sepY = chart.state.chartBottom + chart._subPaneLayout[0].top;
  mouseDown(chart, 300, sepY);
  assert.doesNotThrow(() => { mouseMove(300, sepY - 30); chart.render(); });
  const usable = chart.state.h - chart.state.topMargin - chart.state.bottomMargin;
  const total = chart._subPaneLayout.reduce((s, l) => s + l.height, 0);
  assert.ok(total <= Math.floor(0.45 * usable + 1e-6), '12-pane fallback keeps budget invariant: ' + total);
  assert.ok(chart._subPaneLayout.every(l => l.height >= 0));
  mouseUp(300, sepY - 30);
  chart.destroy();
});
