import { niceTicks } from '../utils/math.js';
import { LAYOUT } from '../core/layout.js';
import { PriceFormatter } from '../utils/formatter.js';
import { chooseCalendarStep, calendarBoundaries, robustBarInterval } from '../utils/calticks.js';
import type { CalStep } from '../utils/calticks.js';
import { indexToTime, timeToIndex } from '../utils/timeMapping.js';
import { priceToY, yToPrice, deriveVisibleStartIdx, indexToX, xToIndex } from '../utils/projection.js';
import { IChart } from '../types/index.js';

/** Minimum horizontal separation (px) between vertical grid lines. */
const MIN_GRID_SPACING = 12;

interface BoundaryCandidate {
  t: number;
  x: number;
  priority: number;
}

/** Approximate duration of a calendar step (ms) for density estimation. */
function stepApproxMs(step: CalStep): number {
  if (step.kind === 'time') return step.ms;
  if (step.kind === 'day') return step.n * 86400000;
  return step.n * 30.44 * 86400000;
}

/**
 * Visual importance of a calendar boundary: year > month > day > intraday.
 * Used to choose which boundaries survive when several map to a compressed
 * screen region (e.g. long market-data gaps).
 */
function boundaryPriority(t: number, tz?: string): number {
  const p = PriceFormatter.getWallParts(t, tz);
  if (p.hour === 0 && p.minute === 0 && p.second === 0) {
    if (p.month === 1 && p.day === 1) return 4;
    if (p.day === 1) return 3;
    return 2;
  }
  return 1;
}

/**
 * Handles price and time axis rendering
 */
export class Axes {
  private chart: IChart;

  constructor(chart: IChart) {
    this.chart = chart;
  }

