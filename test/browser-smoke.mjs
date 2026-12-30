// Real-browser smoke/regression test using system Chrome + CDP (Node 22 WebSocket).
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
(async () => {
  try {
    const raf = () => new Promise(r => requestAnimationFrame(() => r()));
    const chart = AxonCharts.createChart(document.getElementById('c'));
    chart.setData(bars(300, 60000, Date.UTC(2026, 0, 1)));
    chart.resize(800, 400);
    await new Promise(r => setTimeout(r, 120));
    const canvases = Array.from(document.querySelectorAll('#c canvas'));
    const dims = canvases.map(c => ({ w: c.width, h: c.height }));
    if (!canvases.length || dims.some(d => d.w <= 0 || d.h <= 0)) throw new Error('canvas dimensions invalid: ' + JSON.stringify(dims));
    const bg = chart.bgCanvas || canvases[0];
    const ctx = bg.getContext('2d');
    const pixels = ctx.getImageData(0, 0, Math.min(800, bg.width), Math.min(400, bg.height)).data;
    let nonZero = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] || pixels[i+1] || pixels[i+2]) nonZero++;
    if (nonZero < 100) throw new Error('background canvas appears blank');
    chart.setOptions({ volume: { show: true } });
    chart.setOptions({ rsi: { show: true } });
    await new Promise(r => setTimeout(r, 60));
    const ctxInfo = chart.getContext();
    if (!ctxInfo || !ctxInfo.viewport || ctxInfo.viewport.width !== 800) throw new Error('context invalid');
    // DPR 2 chart initializes with 2x backing store
    const div2 = document.createElement('div'); div2.style.width = '400px'; div2.style.height = '200px'; document.body.appendChild(div2);
    const c2 = AxonCharts.createChart(div2, { devicePixelRatio: 2 });
    c2.setData(bars(60, 60000, Date.UTC(2026, 0, 1))); c2.resize(400, 200);
    await new Promise(r => setTimeout(r, 60));
    const cv2 = div2.querySelector('canvas');
    if (!cv2 || cv2.width !== 800 || cv2.height !== 400) throw new Error('DPR2 backing store mismatch: ' + (cv2 && (cv2.width + 'x' + cv2.height)));
    c2.destroy();
    chart.destroy();

    // ---- Dynamic indicator rendering scenarios (AX-11 / AX-13 / AX-15) ----
    const div3 = document.createElement('div'); div3.style.width = '800px'; div3.style.height = '400px'; document.body.appendChild(div3);
    const chart3 = AxonCharts.createChart(div3, { context: { exposeData: true } });
    const bars3 = bars(300, 60000, Date.UTC(2026, 0, 1));
    chart3.setData(bars3); chart3.resize(800, 400); chart3.scrollToLatest();
    await raf();
    function panePixelCount() {
      const bgc = chart3.bgCanvas; if (!bgc) return 0;
      const st = chart3.state;
      const top = Math.max(0, Math.ceil(st.chartBottom)), bottom = Math.min(bgc.height, Math.floor(st.h - st.bottomMargin));
      if (bottom <= top || top >= bgc.height) return 0;
      const data = bgc.getContext('2d').getImageData(0, top, Math.max(1, bgc.width - Math.floor(st.axisWidth * (chart3.options.devicePixelRatio || 1))), bottom - top).data;
      let colored = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (Math.abs(r - 0x1a) > 12 || Math.abs(g - 0x1a) > 12 || Math.abs(b - 0x1a) > 12) colored++;
      }
      return colored;
    }
    chart3.setOptions({ volume: { show: true } });
    await raf(); await raf();
    const volumeFrame = panePixelCount();
    if (volumeFrame < 50) throw new Error('volume pane has no visible content: ' + volumeFrame);
    chart3.setOptions({ rsi: { show: true } });
    chart3.addOverlay(new AxonCharts.SMAOverlay({ period: 20 }));
    chart3.addOverlay(new AxonCharts.EMAOverlay({ period: 50 }));
    await raf(); await raf();
    const frames = [];
    for (let i = 0; i < 3; i++) { await raf(); frames.push(panePixelCount()); }
    if (frames.some(v => v < 50)) throw new Error('pane content missing across consecutive frames: ' + JSON.stringify(frames));
    if (chart3.getOverlays().length !== 2) throw new Error('overlay activation failed');
    // Fast tick expanding price range must restore panes (AX-13)
    const lastBar = { ...bars3[bars3.length - 1] };
    chart3.updateLastBarFast({ ...lastBar, close: lastBar.close + 5, high: lastBar.high + 5 });
    await raf(); await raf();
    const afterRangeTick = panePixelCount();
    if (afterRangeTick < 50) throw new Error('pane content erased after fast range-expansion tick: ' + afterRangeTick);
    // Multiple panes stay within budget
    chart3.setOptions({ macd: { show: true }, stochastic: { show: true } });
    await raf(); await raf();
    const budget = chart3.getContext().subPaneBudget;
    if (!budget || budget.mainChartPercent < 0.55 - 0.001) throw new Error('sub-pane budget violated: ' + JSON.stringify(budget));
    // Timezone/daily grid render smoke (AX-10): daily chart with explicit timezone
    const div4 = document.createElement('div'); div4.style.width = '800px'; div4.style.height = '400px'; document.body.appendChild(div4);
    const chart4 = AxonCharts.createChart(div4, { timeScale: { timezone: 'America/New_York' } });
    chart4.setData(bars(200, 86400000, Date.UTC(2025, 5, 1))); chart4.resize(800, 400);
    await raf(); await raf();
    const cv4 = div4.querySelector('canvas');
    const px4 = cv4.getContext('2d').getImageData(0, 0, Math.min(cv4.width, 600), Math.min(cv4.height, 300)).data;
    let colored4 = 0; for (let i = 0; i < px4.length; i += 4) if (px4[i] || px4[i + 1] || px4[i + 2]) colored4++;
    if (colored4 < 100) throw new Error('daily timezone chart appears blank');
    chart3.destroy(); chart4.destroy();
    window.__SMOKE__.result = { ok: true, dims, nonZero, dpr2: true, volumeFrame, frames, afterRangeTick, budget: budget.mainChartPercent, dailyPixels: colored4 };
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
  for (let i = 0; i < 80; i++) {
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
        const f = path.join(os.tmpdir(), `axon-browser-fail-${Date.now()}.png`);
        fs.writeFileSync(f, Buffer.from(data, 'base64'));
        console.error('browser-smoke screenshot saved:', f);
      }
    }
  } catch {}
} finally {
  cleanup();
}
process.exit(failed ? 1 : 0);
