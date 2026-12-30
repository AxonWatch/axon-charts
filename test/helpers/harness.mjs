// Shared fake-DOM + canvas-recording harness for Node-based regression tests.
// Tests run against the built dist/ (the shipped artifact), not src/.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
process.chdir(root);
const require = createRequire(import.meta.url);
export const pathRoot = root;

export const ops = [];
export let opsContextId = 0;
let nextCtxId = 1;
export const canvases = [];

function makeCtx() {
  const id = nextCtxId++;
  const props = {};
  const ctx = new Proxy({}, {
    get(_t, prop) {
      if (prop === '__id') return id;
      if (prop === '__props') return props;
      if (prop === 'measureText') {
        return (s) => ({ width: String(s).length * 7 });
      }
      if (prop === 'createLinearGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'getImageData') {
        return (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h });
      }
      return (...args) => {
        ops.push({ ctx: id, op: String(prop), args: args.map(a => (typeof a === 'number' ? a : typeof a === 'string' ? a : a)) });
        opsContextId = id;
      };
    },
    set(_t, prop, value) {
      props[prop] = value;
      return true;
    }
  });
  return ctx;
}

function makeElement(tag = 'div') {
  const listeners = {};
  let ctx = null;
  const el = {
    tagName: String(tag).toUpperCase(),
    style: { cssText: '', cursor: '', position: '', top: '', left: '', display: '' },
    width: 0,
    height: 0,
    clientWidth: 0,
    clientHeight: 0,
    listeners,
    getContext() { if (!ctx) { ctx = makeCtx(); canvases.push({ el, ctx }); } return ctx; },
    remove() { el.removed = true; },
    addEventListener(type, fn) { (listeners[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { listeners[type]?.delete(fn); },
    getBoundingClientRect() { return { left: 0, top: 0, width: el.clientWidth || 800, height: el.clientHeight || 400 }; },
    appendChild(child) { el.children.push(child); child.parent = el; },
    setAttribute(k, v) { el.attrs[k] = v; },
    removeAttribute(k) { delete el.attrs[k]; },
    click() {},
    children: [],
    attrs: {},
    classList: {
      _set: new Set(),
      toggle(c, on) { if (on === undefined ? !this._set.has(c) : on) this._set.add(c); else this._set.delete(c); },
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    }
  };
  return el;
}

export const winListeners = {};
export function emitWindow(type, ev = {}) {
  for (const fn of [...(winListeners[type] || [])]) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
}
export function emitEl(el, type, ev = {}) {
  for (const fn of [...(el.listeners[type] || [])]) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
}

export function installHarness() {
  globalThis.window = {
    devicePixelRatio: 1,
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener(type, fn) { (winListeners[type] ||= new Set()).add(fn); },
    removeEventListener(type, fn) { winListeners[type]?.delete(fn); },
    __AXON_CHARTS__: { version: 'test', charts: {} }
  };
  globalThis.requestAnimationFrame = (cb) => { cb(16); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.document = {
    createElement(tag) { return makeElement(tag); },
    addEventListener() {},
    removeEventListener() {},
    body: { appendChild() {}, removeChild() {} },
    querySelector() { return null; },
    documentElement: { clientWidth: 1200, clientHeight: 800 }
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: {} }, configurable: true });
  globalThis.Image = class { set src(v) {} };
  globalThis.ClipboardItem = class {};
}

// Ensure dist exists and is current before importing the library.
if (!fs.existsSync(path.join(root, 'dist/chart.cjs'))) {
  execSync('npm run build', { stdio: 'inherit' });
}
export const lib = require(path.join(root, 'dist/chart.cjs'));

export function makeContainer(w = 800, h = 400) {
  const c = makeElement('div');
  c.clientWidth = w;
  c.clientHeight = h;
  return c;
}

export function makeBars(n, opts = {}) {
  const { interval = 60000, start = Date.UTC(2026, 0, 1), base = 100, step = 0.1 } = opts;
  return Array.from({ length: n }, (_, i) => {
    const open = base + i * step;
    const close = open + 0.5;
    return { time: start + i * interval, open, high: close + 1, low: open - 1, close, volume: 10 + (i % 5) };
  });
}

export function clearOps() { ops.length = 0; }

export function createChart(chartOptions = {}, chartBars = null, size = { w: 800, h: 400 }) {
  const container = makeContainer(size.w, size.h);
  const chart = lib.createChart(container, chartOptions);
  if (chartBars) chart.setData(chartBars);
  if (size.w > 0 && size.h > 0) chart.resize(size.w, size.h);
  return chart;
}

// Point helpers based on chart state (same math as the renderers).
export function yForPrice(chart, price) {
  const s = chart.state;
  const bottom = s.chartBottom || (s.h - s.bottomMargin);
  return bottom - ((price - s.priceMin) / (s.priceMax - s.priceMin)) * (bottom - s.topMargin) + s.priceOffset;
}
export function xForTime(chart, time, bars) {
  const s = chart.state;
  return ((time - bars[0].time) / 60000) * s.barWidth + s.offsetX + s.barWidth / 2;
}
export function mouseDown(chart, x, y) {
  emitEl(chart.mainCanvas, 'mousedown', { clientX: x, clientY: y, button: 0 });
}
export function mouseMove(x, y) { emitWindow('mousemove', { clientX: x, clientY: y }); }
export function mouseUp(x, y) { emitWindow('mouseup', { clientX: x, clientY: y }); }
export function keyDown(key, extra = {}) { emitWindow('keydown', { key, target: {}, ...extra }); }

export function getPillTexts() {
  // fillText ops grouped by roundRect (pills) — fallback all fillText if needed
  const texts = [];
  let inPill = false;
  for (const o of ops) {
    if (o.op === 'roundRect') { inPill = true; continue; }
    if (inPill && o.op === 'fillText') texts.push(String(o.args[0]));
    else if (o.op !== 'fill' && o.op !== 'fillText' && o.op !== 'measureText') inPill = false;
  }
  return texts;
}