  /**
   * Draw price axis with nice-tick algorithm
   * VIRTUAL: Derives prices from the current viewport boundaries
   */
  public drawPriceAxis(ctx: CanvasRenderingContext2D): void {
    const { w, h, axisWidth, bottomMargin, chartBottom } = this.chart.state;

    // 1. Calculate the price at the top and bottom of the visible chart area
    const clipBottom = chartBottom || (h - bottomMargin);
    const topPrice = yToPrice(0, this.chart.state);
    const bottomPrice = yToPrice(clipBottom, this.chart.state);

    // 2. Feed THESE dynamic prices into the niceTicks algorithm
    // Dynamic tick count based on font size to prevent vertical overlap
    const fontSize = this.chart.options.layout.fontSize ?? 12;
    const chartHeight = this.chart.state.chartBottom || (h - bottomMargin);
    const maxTicks = Math.max(5, Math.min(10, Math.round(chartHeight / (fontSize * 3))));
    let ticks = niceTicks(
      Math.min(topPrice, bottomPrice),
      Math.max(topPrice, bottomPrice),
      maxTicks
    );

    // === ALWAYS SHOW 0% LABEL IN PERCENTAGE MODE ===
    // Inject the reference price if not already in the tick array
    if (this.chart.state.priceScaleMode === 'percentage' &&
        this.chart.state.referencePrice > 0) {
      const refPrice = this.chart.state.referencePrice;
      // Check with floating-point tolerance if already present
      const refIncluded = ticks.some(tick => Math.abs(tick - refPrice) < 0.01);
      if (!refIncluded) {
        const refY = priceToY(refPrice, this.chart.state);
        const clipBottom = this.chart.state.chartBottom || (this.chart.state.h - this.chart.state.bottomMargin);
        // Only inject if reference is within or slightly outside visible range
        if (refY >= -50 && refY <= clipBottom + 50) {
          ticks.push(refPrice);
          ticks.sort((a, b) => a - b);
        }
      }
    }

    // Get live price to avoid overlapping labels (only if price line is visible)
    const data = this.chart.dataManager.data;
    const showPriceLine = this.chart.options.priceScale.currentPrice?.show !== false;
    const currentPrice = showPriceLine && data.length > 0 ? data[data.length - 1].close : null;
    const currentPriceY = currentPrice !== null ? priceToY(currentPrice, this.chart.state) : LAYOUT.OFFSCREEN_PRICE_FALLBACK;

    // Draw price labels
    ctx.fillStyle = this.chart.options.layout.textColor ?? '#888';
    ctx.font = `${this.chart.options.layout.fontSize ?? 12}px ${this.chart.options.layout.fontFamily ?? 'system-ui'}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    ticks.forEach(price => {
      const y = priceToY(price, this.chart.state);

      // Only draw if within visible chart area
      const clipBottom = this.chart.state.chartBottom || (h - bottomMargin);
      if (y < 0 || y > clipBottom) return;


      // Use Professional Formatter
      let label = this.chart.priceFormatter.formatPrice(price);
      // In percentage mode, display as +/-% deviation from reference price
      if (this.chart.state.priceScaleMode === 'percentage') {
        const ref = this.chart.state.referencePrice;
        if (ref > 0) {
          const pct = ((price - ref) / ref) * 100;
          label = PriceFormatter.formatPercentage(pct);
        } else {
          label = PriceFormatter.formatPercentage(price);
        }
      }
      ctx.fillText(label, w - LAYOUT.LABEL_OFFSET, y);
    });

    ctx.textAlign = 'left';
  }

  /**
   * Draw time axis with interval snapping
   * VIRTUAL & SNAPPED: Anchors to clean time boundaries (e.g. 13:00, 14:00)
   */
  public drawTimeAxis(ctx: CanvasRenderingContext2D): void {
    const { w, h, barWidth, data, offsetX, axisWidth, bottomMargin } = this.chart.state;
    if (data.length === 0) return;

    const chartWidth = w - axisWidth;

    // Robust cadence: median of successive deltas over a small sample, so a
    // data gap between the first two bars cannot poison the whole grid.
    const interval = robustBarInterval(data, LAYOUT.DEFAULT_TIME_INTERVAL);
    const isDailyPlus = interval >= 86400000;

    // 4. Styles
    // Vertical grid visibility is controlled by grid options only; the
    // time-axis visibility option controls the time-axis row and its labels.
    // They are independent (both may render alone or together).
    const vertOptions = this.chart.options.grid.vertLines || {};
    const drawVertLines = this.chart.options.grid.show && vertOptions.show !== false;
    const showLabels = this.chart.options.timeScale.visible;
    if (!drawVertLines && !showLabels) return;

    ctx.fillStyle = this.chart.options.layout.textColor ?? '#888';
    ctx.font = `${this.chart.options.layout.fontSize ?? 12}px ${this.chart.options.layout.fontFamily ?? 'system-ui'}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (drawVertLines) {
      ctx.strokeStyle = vertOptions.color ?? '#2a2a2a';
      ctx.lineWidth = vertOptions.width ?? 1;
      ctx.setLineDash([]);
    }

    // 5. Virtual time range for full-width coverage (incl. empty zones).
    // Time/index conversion maps through ACTUAL supplied timestamps inside
    // the dataset and uses the estimated interval only in virtual regions.
    const firstGridIdx = Math.ceil((-offsetX - 100) / barWidth);
    const lastGridIdx = Math.floor((chartWidth - offsetX + 100) / barWidth);
    const firstVirtualTime = indexToTime(data, firstGridIdx, interval);
    const lastVirtualTime = indexToTime(data, lastGridIdx, interval);

    // 6. Calendar-anchored step: boundaries land on local midnight (intraday)
    //    or local month starts (daily/weekly/monthly cadence).
    const tz = PriceFormatter.isValidTimezone(this.chart.options.timeScale.timezone)
      ? this.chart.options.timeScale.timezone : undefined;
    const step = chooseCalendarStep(interval, barWidth, LAYOUT.TIME_LABEL_TARGET_PIXELS);

    const labelY = h - bottomMargin / 2;
    const MIN_LABEL_SPACING = 40;
    let lastLabelX = -Infinity;
    let lastLabelRight = -Infinity;

    // 7. Generate candidate calendar boundaries. Large missing-data gaps are
    //    compressed into one candle slot by the actual-timestamp mapping; do
    //    not enumerate every fine-grained calendar tick inside them. For a
    //    dense gap keep only meaningful calendar transitions (day/month/year).
    const times = new Set<number>();
    const addRange = (start: number, end: number): void => {
      if (end < start) return;
      for (const t of calendarBoundaries(start, end, step, tz)) times.add(t);
    };
    const addDenseGapCandidates = (gapStart: number, gapEnd: number): void => {
      const firstIn = (unitStep: CalStep, windowMs: number): number | null => {
        const end = Math.min(gapEnd, gapStart + windowMs);
        for (const t of calendarBoundaries(gapStart, end, unitStep, tz)) return t;
        return null;
      };
      const day = firstIn({ kind: 'day', n: 1 }, 3 * 86400000);
      if (day !== null) times.add(day);
      const month = firstIn({ kind: 'month', n: 1 }, 40 * 86400000);
      if (month !== null) times.add(month);
      const year = firstIn({ kind: 'month', n: 12 }, 372 * 86400000);
      if (year !== null) times.add(year);
    };

    const stepMs = stepApproxMs(step);
    const startI = Math.max(0, Math.floor(firstGridIdx));
    const endI = Math.min(data.length - 1, Math.ceil(lastGridIdx));
    const denseGaps: Array<[number, number]> = [];
    for (let i = startI; i < endI; i++) {
      const gapStart = data[i].time;
      const gapEnd = data[i + 1].time;
      if (!(gapEnd > gapStart)) continue;
      const gapMs = gapEnd - gapStart;
      const estimatedBoundaries = gapMs / stepMs;
      if (estimatedBoundaries >= 2 && (barWidth / estimatedBoundaries) < MIN_GRID_SPACING) {
        denseGaps.push([gapStart, gapEnd]);
      }
    }

    let cursor = firstVirtualTime;
    for (const [gs, ge] of denseGaps) {
      const gapStart = Math.max(gs, firstVirtualTime, cursor);
      const gapEnd = Math.min(ge, lastVirtualTime);
      if (gapEnd <= gapStart) continue;
      if (gapStart > cursor) addRange(cursor, gapStart);
      addDenseGapCandidates(gapStart, gapEnd);
      cursor = gapEnd;
      if (cursor >= lastVirtualTime) break;
    }
    if (cursor <= lastVirtualTime) addRange(cursor, lastVirtualTime);

    const sortedTimes = Array.from(times).sort((a, b) => a - b);
    const candidates: BoundaryCandidate[] = sortedTimes.map(t => ({
      t,
      x: indexToX(timeToIndex(data, t, interval), this.chart.state),
      priority: 0
    }));

    // 8. Screen-space density protection with significance priority: when
    //    boundaries compete for the same compressed screen region, keep
    //    year/month/day transitions over arbitrary intraday ticks, and never
    //    draw lines closer than MIN_GRID_SPACING pixels. The common regular
    //    dataset path has no spacing conflicts and skips priority calculation
    //    (which inspects wall-clock calendar parts per boundary).
    const xOrder = [...candidates].sort((a, b) => a.x - b.x);
    let crowded = false;
    for (let i = 1; i < xOrder.length; i++) {
      if (xOrder[i].x - xOrder[i - 1].x < MIN_GRID_SPACING) { crowded = true; break; }
    }
    let selected: BoundaryCandidate[];
    if (!crowded) {
      selected = candidates;
    } else {
      for (const c of candidates) c.priority = boundaryPriority(c.t, tz);
      selected = [];
      const byPriority = [...candidates].sort((a, b) => (b.priority - a.priority) || (a.t - b.t));
      for (const c of byPriority) {
        let overlaps = false;
        for (const s of selected) {
          if (Math.abs(s.x - c.x) < MIN_GRID_SPACING) { overlaps = true; break; }
        }
        if (!overlaps) selected.push(c);
      }
      selected.sort((a, b) => a.t - b.t);
    }

    // 9. Draw selected grid lines and labels (labels keep their own 40px
    //    spacing/overlap suppression).
    let prevBoundaryTime: number | null = null;
    for (const c of selected) {
      const { t, x } = c;
      if (x < -100 || x > chartWidth + 100) { prevBoundaryTime = t; continue; }
      if (x >= 0 && x <= chartWidth) {
        if (drawVertLines) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h - bottomMargin);
          ctx.stroke();
        }
        if (showLabels && x - lastLabelX >= MIN_LABEL_SPACING) {
          const label = this.formatBoundaryLabel(t, prevBoundaryTime, interval, isDailyPlus);
          const halfW = ctx.measureText(label).width / 2;
          if (x - halfW > lastLabelRight + 2) {
            ctx.fillText(label, x, labelY);
            lastLabelX = x;
            lastLabelRight = x + halfW;
          }
        }
      }
      prevBoundaryTime = t;
    }

    ctx.textAlign = 'left';
  }

  /**
   * Format a boundary label.
   *
   * Intraday cadence (< 1 day bars): time label normally; full date when this
   * boundary is the first drawn on a new calendar day (local midnight with
   * calendar-divisor steps — 00:00 always shows the date).
   *
   * Daily/weekly/monthly cadence (>= 1 day): month name at the first boundary
   * of each month, year at the year change, day number otherwise.
   */
  private formatBoundaryLabel(t: number, prevBoundary: number | null, interval: number, isDailyPlus: boolean): string {
    const ts = this.chart.options.timeScale;
    const tz = PriceFormatter.isValidTimezone(ts.timezone) ? ts.timezone : undefined;

    // timeVisible = false → the axis shows only dates (existing behavior)
    if (!ts.timeVisible) {
      return PriceFormatter.formatDate(t, tz, ts.dateFormat, false);
    }

    if (isDailyPlus) {
      const monthChanged = prevBoundary == null || PriceFormatter.getZonedMonthKey(t, tz) !== PriceFormatter.getZonedMonthKey(prevBoundary, tz);
      if (monthChanged) {
        const yearChanged = prevBoundary != null && PriceFormatter.getZonedYear(t, tz) !== PriceFormatter.getZonedYear(prevBoundary, tz);
        if (yearChanged) {
          return PriceFormatter.getZonedYear(t, tz);
        }
        return PriceFormatter.formatMonthShort(t, tz);
      }
      return PriceFormatter.formatDayNumber(t, tz);
    }

    const dayChanged = prevBoundary == null || PriceFormatter.isDifferentDay(t, prevBoundary, tz);
    if (dayChanged) {
      return PriceFormatter.formatDate(t, tz, ts.dateFormat, false);
    }
    const p = PriceFormatter.getWallParts(t, tz);
    return ts.secondsVisible
      ? `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`
      : `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  }

  /**
   * Draw grid lines
   */
  public drawGrid(ctx: CanvasRenderingContext2D): void {
    if (!this.chart.options.grid.show) return;

    const { w, h, axisWidth, bottomMargin, chartBottom } = this.chart.state;

    const horzOptions = this.chart.options.grid.horzLines || {};

    // Skip if per-axis toggle is off
    if (horzOptions.show === false) return;

    // Apply grid line styles (always solid)
    ctx.strokeStyle = horzOptions.color ?? '#2a2a2a';
    ctx.lineWidth = horzOptions.width ?? 1;
    ctx.setLineDash([]);

    // 1. Calculate horizontal grid lines using the SAME virtual logic as the axis labels
    const topPrice = yToPrice(0, this.chart.state);
    const bottomPrice = yToPrice(h - bottomMargin, this.chart.state);

    // Match tick count from drawPriceAxis for alignment
    const fontSize = this.chart.options.layout.fontSize ?? 12;
    const chartHeight = this.chart.state.chartBottom || (h - bottomMargin);
    const maxTicks = Math.max(5, Math.min(10, Math.round(chartHeight / (fontSize * 3))));
    const ticks = niceTicks(
      Math.min(topPrice, bottomPrice),
      Math.max(topPrice, bottomPrice),
      maxTicks
    );

    const clipBottom = this.chart.state.chartBottom || (h - bottomMargin);
    ticks.forEach(price => {
      const y = priceToY(price, this.chart.state);

      if (y < 0 || y > clipBottom) return;

      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w - axisWidth, y);
      ctx.stroke();
    });
  }
}