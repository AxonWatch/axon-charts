import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installHarness, createChart, makeBars, mouseDown, mouseMove, mouseUp, keyDown, emitWindow, emitEl, yForPrice, xForTime, clearOps, ops } from './helpers/harness.mjs';

installHarness();
const bars = makeBars(300);
const midOf = (c) => (c.state.priceMin + c.state.priceMax) / 2;
function setup(opts = {}, onEvent) {
  const events = [];
  const c = createChart({ ...opts, onDrawingChange: e => { events.push(e); return onEvent ? onEvent(e) : undefined; } }, bars);
  c.timeScale().scrollToTime(bars[90].time, 'center');
  return { c, events };
}
function addOrder(c, id = 'o', price) {
  const p = price ?? midOf(c) - 2;
  c.addDrawing({ id, type: 'order', time: bars[80].time, price: p, color: '#E11D48', data: { side: 'short', qty: 1, kind: 'limit' } });
  return p;
}
const shape = evs => evs.map(e => e.phase).join(',');

test('drag lifecycle: start, move, end with stable before snapshot', () => {
  const { c, events } = setup();
  const p = addOrder(c);
  const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
  mouseDown(c, x, y); mouseMove(x, y - 3); mouseMove(x, y - 6); mouseUp(x, y - 6);
  assert.equal(shape(events), 'start,move,move,end');
  assert.ok(events.every(e => e.before.price === p));
  assert.notEqual(c.getDrawings()[0].price, p);
  assert.equal(events[0].source, 'user');
  c.destroy();
});

test('click without movement emits start,cancel and no end', () => {
  const { c, events } = setup();
  const p = addOrder(c);
  mouseDown(c, xForTime(c, bars[80].time, bars), yForPrice(c, p));
  mouseUp(0, 0);
  assert.equal(shape(events), 'start,cancel');
  assert.equal(c.getDrawings()[0].price, p);
  c.destroy();
});

test('net-zero drag emits cancel', () => {
  const { c, events } = setup();
  const p = addOrder(c);
  const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
  mouseDown(c, x, y); mouseMove(x, y - 4); mouseMove(x, y); mouseUp(x, y);
  assert.equal(shape(events), 'start,move,move,cancel');
  assert.equal(c.getDrawings()[0].price, p);
  c.destroy();
});

test('start veto closes with cancel; move veto discards one move; end veto reverts', () => {
  {
    const { c, events } = setup({}, e => e.phase === 'start' ? false : undefined);
    const p = addOrder(c);
    mouseDown(c, xForTime(c, bars[80].time, bars), yForPrice(c, p));
    mouseMove(0, 0);
    assert.equal(shape(events), 'start,cancel');
    assert.equal(c.getDrawings()[0].price, p);
    c.destroy();
  }
  {
    let n = 0;
    const { c, events } = setup({}, e => { if (e.phase === 'move') { n++; return n !== 2; } });
    const p = addOrder(c);
    const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
    mouseDown(c, x, y); mouseMove(x, y - 1); const p1 = c.getDrawings()[0].price; mouseMove(x, y - 5); const p2 = c.getDrawings()[0].price; mouseMove(x, y - 2); mouseUp(x, y - 2);
    assert.equal(p2, p1);
    assert.ok(shape(events).endsWith('end'));
    c.destroy();
  }
  {
    const { c, events } = setup({}, e => e.phase === 'end' ? false : undefined);
    const p = addOrder(c);
    const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
    mouseDown(c, x, y); mouseMove(x, y - 4); mouseUp(x, y - 4);
    assert.equal(shape(events), 'start,move,end,cancel');
    assert.equal(c.getDrawings()[0].price, p);
    c.destroy();
  }
});

