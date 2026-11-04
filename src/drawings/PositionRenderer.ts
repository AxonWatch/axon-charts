import type { Drawing } from '../types/index.js';
import type { IChart } from '../types/index.js';
import { priceToY } from '../utils/projection.js';
import { resolveAnchor } from './anchor.js';
import type { DrawingRenderer, DrawingHandle } from './DrawingRenderer.js';
import type { DrawingPillSpec } from './LevelLabel.js';

/**
 * Renders a trading position on the chart.
 *
 * Visual components (all anchored to the entry bar/price):
 *   (a) Entry marker — small filled circle at (entryX, entryY)
 *   (b) Entry line — dashed line from the entry bar's X to the right
 *       edge of the chart area, drawn at the entry price Y
 *   (c) Stop-loss line — dashed line at the SL price, full chart width
 *       (only drawn when data.sl is set); colored with series.downColor
 *   (d) Take-profit line — dashed line at the TP price, full chart width
 *       (only drawn when data.tp is set); colored with series.upColor
 *   (e) Level pills (right-aligned inside the plot area, lane-stacked;
 *       see drawings/LevelLabel.ts) — provided by getPills():
 *         Entry pill: "SIDE qty @ entryPrice" (or data.label override),
 *             with the live signed PnL as the second line
 *         SL pill: "SL <price>" at the SL level (when set)
 *         TP pill: "TP <price>" at the TP level (when set)
 *
 * PnL is recomputed every render via getPills() using the latest bar's
 * close as the current price. Because renderDrawings() runs on every
 * frame (including the high-frequency updateLastBarFast path), the PnL
 * updates live with each tick.
 *
 * Anchoring: prefers `time` (stable across maxBars auto-cleanup) over
 * `barIndex` via resolveAnchor(). Returns without rendering if the
 * anchor can't be resolved (e.g. entry bar was cleaned up and no time
 * was provided).
 *
 * Scale modes: works in linear, logarithmic, and percentage modes
 * (priceToY is the single source of truth for Y mapping) and honors
 * the reverse-axis setting.
 */
export class PositionRenderer implements DrawingRenderer {
  render(ctx: CanvasRenderingContext2D, chart: IChart, d: Drawing): void {
    if (d.price == null) return;
    const anchor = resolveAnchor(chart, { barIndex: d.barIndex, time: d.time, price: d.price });
    if (!anchor) return;

    const { axisWidth } = chart.state;
    if (chart.state.data.length === 0) return;

    const entryColor = d.color ?? '#3b82f6';

    const chartW = chart.state.w - axisWidth;

    // (a) Entry marker — filled circle at the entry point
    ctx.fillStyle = entryColor;
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, 3, 0, Math.PI * 2);
    ctx.fill();

    // (b) Entry line — dashed from entry bar X to right edge at entry price
    ctx.strokeStyle = entryColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.lineTo(chartW, anchor.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // (c) Stop-loss line (optional)
    if (d.data?.sl != null) {
      const slY = priceToY(d.data.sl, chart.state);
      ctx.strokeStyle = chart.options.series.downColor ?? '#E11D48';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(0, slY);
      ctx.lineTo(chartW, slY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // (d) Take-profit line (optional)
    if (d.data?.tp != null) {
      const tpY = priceToY(d.data.tp, chart.state);
      ctx.strokeStyle = chart.options.series.upColor ?? '#10B981';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(0, tpY);
      ctx.lineTo(chartW, tpY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // (e) Level pills — drawn by the shared pill pass (renderer
    //     renderDrawings() calls getPills(), lane-assigns and draws
    //     AFTER all lines/markers so cross-drawing stacking works).
    //     Entry pill: custom data.label, else "SIDE qty @ entry";
    //     below it the live signed PnL (color-coded green/red).
    //     SL/TP pills carry their own prices when those levels are set.
    //     PnL is recomputed by getPills() every frame (getPills runs on
    //     the high-frequency updateLastBarFast path too).

    // Reset text alignment (matches Renderer's pattern)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  /**
   * Level pills for the shared right-aligned pill pass.
   * Entry + PnL at the entry price; one pill per SL/TP level when set.
   */
  public getPills(chart: IChart, d: Drawing): DrawingPillSpec[] {
    if (d.price == null) return [];
    const lastBar = chart.state.data[chart.state.data.length - 1];
    if (!lastBar) return [];

    // Mark/current price for live PnL: host-provided mark override, else last close.
    const mark = d.data?.markPrice;
    const currentPrice: number = (typeof mark === 'number' && isFinite(mark)) ? mark : lastBar.close;
    const side = d.data?.side ?? 'long';
    const qty = d.data?.qty ?? 0;
    const entryPrice = d.price;
    const fmt = (p: number) => chart.priceFormatter.formatPrice(p);

    const entryText = d.data?.label ?? `${side.toUpperCase()} ${qty} @ ${fmt(entryPrice)}`;

    const pills: DrawingPillSpec[] = [
      {
        price: entryPrice,
        lines: [entryText],
        color: d.color ?? '#3b82f6',
        skipIfOffscreen: false
      }
    ];

    // Live PnL rides below the entry text in the same pill (second line).
    const pnl = side === 'long'
      ? (currentPrice - entryPrice) * qty
      : (entryPrice - currentPrice) * qty;
    const pnlSign = pnl >= 0 ? '+' : '';
    pills[0].lines.push(`${pnlSign}${fmt(pnl)}`);

    if (d.data?.sl != null) {
      pills.push({
        price: d.data.sl,
        lines: [`SL ${fmt(d.data.sl)}`],
        color: chart.options.series.downColor ?? '#E11D48',
        skipIfOffscreen: true
      });
    }
    if (d.data?.tp != null) {
      pills.push({
        price: d.data.tp,
        lines: [`TP ${fmt(d.data.tp)}`],
        color: chart.options.series.upColor ?? '#10B981',
        skipIfOffscreen: true
      });
    }
    return pills;
  }

  hitTest(x: number, y: number, chart: IChart, d: Drawing, tolerance: number = 6): boolean {
    if (d.price == null) return false;
    const anchor = resolveAnchor(chart, { barIndex: d.barIndex, time: d.time, price: d.price });
    if (!anchor) return false;
    // Hit the entry marker (small circle) or the entry line
    return Math.abs(x - anchor.x) <= tolerance && Math.abs(y - anchor.y) <= tolerance;
  }

  getHandles(chart: IChart, d: Drawing): DrawingHandle[] {
    if (d.price == null) return [];
    const anchor = resolveAnchor(chart, { barIndex: d.barIndex, time: d.time, price: d.price });
    if (!anchor) return [];
    return [{ id: 'body', x: anchor.x, y: anchor.y, cursor: 'move' }];
  }
}