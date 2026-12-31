// Real-browser smoke/regression tests using system Chrome + CDP (Node 22 WebSocket).
// Zero runtime deps; deterministic local data; serves the built dist bundle.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distJs = path.join(root, 'dist/chart.js');
if (!fs.existsSync(distJs)) {
  const r = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : null
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p));
}

const chrome = findChrome();
if (!chrome) {
  console.error('browser smoke: Chrome/Chromium not found (set CHROME_PATH)');
  process.exit(1);
}

const PAGE_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#111;}#c{width:800px;height:400px;}</style></head><body><div id="c"></div><script src="/chart.js"></script><script>
window.__SMOKE__ = { ready: false, result: null };
function bars(n, interval, start) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const open = 100 + i * 0.1;
    out.push({ time: start + i * interval, open, high: open + 1, low: open - 1, close: open + 0.5, volume: 10 });
  }
  return out;
}
function addDiv(w, h) {
  const d = document.createElement('div');
  d.style.width = w + 'px'; d.style.height = h + 'px';
  document.body.appendChild(d);
  return d;
}
function readCanvas(canvas) {
  const w = canvas.width, h = canvas.height;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  return { w, h, data };
}
function count(img, pred, x0, y0, x1, y1) {
  const ix = Math.max(0, Math.floor(x0)), iy = Math.max(0, Math.floor(y0));
  const ex = Math.min(img.w, Math.ceil(x1)), ey = Math.min(img.h, Math.ceil(y1));
  let n = 0;
  for (let y = iy; y < ey; y++) {
    for (let x = ix; x < ex; x++) {
      const i = (y * img.w + x) * 4;
      if (pred(img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3])) n++;
    }
  }
  return n;
}
function groupColumns(cols) {
  const groups = [];
  let start = null, prev = null;
  for (const x of cols) {
    if (start === null || x > prev + 2) {
      if (start !== null) groups.push((start + prev) / 2);
      start = x;
    }
    prev = x;
  }
  if (start !== null) groups.push((start + prev) / 2);
  return groups;
}
(async () => {
  try {
    const raf = () => new Promise(r => requestAnimationFrame(t => r(t)));
    // ---- Baseline chart sanity + DPR ----
    const chart = AxonCharts.createChart(document.getElementById('c'), { devicePixelRatio: 1 });
    chart.setData(bars(300, 60000, Date.UTC(2026, 0, 1)));
    chart.resize(800, 400);
    await raf(); await raf();
    const canvases = Array.from(document.querySelectorAll('#c canvas'));
    const dims = canvases.map(c => ({ w: c.width, h: c.height }));
    if (!canvases.length || dims.some(d => d.w <= 0 || d.h <= 0)) throw new Error('canvas dimensions invalid: ' + JSON.stringify(dims));
    const bg = chart.bgCanvas || canvases[0];
    const pixels = bg.getContext('2d').getImageData(0, 0, bg.width, bg.height).data;
    let nonZero = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] || pixels[i + 1] || pixels[i + 2]) nonZero++;
    if (nonZero < 100) throw new Error('background canvas appears blank');
    const ctxInfo = chart.getContext();
    if (!ctxInfo || !ctxInfo.viewport || ctxInfo.viewport.width !== 800) throw new Error('context invalid');
    chart.destroy();
    const div2 = addDiv(400, 200);
    const c2 = AxonCharts.createChart(div2, { devicePixelRatio: 2 });
    c2.setData(bars(60, 60000, Date.UTC(2026, 0, 1))); c2.resize(400, 200);
    await raf();
    const cv2 = div2.querySelector('canvas');
    if (!cv2 || cv2.width !== 800 || cv2.height !== 400) throw new Error('DPR2 backing store mismatch: ' + (cv2 && (cv2.width + 'x' + cv2.height)));
    c2.destroy();

    // ---- Dynamic indicator rendering (AX-11/AX-12/AX-13/AX-17) ----
    // Distinct controlled colors: candles green/red, volume yellow/cyan,
    // SMA orange, EMA pink, panes violet/orange; background black, grid off.
    const div3 = addDiv(800, 400);
    const chart3 = AxonCharts.createChart(div3, {
      devicePixelRatio: 1,
      context: { exposeData: true },
      layout: { background: '#000000' },
      grid: { show: false },
      series: { upColor: '#00ff00', downColor: '#ff0000' },
      volume: { upColor: '#ffff00', downColor: '#00ffff', heightPercent: 0.2 },
      rsi: { color: '#aa00ff' },
      macd: { macdColor: '#ff00ff', signalColor: '#ff8800', histogramUpColor: '#ff00ff', histogramDownColor: '#aa00ff' },
      stochastic: { kColor: '#aa00ff', dColor: '#ff8800' }
    });
    const bars3 = bars(300, 60000, Date.UTC(2026, 0, 1));
    chart3.setData(bars3); chart3.resize(800, 400); chart3.scrollToLatest();
    await raf();
    const volColor = (r, g, b) => (r > 200 && g > 200 && b < 80) || (r < 80 && g > 200 && b > 200);
    const smaColor = (r, g, b) => r > 200 && g > 40 && g < 110 && b < 60;
    const emaColor = (r, g, b) => r > 200 && g < 60 && b > 120 && b < 220;
    const paneAnyColor = (r, g, b) => (r > 120 && b > 150 && g < 100) || (r > 200 && g > 40 && g < 200 && b < 80);
    function chart3Metrics() {
      const st = chart3.state;
      const chartW = st.w - st.axisWidth;
      const bottomEdge = st.h - st.bottomMargin;
      const info = chart3.getContext();
      const volEff = ((info.subPanes && info.subPanes.volume && info.subPanes.volume.effectiveHeightPercent) || 0) * st.h;
      const volTop = st.chartBottom;
      const volBottom = volTop + volEff;
      const bgI = readCanvas(chart3.bgCanvas);
      const mainI = readCanvas(chart3.mainCanvas);
      return {
        volPane: count(bgI, volColor, 0, volTop, chartW, volBottom),
        volMain: count(bgI, volColor, 0, st.topMargin, chartW, st.chartBottom),
        volBeyond: count(bgI, volColor, 0, volBottom + 2, chartW, bottomEdge),
        volBelow: count(bgI, volColor, 0, bottomEdge, st.w, st.h),
        smaMain: count(mainI, smaColor, 0, st.topMargin, chartW, st.chartBottom),
        smaPane: count(mainI, smaColor, 0, st.chartBottom, chartW, bottomEdge),
        emaMain: count(mainI, emaColor, 0, st.topMargin, chartW, st.chartBottom),
        paneAny: count(bgI, paneAnyColor, 0, st.chartBottom, chartW, bottomEdge)
      };
    }
    const framesLog = [];
    function validateVolumeFrame(m, label, opts = {}) {
      if (m.volPane < 50) throw new Error(label + ': volume missing in its pane (' + m.volPane + ')');
      if (opts.requireAll && m.volMain !== 0) throw new Error(label + ': volume drawn in main chart area (' + m.volMain + ')');
      if (opts.requireAll && m.volBeyond !== 0) throw new Error(label + ': volume drawn beyond allocated pane (' + m.volBeyond + ')');
      if (opts.requireAll && m.volBelow !== 0) throw new Error(label + ': volume drawn into time axis (' + m.volBelow + ')');
    }
    // Volume activation: capture immediately + first 3 presented frames
    chart3.setOptions({ volume: { show: true } });
    let m = chart3Metrics(); validateVolumeFrame(m, 'volume immediate', { requireAll: true });
    for (let i = 1; i <= 3; i++) { await raf(); m = chart3Metrics(); validateVolumeFrame(m, 'volume frame ' + i, { requireAll: true }); framesLog.push(m.volPane); }
    // Add moving averages + RSI; check every transition frame for correct placement
    chart3.addOverlay(new AxonCharts.SMAOverlay({ period: 20, color: '#ff5500' }));
    chart3.addOverlay(new AxonCharts.EMAOverlay({ period: 50, color: '#ff00aa' }));
    chart3.setOptions({ rsi: { show: true } });
    m = chart3Metrics();
    if (m.smaMain < 10 || m.smaPane !== 0 || m.emaMain < 10) throw new Error('overlay placement invalid immediately: ' + JSON.stringify(m));
    for (let i = 1; i <= 3; i++) {
      await raf(); m = chart3Metrics();
      if (m.smaMain < 10 || m.smaPane !== 0 || m.emaMain < 10) throw new Error('overlay placement invalid at frame ' + i + ': ' + JSON.stringify(m));
      validateVolumeFrame(m, 'overlay frame ' + i, { requireAll: true });
      if (m.paneAny < 50) throw new Error('pane indicator content missing at frame ' + i + ': ' + m.paneAny);
    }
    if (chart3.getOverlays().length !== 2) throw new Error('overlay activation failed');
    // Multiple panes exceed budget → volume must stay inside effective slot (AX-12)
    chart3.setOptions({ macd: { show: true } });
    chart3.setOptions({ stochastic: { show: true } });
    m = chart3Metrics(); validateVolumeFrame(m, 'multi-pane immediate', { requireAll: true });
    for (let i = 1; i <= 3; i++) {
      await raf(); m = chart3Metrics(); validateVolumeFrame(m, 'multi-pane frame ' + i, { requireAll: true });
      if (m.paneAny < 50) throw new Error('multi-pane indicator content missing at frame ' + i);
    }
    const budget = chart3.getContext().subPaneBudget;
    if (!budget || budget.mainChartPercent < 0.55 - 0.01) throw new Error('sub-pane budget violated: ' + JSON.stringify(budget));
    // Fast range-expansion tick: content must be retained (AX-13) — original v1.8.0 loses ~97%
    const beforeTick = chart3Metrics();
    const lastBar = { ...bars3[bars3.length - 1] };
    chart3.updateLastBarFast({ ...lastBar, close: lastBar.close + 5, high: lastBar.high + 5 });
    const afterTickFrames = [];
    for (let i = 0; i <= 3; i++) {
      if (i > 0) await raf();
      const tf = chart3Metrics();
      validateVolumeFrame(tf, 'range tick frame ' + i, { requireAll: true });
      if (tf.volPane < Math.max(50, beforeTick.volPane * 0.8)) throw new Error('volume pane content lost after range tick: before ' + beforeTick.volPane + ' after ' + tf.volPane);
      if (tf.paneAny < Math.max(50, beforeTick.paneAny * 0.8)) throw new Error('indicator content lost after range tick: before ' + beforeTick.paneAny + ' after ' + tf.paneAny);
      if (tf.smaMain < Math.max(5, beforeTick.smaMain * 0.5)) throw new Error('overlay content lost after range tick');
      afterTickFrames.push(tf.volPane);
    }
    chart3.destroy();

    // ---- Daily timezone grid + date label pixels (AX-10/AX-17) ----
    const div4 = addDiv(800, 400);
    const chart4 = AxonCharts.createChart(div4, {
      devicePixelRatio: 1,
      layout: { background: '#000000', textColor: '#ff0000' },
      grid: { show: true, vertLines: { show: true, color: '#00ff00', width: 2 }, horzLines: { color: '#333333' } },
      timeScale: { timezone: 'America/New_York' }
    });
    chart4.setData(bars(200, 86400000, Date.UTC(2025, 5, 1)));
    chart4.resize(800, 400); chart4.scrollToLatest();
    await raf(); await raf();
    const st4 = chart4.state;
    const chartW4 = st4.w - st4.axisWidth;
    const bottomEdge4 = st4.h - st4.bottomMargin;
    const img4 = readCanvas(chart4.bgCanvas);
    const greenPx = (r, g, b) => r < 80 && g > 200 && b < 80;
    const redPx = (r, g, b) => r > 150 && g < 90 && b < 90;
    const greenCols = [];
    for (let x = 0; x < chartW4; x++) {
      const c = count(img4, greenPx, x, st4.topMargin, x + 1, st4.chartBottom);
      if (c > 20) greenCols.push(x);
    }
    const gridCenters = groupColumns(greenCols);
    if (gridCenters.length < 1) throw new Error('daily chart missing vertical grid lines (green columns): ' + gridCenters.length);
    const labelPixels = count(img4, redPx, 0, bottomEdge4 + 1, chartW4, st4.h);
    if (labelPixels < 20) throw new Error('daily chart missing date labels in time-axis row: ' + labelPixels);
    chart4.destroy();

    // ---- Vertical grid alignment across panes (AX-15/AX-17) ----
    const div5 = addDiv(800, 400);
    const chart5 = AxonCharts.createChart(div5, {
      devicePixelRatio: 1,
      layout: { background: '#000000', textColor: '#ff0000' },
      grid: { show: true, vertLines: { show: true, color: '#00ff00', width: 2 }, horzLines: { color: '#333333' } },
      series: { upColor: '#ffffff', downColor: '#ff0000' },
      rsi: { show: true, color: '#aa00ff' },
      macd: { show: true, macdColor: '#ff00ff', signalColor: '#ff8800', histogramUpColor: '#ff00ff', histogramDownColor: '#aa00ff' },
      timeScale: { timezone: 'Asia/Kolkata' }
    });
    chart5.setData(bars(300, 15 * 60000, Date.UTC(2026, 0, 1)));
    chart5.resize(800, 400);
    await raf(); await raf();
    const st5 = chart5.state;
    const chartW5 = st5.w - st5.axisWidth;
    const bottomEdge5 = st5.h - st5.bottomMargin;
    const img5 = readCanvas(chart5.bgCanvas);
    const mainGreenCols = [], paneGreenCols = [];
    for (let x = 0; x < chartW5; x++) {
      if (count(img5, greenPx, x, st5.topMargin, x + 1, st5.chartBottom - 4) > 20) mainGreenCols.push(x);
      if (count(img5, greenPx, x, st5.chartBottom + 4, x + 1, bottomEdge5 - 4) > 8) paneGreenCols.push(x);
    }
    const mainCenters = groupColumns(mainGreenCols);
    if (mainCenters.length < 1) throw new Error('main vertical grid lines missing');
    for (const px of paneGreenCols) {
      const matched = mainCenters.some(c => Math.abs(c - px) <= 2);
      if (!matched) throw new Error('pane-only misaligned vertical grid column at x=' + px);
    }
    for (const c of mainCenters) {
      const cx = Math.round(c);
      const cont = count(img5, greenPx, cx - 1, st5.chartBottom + 4, cx + 2, bottomEdge5 - 4);
      if (cont < 6) throw new Error('main vertical grid line does not continue through panes at x=' + c + ' (green=' + cont + ')');
    }
    chart5.destroy();

    // ---- Detailed visual scenarios at DPR 2 (backing store scale) ----
    const div6 = addDiv(400, 200);
    const chart6 = AxonCharts.createChart(div6, {
      devicePixelRatio: 2,
      context: { exposeData: true },
      layout: { background: '#000000' },
      grid: { show: false },
      series: { upColor: '#00ff00', downColor: '#ff0000' },
      volume: { upColor: '#ffff00', downColor: '#00ffff' },
      rsi: { color: '#aa00ff' }
    });
    chart6.setData(bars(200, 60000, Date.UTC(2026, 0, 1)));
    chart6.resize(400, 200); chart6.scrollToLatest();
    await raf();
    chart6.setOptions({ volume: { show: true } });
    await raf();
    function dpr2Metrics() {
      const s = chart6.state, d = 2;
      const chartW = (s.w - s.axisWidth) * d;
      const bottomEdge = (s.h - s.bottomMargin) * d;
      const info = chart6.getContext();
      const eff = ((info.subPanes && info.subPanes.volume && info.subPanes.volume.effectiveHeightPercent) || 0) * s.h * d;
      const volTop = s.chartBottom * d, volBottom = volTop + eff;
      const img = readCanvas(chart6.bgCanvas);
      return {
        pane: count(img, volColor, 0, volTop, chartW, volBottom),
        main: count(img, volColor, 0, s.topMargin * d, chartW, s.chartBottom * d),
        beyond: count(img, volColor, 0, volBottom + 2, chartW, bottomEdge),
        idxVol: count(img, (r, g, b) => r > 120 && b > 150 && g < 100, 0, volTop, chartW, volBottom)
      };
    }
    let m6 = dpr2Metrics();
    if (m6.pane < 50 || m6.main !== 0 || m6.beyond !== 0) throw new Error('DPR2 volume placement invalid: ' + JSON.stringify(m6));
    const before6 = m6.pane;
    const last6 = { ...bars(200, 60000, Date.UTC(2026, 0, 1))[199] };
    chart6.updateLastBarFast({ ...last6, close: last6.close + 5, high: last6.high + 5 });
    await raf();
    m6 = dpr2Metrics();
    if (m6.pane < Math.max(50, before6 * 0.8) || m6.main !== 0 || m6.beyond !== 0) throw new Error('DPR2 volume restoration failed: ' + JSON.stringify({ before6, m6 }));
    chart6.destroy();

    const div7 = addDiv(400, 200);
    const chart7 = AxonCharts.createChart(div7, {
      devicePixelRatio: 2,
      layout: { background: '#000000', textColor: '#ff0000' },
      grid: { show: true, vertLines: { show: true, color: '#00ff00', width: 2 }, horzLines: { color: '#333333' } },
      timeScale: { timezone: 'America/New_York' }
    });
    chart7.setData(bars(200, 86400000, Date.UTC(2025, 5, 1)));
    chart7.resize(400, 200); chart7.scrollToLatest();
    await raf(); await raf();
    const s7 = chart7.state;
    const img7 = readCanvas(chart7.bgCanvas);
    const chartW7 = (s7.w - s7.axisWidth) * 2;
    const bottomEdge7 = (s7.h - s7.bottomMargin) * 2;
    const cols7 = [];
    for (let x = 0; x < chartW7; x++) {
      if (count(img7, greenPx, x, s7.topMargin * 2, x + 1, s7.chartBottom * 2) > 20) cols7.push(x);
    }
    const centers7 = groupColumns(cols7);
    const labels7 = count(img7, redPx, 0, bottomEdge7 + 1, chartW7, s7.h * 2);
    if (centers7.length < 1 || labels7 < 20) throw new Error('DPR2 daily grid/labels missing: lines=' + centers7.length + ' labels=' + labels7);
    chart7.destroy();

    // ---- AX-21: interrupted intraday grid density + pane alignment (DPR 1) ----
    function gapBarsX(n, before, gapMs, interval, start) {
      const out = [];
      const push = (time, i) => { const open = 100 + i * 0.1; out.push({ time, open, high: open + 1, low: open - 1, close: open + 0.5, volume: 10 + (i % 5) }); };
      for (let i = 0; i < before; i++) push(start + i * interval, i);
      const afterStart = start + before * interval + gapMs;
      for (let i = before; i < n; i++) push(afterStart + (i - before) * interval, i);
      return out;
    }
    const gapBars8 = gapBarsX(100, 50, 64.5 * 3600000, 60000, Date.UTC(2026, 0, 2));
    const div8 = addDiv(800, 400);
    const chart8 = AxonCharts.createChart(div8, {
      devicePixelRatio: 1,
      layout: { background: '#000000', textColor: '#ff0000' },
      grid: { show: true, vertLines: { show: true, color: '#00ff00', width: 2 }, horzLines: { color: '#333333' } },
      series: { upColor: '#ffffff', downColor: '#ff0000' },
      rsi: { show: true, color: '#aa00ff' },
      macd: { show: true, macdColor: '#ff00ff', signalColor: '#ff8800', histogramUpColor: '#ff00ff', histogramDownColor: '#aa00ff' },
      timeScale: { timezone: 'UTC' }
    });
    chart8.setData(gapBars8);
    chart8.resize(800, 400);
    chart8.timeScale().setBarSpacing(11);
    chart8.scrollToLatest();
    await raf(); await raf();
    const s8 = chart8.state;
    const chartW8 = s8.w - s8.axisWidth;
    const bottomEdge8 = s8.h - s8.bottomMargin;
    const img8 = readCanvas(chart8.bgCanvas);
    const mainGreenCols8 = [], paneGreenCols8 = [];
    for (let x = 0; x < chartW8; x++) {
      if (count(img8, greenPx, x, s8.topMargin, x + 1, s8.chartBottom - 4) > 20) mainGreenCols8.push(x);
      if (count(img8, greenPx, x, s8.chartBottom + 4, x + 1, bottomEdge8 - 4) > 8) paneGreenCols8.push(x);
    }
    const mainCenters8 = groupColumns(mainGreenCols8);
    if (mainCenters8.length < 2 || mainCenters8.length > 10) throw new Error('AX21 interrupted grid line count invalid: ' + mainCenters8.length + ' centers=' + JSON.stringify(mainCenters8));
    for (const px of paneGreenCols8) {
      if (!mainCenters8.some(c => Math.abs(c - px) <= 2)) throw new Error('AX21 pane-only misaligned grid column at x=' + px);
    }
    for (const c of mainCenters8) {
      const cx = Math.round(c);
      const cont = count(img8, greenPx, cx - 1, s8.chartBottom + 4, cx + 2, bottomEdge8 - 4);
      if (cont < 6) throw new Error('AX21 main grid line not continuous through panes at x=' + c + ' (green=' + cont + ')');
    }
    const xGapA8 = 49 * s8.barWidth + s8.offsetX + s8.barWidth / 2;
    const xGapB8 = 50 * s8.barWidth + s8.offsetX + s8.barWidth / 2;
    let gapCols8 = 0;
    for (let x = Math.floor(Math.min(xGapA8, xGapB8)) - 2; x <= Math.ceil(Math.max(xGapA8, xGapB8)) + 2; x++) {
      if (x < 0 || x >= chartW8) continue;
      if (count(img8, greenPx, x, s8.topMargin, x + 1, s8.chartBottom) > 20) gapCols8++;
    }
    if (gapCols8 > 5) throw new Error('AX21 dense grid band inside artificial gap: ' + gapCols8 + ' green columns');
    const labels8 = count(img8, redPx, 0, bottomEdge8 + 1, chartW8, s8.h);
    if (labels8 < 20) throw new Error('AX21 interrupted chart missing time labels: ' + labels8);
    chart8.destroy();

    // ---- AX-21: interrupted intraday grid density + pane alignment (DPR 2) ----
    const div9 = addDiv(400, 200);
    const chart9 = AxonCharts.createChart(div9, {
      devicePixelRatio: 2,
      layout: { background: '#000000', textColor: '#ff0000' },
      grid: { show: true, vertLines: { show: true, color: '#00ff00', width: 2 }, horzLines: { color: '#333333' } },
      series: { upColor: '#ffffff', downColor: '#ff0000' },
      rsi: { show: true, color: '#aa00ff' },
      timeScale: { timezone: 'UTC' }
    });
    chart9.setData(gapBarsX(65, 50, 64.5 * 3600000, 60000, Date.UTC(2026, 0, 2)));
    chart9.resize(400, 200);
    chart9.timeScale().setBarSpacing(11);
    chart9.scrollToLatest();
    await raf(); await raf();
    const s9 = chart9.state;
    const d9 = 2;
    const chartW9 = (s9.w - s9.axisWidth) * d9;
    const bottomEdge9 = (s9.h - s9.bottomMargin) * d9;
    const img9 = readCanvas(chart9.bgCanvas);
    const mainGreenCols9 = [], paneGreenCols9 = [];
    for (let x = 0; x < chartW9; x++) {
      if (count(img9, greenPx, x, s9.topMargin * d9, x + 1, s9.chartBottom * d9 - 4) > 20) mainGreenCols9.push(x);
      if (count(img9, greenPx, x, s9.chartBottom * d9 + 4, x + 1, bottomEdge9 - 4) > 8) paneGreenCols9.push(x);
    }
    const mainCenters9 = groupColumns(mainGreenCols9);
    if (mainCenters9.length < 1 || mainCenters9.length > 10) throw new Error('AX21 DPR2 interrupted grid line count invalid: ' + mainCenters9.length + ' centers=' + JSON.stringify(mainCenters9));
    for (const px of paneGreenCols9) {
      if (!mainCenters9.some(c => Math.abs(c - px) <= 3)) throw new Error('AX21 DPR2 pane-only misaligned grid column at x=' + px);
    }
    for (const c of mainCenters9) {
      const cx = Math.round(c);
      const cont = count(img9, greenPx, cx - 2, s9.chartBottom * d9 + 4, cx + 3, bottomEdge9 - 4);
      if (cont < 12) throw new Error('AX21 DPR2 main grid line not continuous through pane at x=' + c + ' (green=' + cont + ')');
    }
    const xGapA9 = (49 * s9.barWidth + s9.offsetX + s9.barWidth / 2) * d9;
    const xGapB9 = (50 * s9.barWidth + s9.offsetX + s9.barWidth / 2) * d9;
    let gapCols9 = 0;
    for (let x = Math.floor(Math.min(xGapA9, xGapB9)) - 4; x <= Math.ceil(Math.max(xGapA9, xGapB9)) + 4; x++) {
      if (x < 0 || x >= chartW9) continue;
      if (count(img9, greenPx, x, s9.topMargin * d9, x + 1, s9.chartBottom * d9) > 20) gapCols9++;
    }
    if (gapCols9 > 10) throw new Error('AX21 DPR2 dense grid band inside artificial gap: ' + gapCols9 + ' green columns');
    const labels9 = count(img9, redPx, 0, bottomEdge9 + 1, chartW9, s9.h * d9);
    if (labels9 < 20) throw new Error('AX21 DPR2 interrupted chart missing time labels: ' + labels9);
    chart9.destroy();

    window.__SMOKE__.result = {
      ok: true, dims, nonZero, dpr2: true,
      volumeFrames: framesLog,
      beforeTick: { volPane: beforeTick.volPane, paneAny: beforeTick.paneAny },
      afterTickFrames,
      budget: budget.mainChartPercent,
      dailyGridLines: gridCenters.length, dailyLabelPixels: labelPixels,
      alignedMainLines: mainCenters.length, misalignedPaneColumns: 0, dpr2Volume: m6.pane, dpr2GridLines: centers7.length, dpr2LabelPixels: labels7, gapGridLines: mainCenters8.length, gapGapCols: gapCols8, gapDpr2GridLines: mainCenters9.length, gapDpr2GapCols: gapCols9
    };
    window.__SMOKE__.ready = true;
  } catch (e) {
    window.__SMOKE__.result = { ok: false, error: String(e && e.stack || e) };
    window.__SMOKE__.ready = true;
  }
})();
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/chart.js') {
    res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(distJs));
  } else if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(PAGE_HTML);
  } else {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const pagePort = server.address().port;

const net = await import('node:net');
const probe = net.createServer();
await new Promise(r => probe.listen(0, '127.0.0.1', r));
const cdpPort = probe.address().port;
await new Promise(r => probe.close(r));

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axon-chrome-'));
const chromeProc = spawn(chrome, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userDataDir}`, 'about:blank'
], { stdio: 'ignore' });

const cleanup = () => { try { chromeProc.kill('SIGKILL'); } catch {} try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {} server.close(); };
process.on('exit', cleanup);

async function waitCdp() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('CDP endpoint did not start');
}

let failed = false;
try {
  await waitCdp();
  const targetRes = await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(`http://127.0.0.1:${pagePort}/`)}`, { method: 'PUT' });
  const target = await targetRes.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push('exception: ' + (msg.params.exceptionDetails?.text || ''));
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push('console.error: ' + msg.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  globalThis.__smokeSend = send;
  await send('Runtime.enable');
  await send('Page.enable');
  let result = null;
  for (let i = 0; i < 120; i++) {
    const r = await send('Runtime.evaluate', { expression: 'window.__SMOKE__ && window.__SMOKE__.ready ? JSON.stringify(window.__SMOKE__.result) : ""', returnByValue: true });
    const v = r.result?.result?.value;
    if (v) { result = JSON.parse(v); break; }
    await new Promise(r => setTimeout(r, 100));
  }
  if (!result) throw new Error('page smoke did not finish (timeout)');
  if (!result.ok) throw new Error('page smoke failed: ' + result.error);
  if (consoleErrors.length) throw new Error('console errors: ' + consoleErrors.join(' | '));
  console.log('browser-smoke PASS:', JSON.stringify(result));
} catch (e) {
  failed = true;
  console.error('browser-smoke FAIL:', e.message);
  try {
    const send = globalThis.__smokeSend;
    if (send) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const data = shot?.result?.data;
      if (data) {
        const artifactDir = process.env.SMOKE_ARTIFACT_DIR || path.join(root, 'test-artifacts');
        fs.mkdirSync(artifactDir, { recursive: true });
        const f = path.join(artifactDir, `browser-fail-${Date.now()}.png`);
        fs.writeFileSync(f, Buffer.from(data, 'base64'));
        console.error('browser-smoke screenshot saved:', f);
      }
    }
  } catch {}
} finally {
  cleanup();
}
process.exit(failed ? 1 : 0);