test('Escape and window blur revert active drag; delete mid-drag cancels', () => {
  for (const interrupt of ['escape', 'blur', 'delete']) {
    const { c, events } = setup({}, e => e.phase === 'delete' ? false : undefined);
    const p = addOrder(c);
    const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
    mouseDown(c, x, y); mouseMove(x, y - 4);
    if (interrupt === 'escape') keyDown('Escape');
    else if (interrupt === 'blur') emitWindow('blur');
    else keyDown('Delete');
    assert.equal(shape(events), 'start,move,cancel', interrupt);
    assert.equal(c.getDrawings().length, 1);
    assert.equal(c.getDrawings()[0].price, p);
    c.destroy();
  }
});

test('delete event is vetoable; allowed delete removes and emits delete', () => {
  {
    const { c, events } = setup({}, e => e.phase === 'delete' ? false : undefined);
    addOrder(c, 'd1'); c.selectDrawing('d1');
    keyDown('Delete');
    assert.equal(shape(events), 'delete');
    assert.equal(c.getDrawings().length, 1);
    assert.equal(c.getSelectedDrawingId(), 'd1');
    c.destroy();
  }
  {
    const { c, events } = setup();
    addOrder(c, 'd2'); c.selectDrawing('d2');
    keyDown('Delete');
    assert.equal(shape(events), 'delete');
    assert.equal(c.getDrawings().length, 0);
    c.destroy();
  }
});

test('destroy mid-drag is silent', () => {
  const { c, events } = setup();
  const p = addOrder(c);
  const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
  mouseDown(c, x, y); mouseMove(x, y - 4);
  const n = events.length;
  c.destroy();
  assert.equal(events.length, n);
});

test('payloads are clones and mutations cannot corrupt chart state', () => {
  const { c, events } = setup();
  const p = addOrder(c);
  const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
  mouseDown(c, x, y); mouseMove(x, y - 4);
  const mv = events.find(e => e.phase === 'move');
  mv.drawing.price = 1; mv.before.price = 2; mv.drawing.data.qty = 99;
  keyDown('Escape');
  assert.equal(c.getDrawings()[0].price, p);
  assert.equal(c.getDrawings()[0].data.qty, 1);
  assert.doesNotThrow(() => JSON.stringify(mv));
  c.destroy();
});

test('axis locks: order/hline price-only, vline time-only, position free', () => {
  const { c } = setup();
  const M = midOf(c);
  const pOrd = M - 4, pLine = M + 1, pPos = M + 4;
  addOrder(c, 'ord', pOrd);
  c.addDrawing({ id: 'hl', type: 'hline', price: pLine, color: '#f59e0b', data: { label: 'VWAP' } });
  c.addDrawing({ id: 'vl', type: 'vline', time: bars[90].time, color: '#888' });
  c.addDrawing({ id: 'pos', type: 'position', time: bars[100].time, price: pPos, color: '#3b82f6', data: { side: 'long', qty: 1 } });
  const xO = xForTime(c, bars[80].time, bars), yO = yForPrice(c, pOrd);
  mouseDown(c, xO, yO); mouseMove(xO + 40, yO - 3); mouseUp(xO + 40, yO - 3);
  let d = c.getDrawings().find(d => d.id === 'ord');
  assert.equal(d.time, bars[80].time); assert.notEqual(d.price, pOrd);
  const yH = yForPrice(c, pLine);
  mouseDown(c, 500, yH); mouseMove(300, yH - 3); mouseUp(300, yH - 3);
  d = c.getDrawings().find(d => d.id === 'hl');
  assert.equal(d.time, undefined); assert.notEqual(d.price, pLine);
  mouseDown(c, xForTime(c, bars[90].time, bars), 200); mouseMove(xForTime(c, bars[90].time, bars) + 60, 210); mouseUp(0, 0);
  d = c.getDrawings().find(d => d.id === 'vl');
  assert.notEqual(d.time, bars[90].time); assert.equal(d.price, undefined);
  mouseDown(c, xForTime(c, bars[100].time, bars), yForPrice(c, pPos)); mouseMove(xForTime(c, bars[100].time, bars) + 60, yForPrice(c, pPos) - 2); mouseUp(0, 0);
  d = c.getDrawings().find(d => d.id === 'pos');
  assert.notEqual(d.time, bars[100].time); assert.notEqual(d.price, pPos);
  c.destroy();
});

