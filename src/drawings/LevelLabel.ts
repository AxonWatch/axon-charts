import type { IChart } from '../types/index.js';
import type { Drawing } from '../types/index.js';
import { priceToY } from '../utils/projection.js';
import { chartBottomEdge, hexToRgba } from '../utils/style.js';
import { getDrawingRenderer } from './registry.js';
import type { DrawingRenderer } from './DrawingRenderer.js';

/**
 * Right-aligned level pills for trading drawings.
 *
 * One shared pill system for every drawing that marks a price level:
 * position (entry / SL / TP), order, and labeled hlines (custom price
 * lines such as VWAP orders or liquidation levels).
 *
 * Design contract:
 *   - Pills live INSIDE the plot area, right-aligned with a fixed
 *     10px right padding. Never drawn into the price-axis column, so
 *     they can never be truncated by it (the old axis-width overflow).
 *   - Pills auto-measure their text — no fixed widths, nothing clipped.
 *   - A lane allocator stacks vertically overlapping pills so multiple
 *     levels near the same price remain readable instead of colliding.
 *   - Text color is chosen per pill by background luminance (dark text
 *     on bright pills, near-white on dark ones) for AA-level contrast.
 *
 * Integration: pill-bearing renderers implement the optional
 * `getPills()` hook of DrawingRenderer (specs are declared per price
 * level with their line color and text). Renderer.renderDrawings()
 * collects specs from all drawings in one pass, lane-assigns them, and
 * draws them after every line/marker is on screen — one allocation
 * pass per frame, zero per-renderer knowledge of each other.
 */
export interface DrawingPillSpec {
  /** Price level the pill belongs to (its line, or its anchor price). */
  price: number;
  /** Text lines (1 or 2) drawn inside the pill. Auto-measured. */
  lines: string[];
  /** Pill background color — the drawing's line color. */
  color: string;
  /** Drop (don't clamp) the pill when its price renders off the chart area. */
  skipIfOffscreen?: boolean;
}

export interface LaneAwarePill extends DrawingPillSpec {
  /** Assigned top-left Y after lane stacking (pills draw downward). */
  y: number;
  /** Resolved pill height in px. */
  h: number;
}

const RIGHT_PAD = 10;
const SIDE_PAD = 6;
const LINE_GAP = 2;

/**
 * Collect pill specs from every drawing whose renderer exposes getPills().
 * Called once per frame from renderDrawings(), before lane assignment.
 */
export function collectDrawingPills(chart: IChart): DrawingPillSpec[] {
  const drawings = chart.getDrawings();
  if (drawings.length === 0) return [];
  const pills: DrawingPillSpec[] = [];
  for (const d of drawings) {
    if (d.data?.show === false) continue;
    const renderer = getDrawingRenderer(d.type) as DrawingRenderer & {
      getPills?: (chart: IChart, drawing: Drawing) => DrawingPillSpec[];
    };
    const specs = renderer?.getPills?.(chart, d);
    if (specs) pills.push(...specs);
  }
  return pills;
}

/**
 * Lane-assign pill Y positions: sort by natural line Y, push
 * overlapping pills down by pill height, clamp anchored pills to the
 * chart area. Off-screen level pills (SL/TP/liq outside the visible
 * scale) are dropped via skipIfOffscreen.
 */
