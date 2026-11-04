import type { Drawing } from '../types/index.js';
import type { IChart } from '../types/index.js';
import { priceToY } from '../utils/projection.js';
import { chartBottomEdge } from '../utils/style.js';
import type { DrawingRenderer, DrawingHandle } from './DrawingRenderer.js';
import type { DrawingPillSpec } from './LevelLabel.js';

/**
 * Renders a horizontal reference line spanning the chart width at a
 * given price level.
 *
 * This is the GENERIC "labeled price line" primitive: it carries no
 * business semantics of its own. Consumers use it for anything that is
 * a horizontal level — support/resistance, a custom order price (VWAP/
 * TWAP fills), a liquidation level, alerts, etc. Semantics belong to
 * the consumer; the library only provides the visuals.
 *
 * All extension fields live in `data` and are OPTIONAL — a hline
 * drawing without them renders exactly as it always has:
 *   data.label?:     string — right-aligned level pill, verbatim text.
 *                    Absent → no pill (plain line, unchanged pixels).
 *   data.lineStyle?: 'dashed' (default, historical look) | 'dotted' | 'solid'
 *   data.showPrice?: boolean — append the formatted price to the pill
 *                    text (e.g. label "LIQ" + price → "LIQ · 41,500")
 * drawing.color (existing) sets the line + pill color.
 *
 * Interactive: one body handle (drag to change the price).
 */

const LINE_DASH_PATTERNS: Record<string, number[]> = {
  dashed: [4, 4],
  dotted: [2, 3],
  solid: [],
};

export class HLineRenderer implements DrawingRenderer {
  render(ctx: CanvasRenderingContext2D, chart: IChart, d: Drawing): void {
    if (d.price == null) return;
    const { w, axisWidth } = chart.state;
    const y = priceToY(d.price, chart.state);

    const style = d.data?.lineStyle;
    const pattern = LINE_DASH_PATTERNS[style ?? 'dashed'] ?? LINE_DASH_PATTERNS.dashed;
    ctx.strokeStyle = d.color;
    ctx.lineWidth = 1;
    ctx.setLineDash(pattern);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w - axisWidth, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /**
   * Level pill for the shared right-aligned pill pass. Rendered only
   * when the consumer opted in: data.label set, or data.showPrice
   * without a label (pill text = the formatted price alone).
   */
  public getPills(chart: IChart, d: Drawing): DrawingPillSpec[] {
    if (d.price == null) return [];
    const label = d.data?.label;
    const showPrice = d.data?.showPrice === true;
    if (label == null && !showPrice) return [];

    const fmt = (p: number) => chart.priceFormatter.formatPrice(p);
    let text = label ?? '';
    if (showPrice && label) text = `${label} · ${fmt(d.price)}`;
    else if (showPrice) text = fmt(d.price);

    const bottom = chartBottomEdge(chart);
    const y = priceToY(d.price, chart.state);
    if (y < chart.state.topMargin - 12 || y > bottom + 12) return [];

    return [
      {
        price: d.price,
        lines: [text],
        color: d.color ?? '#8a8a8a',
        skipIfOffscreen: true
      }
    ];
  }

  hitTest(x: number, y: number, chart: IChart, d: Drawing, tolerance: number = 6): boolean {
    if (d.price == null) return false;
    const lineY = priceToY(d.price, chart.state);
    return Math.abs(y - lineY) <= tolerance && x >= 0 && x <= chart.state.w - chart.state.axisWidth;
  }

  /** Price level only — dragging never changes a time anchor (and never
   *  invents one for hlines, which have none). */
  getDragAxes(): { time: boolean; price: boolean } {
    return { time: false, price: true };
  }

  getHandles(chart: IChart, d: Drawing): DrawingHandle[] {
    if (d.price == null) return [];
    const y = priceToY(d.price, chart.state);
    // Body handle in the middle of the line
    return [{ id: 'body', x: (chart.state.w - chart.state.axisWidth) / 2, y, cursor: 'ns-resize' }];
  }
}