test('locked drawings are inert; markPrice drives PnL; pillAlign works', () => {
  clearOps();
  const chart = createChart({ drawing: { pillAlign: 'left' } }, bars);
  chart.timeScale().scrollToTime(bars[90].time, 'center');
  const M = midOf(chart);
  chart.addDrawing({ id: 'lk', type: 'order', time: bars[80].time, price: M, color: '#E11D48', data: { side: 'short', qty: 1, kind: 'limit', locked: true } });
  mouseDown(chart, xForTime(chart, bars[80].time, bars), yForPrice(chart, M));
  mouseMove(0, 0);
  assert.equal(chart.getSelectedDrawingId(), null);
  clearOps();
  chart.addDrawing({ id: 'pos', type: 'position', time: bars[90].time, price: M - 2, color: '#3b82f6', data: { side: 'long', qty: 10, markPrice: M } });
  chart.render();
  const texts = ops.filter(o => o.op === 'fillText').map(o => String(o.args[0]));
  assert.ok(texts.includes('+20.00'));
  const longPill = ops.find(o => o.op === 'fillText' && String(o.args[0]).startsWith('LONG'));
  assert.ok(longPill && longPill.args[1] < 200);
  chart.destroy();
});


function touchStart(c, touches) { emitEl(c.mainCanvas, 'touchstart', { touches }); }
function touchMove(c, touches) { emitEl(c.mainCanvas, 'touchmove', { touches }); }
function touchEnd(c, touches = []) { emitEl(c.mainCanvas, 'touchend', { touches }); }
function touchCancel(c) { emitEl(c.mainCanvas, 'touchcancel', {}); }

test('touch drawing lifecycle: drag, touchcancel, second finger and pan fallback', () => {
  // Single-finger drag within the 18px finger tolerance (outside mouse tolerance)
  {
    const { c, events } = setup();
    const p = addOrder(c);
    const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
    touchStart(c, [{ clientX: x + 12, clientY: y + 8 }]);
    touchMove(c, [{ clientX: x + 12, clientY: y - 4 }]);
    touchEnd(c);
    assert.equal(shape(events), 'start,move,end');
    assert.notEqual(c.getDrawings()[0].price, p);
    c.destroy();
  }
  // touchcancel reverts and emits one terminal cancel
  {
    const { c, events } = setup();
    const p = addOrder(c);
    const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
    touchStart(c, [{ clientX: x, clientY: y }]);
    touchMove(c, [{ clientX: x, clientY: y - 4 }]);
    touchCancel(c);
    assert.equal(shape(events), 'start,move,cancel');
    assert.equal(c.getDrawings()[0].price, p);
    c.destroy();
  }
  // Second finger escalates to pinch and cancels the active drag
  {
    const { c, events } = setup();
    const p = addOrder(c);
    const x = xForTime(c, bars[80].time, bars), y = yForPrice(c, p);
    touchStart(c, [{ clientX: x, clientY: y }]);
    touchMove(c, [{ clientX: x, clientY: y - 4 }]);
    touchStart(c, [{ clientX: x, clientY: y - 4 }, { clientX: x + 200, clientY: y }]);
    touchEnd(c);
    assert.equal(shape(events), 'start,move,cancel');
    assert.equal(c.getDrawings()[0].price, p);
    c.destroy();
  }
  // Touch away from drawings pans the chart
  {
    const { c, events } = setup();
    addOrder(c);
    const before = c.state.offsetX;
    touchStart(c, [{ clientX: 300, clientY: 60 }]);
    touchMove(c, [{ clientX: 200, clientY: 60 }]);
    touchEnd(c);
    assert.notEqual(c.state.offsetX, before);
    assert.equal(events.length, 0);
    c.destroy();
  }
});