export function assignPillLanes(chart: IChart, pills: DrawingPillSpec[]): LaneAwarePill[] {
  if (pills.length === 0) return [];
  const fontSize = chart.options.layout.fontSize ?? 12;
  const lineHeight = fontSize + LINE_GAP;
  const top = chart.state.topMargin;
  const bottom = chartBottomEdge(chart);

  const measured = pills
    .map(p => ({ p, rawY: priceToY(p.price, chart.state), h: p.lines.length * lineHeight + 8 }))
    .filter(m => !m.p.skipIfOffscreen || (m.rawY >= top - m.h && m.rawY <= bottom + m.h));
  if (measured.length === 0) return [];

  if ((globalThis as any).__PILL_DEBUG__) console.log('lanes: measured', JSON.stringify(measured.map(m => ({rawY: Math.round(m.rawY), h: m.h, skip: m.p.skipIfOffscreen}))), 'top', top.toFixed(0), 'bottom', bottom.toFixed(0));
  measured.sort((a, b) => a.rawY - b.rawY);

  const out: LaneAwarePill[] = [];
  let lastBottom = -Infinity;
  for (const m of measured) {
    // Anchor the pill's vertical CENTER on the line's natural Y (matches
    // how the entry pill related to the entry line). Stack downward when
    // the previous pill's bottom would overlap.
    let y = m.rawY - m.h / 2;
    if (y < lastBottom) y = lastBottom;
    // Keep single-level pills fully inside the chart area.
    y = Math.max(top, Math.min(y, bottom - m.h));
    lastBottom = y + m.h;
    out.push({ ...m.p, y, h: m.h });
  }
  return out;
}

function luminance(hex: string): number {
  const h = hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex;
  const r = parseInt(h.slice(1, 3), 16);
  const g = parseInt(h.slice(3, 5), 16);
  const b = parseInt(h.slice(5, 7), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return 150;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number
): void {
  if (typeof (ctx as unknown as { roundRect?: unknown }).roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  // Fallback for engines without ctx.roundRect
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/**
 * Draw all lane-assigned pills. Run while the plot-area clip from
 * renderDrawings() is active so the pills can never spill over the
 * axis or into sub-pane territory.
 */
export function drawDrawingPills(ctx: CanvasRenderingContext2D, chart: IChart, pills: LaneAwarePill[]): void {
  if (pills.length === 0) return;
  const { w, axisWidth } = chart.state;
  const chartW = w - axisWidth;
  if (chartW <= 0) return;
  const layout = chart.options.layout;
  const fontSize = layout.fontSize ?? 12;
  // Test-harness sentinels: property-only, invisible to canvas state —
  // lets harnesses bracket exactly the pill pass's paint ops.
  (ctx as unknown as Record<string, unknown>)['__pillBegin'] = true;
  ctx.save();
  ctx.font = `${fontSize}px ${layout.fontFamily ?? 'system-ui'}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.lineWidth = 1;

  for (const pill of pills) {
    // Solid bg at 0.9 alpha — readable over both candles and grid lines
    ctx.fillStyle = hexToRgba(pill.color, 0.9, chart.options.layout.textColor);
    const textW = Math.max(...pill.lines.map(l => ctx.measureText(l).width));
    const boxW = Math.min(chartW - 2, textW + SIDE_PAD * 2);
    // Right-aligned inside the plot; clamp the left edge for very wide
    // pills on narrow charts (never truncated — text is auto-fitted).
    const x2 = chartW - RIGHT_PAD;
    const x1 = Math.max(2, x2 - boxW);
    roundRect(ctx, x1, pill.y, boxW, pill.h, 3);
    ctx.fill();

    // AA-contrast text on the pill: dark on bright pill bg, near-white on dark.
    ctx.fillStyle = luminance(resolvePillHex(pill.color)) > 140 ? '#0f0f0f' : '#f5f5f5';
    let ty = pill.y + 4;
    for (const line of pill.lines) {
      ctx.fillText(line, x1 + boxW - SIDE_PAD, ty);
      ty += fontSize + LINE_GAP;
    }
  }

  ctx.restore();
  // Restore alignment defaults to match Renderer's contract
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  (ctx as unknown as Record<string, unknown>)['__pillEnd'] = true;
}

function resolvePillHex(color: string): string {
  // Pill bg is parsed through the chart's hexToRgba fallback path; use
  // the raw color for luminance and let unknown strings fall to the
  // mid-gray default (same as drawing color validation guarantees hex).
  return color;
}
