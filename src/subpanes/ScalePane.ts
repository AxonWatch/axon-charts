import { SubPane } from './SubPane.js';
import { IChart, Bar } from '../types/index.js';
import type { ChartState } from '../utils/projection.js';
import { LAYOUT } from '../core/layout.js';
import { deriveVisibleStartIdx, indexToX, xToIndex } from '../utils/projection.js';
import { getSubPaneStack, getSubPaneBudgetPx } from '../utils/subPaneLayout.js';

/**
 * Abstract base for sub-panes that have their own independent Y-axis scale.
 *
 * Provides ready-to-use:
 * - Zoom/pan/dblclick/reset interaction (handleWheel, handleDrag, handleDblClick)
 * - Draggable separator (handleSeparatorDrag)
 * - Background fill, separator line, vertical/horizontal grids
 * - Axis labels with configurable precision detection
 * - Tooltip with label:value format
 * - Current value horizontal line + axis label
 * - LLM context exposure via getContextData()
 *
 * Concrete subclasses only implement:
 *   getOptions()     – which options block (chart.options.volume, etc.)
 *   renderContent()  – the actual visualization (bars, lines, etc.)
 *   formatValue()    – text formatting (e.g. "1.5K" or "42.5")
 *   getLatestValue() – current value for the horizontal reference line
 *   getMaxVisible()  – visible range max for Y-axis scaling
 *   getMinVisible()  – (optional, default 0) visible range min, override for negative-value indicators
 *   computeValues()  – (optional) compute once per render, cache in paneState.computedValues
 *   getTooltipColor(bar) – color for tooltip value text
 *   getTooltipLabel() – e.g. "Volume:" or "RSI:"
 */
export abstract class ScalePane implements SubPane {
  readonly separatorThreshold = 6;

  /** Set by events.ts on mousemove — changes separator highlight color */
  separatorHovered: boolean = false; // pixels for separator hit-testing

  // Internal scale state (zoom/pan + computed values cache)
  protected paneState = {
    scale: 1.0,
    offset: 0,
    detectedPrecision: null as number | null,
    lastDataLength: -1,
    /** Cached computed values from computeValues(). Reset on every render. */
    computedValues: null as number[] | null
  };

  /** External data injected by plugins (takes priority over computeValues) */
  protected externalValues: number[] | null = null;

  /**
   * Inject pre-computed values from external source (e.g., Web Worker plugin).
   * When set, computeValues() is not called — externalValues are used directly.
   */
  setData(values: number[]): void {
    this.externalValues = values;
  }

  /**
   * Compute indicator values for all bars. Called once per render() before renderContent().
   * Returns externalValues if set via setData(), otherwise runs internal computation.
   */
  protected computeValues(chart: IChart): number[] | null {
    if (this.externalValues) return this.externalValues;
    return null;
  }

  constructor(protected chart: IChart) {}

  // ── Abstract methods (must implement) ──────────────────────

  /** Unique identifier (e.g. 'volume', 'rsi') */
  abstract readonly id: string;
  /** Human-readable label (e.g. 'Volume', 'RSI') */
  abstract readonly label: string;
  /** Return the options sub-object (e.g. chart.options.volume) */
  abstract getOptions(): Record<string, any>;
  /** Draw the actual content (bars, lines, etc.) */
  abstract renderContent(
    ctx: CanvasRenderingContext2D,
    chart: IChart,
    subPaneTop: number,
    subPaneHeight: number,
    firstVisibleIdx: number,
    endIdx: number,
    visibleMin: number,
    visibleRange: number,
    areaHeight: number,
    areaTop: number
  ): void;
  /** Current value for the horizontal reference line */
  abstract getLatestValue(chart: IChart): number | null;
  /** Visible range max for Y-axis scaling */
  abstract getMaxVisible(chart: IChart): number;
  /** Visible range min for Y-axis scaling (default 0). Override for oscillators with negative values like MACD. */
  getMinVisible(chart: IChart): number { return 0; }
  /** Color for the tooltip value text (depends on bar direction) */
  abstract getTooltipColor(bar: Bar): string;
  /** Tooltip label prefix (e.g. "Volume:" or "RSI:") */
  abstract getTooltipLabel(): string;
  /** Value to display in tooltip (e.g. bar.volume or computed RSI).
   *  When the caller already knows the bar index, pass it to avoid an
   *  O(n) indexOf lookup on every crosshair move. */
  abstract getTooltipValue(bar: Bar, barIndex?: number): number | null;

  /**
   * Return secondary component arrays for multi-component indicators
   * (e.g. MACD's signal/histogram, Stochastic's %D, ADX's +DI/-DI).
   * Used by getContext() to expose ALL indicator values to LLMs.
   * Override in multi-component sub-panes. Returns {} by default.
   */
  getSecondaryComponents(): Record<string, number[]> {
    return {};
  }

  // ── Shared implementations ─────────────────────────────────

  computeHeight(state: ChartState, options: any): number {
    if (!options?.show) return 0;
    const heightPercent = Math.max(0.05, Math.min(0.5, options.heightPercent ?? 0.2));
    return Math.round(state.h * heightPercent);
  }

  render(ctx: CanvasRenderingContext2D, chart: IChart, subPaneTop: number, effectiveHeight?: number): void {
    const { w, h, data, barWidth, axisWidth } = chart.state;
    // Authoritative geometry: the shared layout stack's effective height when
    // supplied (budget-adjusted), else the pane's configured height.
    const subPaneHeight = Math.max(0, effectiveHeight ?? this.computeHeight(chart.state, this.getOptions()));
    const options = this.getOptions();

    if (!options?.show || subPaneHeight <= 0) return;
    if (data.length === 0) return;

    // Invalidate precision cache when data changes
    if (data.length !== this.paneState.lastDataLength) {
      this.paneState.detectedPrecision = null;
      this.paneState.lastDataLength = data.length;
    }

    const chartAreaWidth = w - axisWidth;

    // Fill sub-pane background (only axis area — chart area keeps grid lines visible)
    ctx.fillStyle = chart.options.layout.background ?? '#1e1e1e';
    ctx.fillRect(w - axisWidth, subPaneTop, axisWidth, subPaneHeight);

    // Separator line (full width including axis column)
    ctx.strokeStyle = this.separatorHovered ? '#4a9eff' : '#555';
    ctx.lineWidth = this.separatorHovered ? 2 : 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(0, subPaneTop);
    ctx.lineTo(w, subPaneTop);
    ctx.stroke();

    // Indicator label at the top-left of the sub-pane.
    // Format: "RSI(14): value" — value is colored with the indicator's
    // tooltip color. When the crosshair is over a bar, shows that bar's
    // value; otherwise shows the latest value.
    if (options.show !== false && this.getTooltipLabel) {
      const labelText = this.getTooltipLabel().replace(/:$/, '');
      const fontSize = chart.options.layout.fontSize ?? 12;
      const fontFamily = chart.options.layout.fontFamily ?? 'system-ui';
      ctx.font = `${fontSize}px ${fontFamily}`;

      // Determine which value to show: hovered bar's value if the
      // crosshair is active on a bar, otherwise the latest value.
      let displayValue: string;
      let valueColor: string;
      const hoveredValue = this.getHoveredValue(chart);
      if (hoveredValue != null) {
        displayValue = this.formatValue(hoveredValue.value);
        valueColor = hoveredValue.color;
      } else {
        const latest = this.getLatestValue(chart);
        displayValue = (latest != null && !isNaN(latest)) ? this.formatValue(latest) : '—';
        valueColor = this.getTooltipColor(chart.state.data[chart.state.data.length - 1] ?? {} as Bar);
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';

      // Draw label part in text color (offset 4px from the separator
      // line for visual breathing room — same gap the chart's tooltip
      // uses via TOOLTIP_MARGIN_Y)
      ctx.fillStyle = chart.options.layout.textColor ?? '#aaa';
      ctx.fillText(`${labelText}:`, 8, subPaneTop + 4);
      const labelWidth = ctx.measureText(`${labelText}:`).width;

      // Draw value part in indicator color
      ctx.fillStyle = valueColor;
      ctx.fillText(displayValue, 8 + labelWidth + 4, subPaneTop + 4);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }

    // Vertical axis border (matching main chart's axis border style)
    if (chart.options.layout.borderVisible !== false) {
      const borderColor = chart.options.layout.textColor ?? '#aaa';
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(chartAreaWidth + 0.5, subPaneTop);
      ctx.lineTo(chartAreaWidth + 0.5, subPaneTop + subPaneHeight);
      ctx.stroke();
    }

    // Vertical time-grid lines are NOT drawn here: the main chart's single
    // authoritative time-grid pass already spans the full usable chart height
    // (through every active sub-pane), so re-drawing them per pane produced
    // duplicate/misaligned lines. Horizontal value-grid lines stay independent
    // below because each indicator has its own value scale.

    // Draw horizontal grid lines inside sub-pane
    const horzOpts = chart.options.grid.horzLines || {};
    if (chart.options.grid.show && horzOpts.show !== false) {
      ctx.strokeStyle = horzOpts.color ?? '#2a2a2a';
      ctx.lineWidth = horzOpts.width ?? 1;
      ctx.setLineDash([]);
      for (let row = 1; row <= 3; row++) {
        const gy = subPaneTop + (subPaneHeight / 4) * row;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(chartAreaWidth, gy);
        ctx.stroke();
      }
    }

    // Find visible range
    const firstVisibleIdx = deriveVisibleStartIdx(chart.state, data.length);
    const barsVisible = Math.ceil(chartAreaWidth / barWidth) + 2;
    const endIdx = Math.min(firstVisibleIdx + barsVisible, data.length);

    const maxVal = this.getMaxVisible(chart);
    const visibleMax = maxVal / this.paneState.scale;
    const visibleMin = this.getMinVisible(chart) + this.paneState.offset;
    const visibleRange = Math.max(1, visibleMax - visibleMin);

    // Compute indicator values once per render (cached in paneState.computedValues)
    this.paneState.computedValues = this.computeValues(chart);

    // Top gap for visual comfort (small-container safe: areaHeight >= 1)
    const topGap = Math.min(Math.max(12, Math.round(subPaneHeight * 0.12)), Math.max(0, subPaneHeight - 5));
    const bottomGap = Math.min(Math.max(4, Math.round(subPaneHeight * 0.04)), Math.max(0, subPaneHeight - topGap - 1));
    const areaHeight = Math.max(1, subPaneHeight - topGap - bottomGap);
    const areaTop = subPaneTop + topGap;

    // Draw the concrete content
    this.renderContent(ctx, chart, subPaneTop, subPaneHeight, firstVisibleIdx, endIdx, visibleMin, visibleRange, areaHeight, areaTop);

    // Draw axis labels (aligned with content area bounds)
    ctx.fillStyle = chart.options.layout.textColor || '#aaa';
    ctx.font = chart.options.layout.fontSize + 'px ' + chart.options.layout.fontFamily;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const labelPadding = LAYOUT.LABEL_OFFSET;
    const ticks = [
      { ratio: 1.0, label: this.formatValue(visibleMin + visibleRange) },
      { ratio: 0.75, label: this.formatValue(visibleMin + visibleRange * 0.75) },
      { ratio: 0.5,  label: this.formatValue(visibleMin + visibleRange * 0.5) },
      { ratio: 0.25, label: this.formatValue(visibleMin + visibleRange * 0.25) },
      { ratio: 0,    label: this.formatValue(visibleMin) }
    ];
    for (const tick of ticks) {
      const tickY = areaTop + (areaHeight * (1 - tick.ratio));
      ctx.fillText(tick.label, w - labelPadding, tickY);
    }
    ctx.textAlign = 'left';

    // Current value horizontal line and axis label (synced with main chart currentPrice.show/showLine)
    const showPriceLine = chart.options.priceScale.currentPrice?.show !== false;
    const showPriceLineOnly = chart.options.priceScale.currentPrice?.showLine !== false;
    const latestVal = this.getLatestValue(chart);
    if (latestVal != null && showPriceLine) {
      const curRatio = Math.max(0, Math.min(1, (latestVal - visibleMin) / visibleRange));
      const curY = areaTop + (areaHeight - curRatio * areaHeight);

      if (showPriceLineOnly) {
        ctx.strokeStyle = chart.options.layout.textColor || '#aaa';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, curY);
        ctx.lineTo(w, curY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.fillStyle = chart.options.layout.background ?? '#1e1e1e';
      ctx.fillRect(w - axisWidth, curY - 10, axisWidth, 20);
      ctx.strokeStyle = chart.options.layout.textColor || '#aaa';
      ctx.lineWidth = 1;
      ctx.strokeRect(w - axisWidth, curY - 10, axisWidth, 20);

      ctx.fillStyle = chart.options.layout.textColor || '#aaa';
      ctx.font = (chart.options.layout.fontSize ?? 12) + 'px ' + (chart.options.layout.fontFamily ?? 'system-ui');
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.formatValue(latestVal), w - LAYOUT.LABEL_OFFSET, curY);
      ctx.textAlign = 'left';
    }
  }

  renderTooltip(ctx: CanvasRenderingContext2D, chart: IChart, bar: Bar, subPaneTop: number, tooltipY: number): void {
    if (!this.getOptions()?.show) return;

    const color = this.getTooltipColor(bar);
    const label = this.getTooltipLabel();
    const rawValue = this.getTooltipValue(bar);
    const value = rawValue != null ? this.formatValue(rawValue) : '—';
    const text = `${label} ${value}`;

    ctx.font = chart.options.layout.fontSize + 'px ' + chart.options.layout.fontFamily;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';

    // Draw on the right side of the sub-pane (near the axis) to avoid
    // overlapping the indicator name label on the left
    const x = chart.state.w - chart.state.axisWidth - 8;
    ctx.fillStyle = chart.options.layout.textColor || '#aaa';
    ctx.fillText(text, x, tooltipY);
    ctx.textAlign = 'left';
  }

  renderAxisLabel(ctx: CanvasRenderingContext2D, chart: IChart, barIndex: number, mouseY: number, subPaneTop: number, axisX: number, effectiveHeight?: number): void {
    const { data, axisWidth, w } = chart.state;
    const subPaneHeight = Math.max(0, effectiveHeight ?? this.computeHeight(chart.state, this.getOptions()));
    if (subPaneHeight <= 0) return;

    const maxVal = this.getMaxVisible(chart);
    const visibleMax = maxVal / this.paneState.scale;
    const visibleMin = this.getMinVisible(chart) + this.paneState.offset;
    const visibleRange = Math.max(1, visibleMax - visibleMin);

    const topGap = Math.min(Math.max(12, Math.round(subPaneHeight * 0.12)), Math.max(0, subPaneHeight - 5));
    const bottomGap = Math.min(Math.max(4, Math.round(subPaneHeight * 0.04)), Math.max(0, subPaneHeight - topGap - 1));
    const areaHeight = Math.max(1, subPaneHeight - topGap - bottomGap);
    const areaTop = subPaneTop + topGap;

    const ratio = 1 - (mouseY - areaTop) / areaHeight;
    const valueAtY = Math.max(0, Math.min(1, ratio)) * visibleRange + visibleMin;

    const labelHeight = 20;
    ctx.fillStyle = chart.options.layout.background ?? '#1e1e1e';
    ctx.fillRect(w - axisWidth, mouseY - labelHeight / 2, axisWidth, labelHeight);
    ctx.strokeStyle = chart.options.layout.textColor ?? '#888';
    ctx.lineWidth = 1;
    ctx.strokeRect(w - axisWidth, mouseY - labelHeight / 2, axisWidth, labelHeight);
    ctx.fillStyle = chart.options.layout.textColor ?? '#888';
    ctx.font = (chart.options.layout.fontSize ?? 12) + 'px ' + (chart.options.layout.fontFamily ?? 'system-ui');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.formatValue(valueAtY), w - LAYOUT.LABEL_OFFSET, mouseY);
  }

  protected formatValue(value: number): string {
    const precision = this.resolvePrecision();
    const abs = Math.abs(value);
    if (abs >= 1000000) return (value / 1000000).toFixed(precision) + 'M';
    if (abs >= 1000) return (value / 1000).toFixed(precision) + 'K';
    return value.toFixed(precision);
  }

  private resolvePrecision(): number {
    const options = this.getOptions();

    // 1. Explicit precision
    if (options?.precision !== null && options?.precision !== undefined) {
      return options.precision;
    }
    // 2. Derive from minMove
    if (options?.minMove != null && options.minMove > 0) {
      const minMoveStr = options.minMove.toString();
      const decimalIdx = minMoveStr.indexOf('.');
      if (decimalIdx !== -1) return minMoveStr.length - decimalIdx - 1;
      return 0;
    }
    // 3. Auto-detect from data (cached)
    if (this.paneState.detectedPrecision === null) {
      this.paneState.detectedPrecision = this.detectPrecisionFromData();
    }
    return this.paneState.detectedPrecision ?? 2;
  }

  private detectPrecisionFromData(): number | null {
    const { data } = this.chart.state;
    if (data.length === 0) return 2;
    let maxDecimals = 0;
    const sampleSize = Math.min(100, data.length);
    for (let i = 0; i < sampleSize; i++) {
      const bar = data[i];
      const val = this.getValueAtBar(bar, i);
      if (val != null) {
        const str = val.toString();
        const idx = str.indexOf('.');
        if (idx !== -1) maxDecimals = Math.max(maxDecimals, str.length - idx - 1);
      }
    }
    return maxDecimals > 0 ? maxDecimals : 2;
  }

  /**
   * Extract the pane's value from a bar.
   * Override if the value isn't bar.volume (e.g. RSI computes from bar).
   */
  protected getValueAtBar(bar: Bar, barIndex?: number): number | undefined {
    return this.getTooltipValue(bar, barIndex) ?? undefined;
  }

  /**
   * Check if the crosshair is hovering over a bar and return the
   * indicator value at that bar + the tooltip color. Returns null
   * when the crosshair is not active or the value isn't defined.
   */
  private getHoveredValue(chart: IChart): { value: number; color: string } | null {
    try {
      const crosshair = (chart as any).crosshair;
      if (!crosshair || !crosshair.visible) return null;
      const x = crosshair.x;
      if (x == null) return null;
      const barIndex = xToIndex(x, chart.state);
      if (barIndex < 0 || barIndex >= chart.state.data.length) return null;
      const bar = chart.state.data[barIndex];
      if (!bar) return null;
      const value = this.getTooltipValue(bar, barIndex);
      if (value == null || isNaN(value)) return null;
      return { value, color: this.getTooltipColor(bar) };
    } catch {
      return null;
    }
  }

  getContextData(): Record<string, any> {
    const opts = this.getOptions();
    return {
      show: opts?.show ?? false,
      heightPercent: opts?.heightPercent ?? 0.2,
      scale: this.paneState.scale,
      offset: this.paneState.offset
    };
  }

  handleWheel(chart: IChart, deltaY: number): boolean {
    this.paneState.scale *= (deltaY > 0 ? 0.87 : 1.15);
    this.paneState.scale = Math.max(1.0, Math.min(this.paneState.scale, 10));
    return true;
  }

  handleDrag(chart: IChart, deltaY: number): void {
    this.paneState.scale *= (1 - deltaY / (200 * 5));
    this.paneState.scale = Math.max(1.0, Math.min(this.paneState.scale, 10));
  }

  handleDblClick(chart: IChart): void {
    this.paneState.scale = 1.0;
    this.paneState.offset = 0;
  }

  handleSeparatorDrag(chart: IChart, deltaY: number, totalHeight: number): void {
    if (deltaY === 0) return;
    const panes = chart.getActiveSubPanes();
    const index = panes.indexOf(this);
    if (index < 0) return;

    const h = chart.state.h;
    const MIN_PCT = 0.05;
    const MAX_PCT = 0.5;
    const toPct = (height: number): number =>
      Math.max(MIN_PCT, Math.min(MAX_PCT, height / h));

    let layouts = getSubPaneStack(chart);
    if (layouts.length !== panes.length) return;
    const budgetPx = getSubPaneBudgetPx(chart);

    // If the stack is auto-scaled to fit the budget, materialize the visible
    // effective heights into configured percentages first. This anchors the
    // drag to what is on screen and lets resizing stay local (no global
    // rescaling of unrelated panes). Extreme stacks whose minimum configured
    // percentages cannot fit the budget keep the proportional edit fallback.
    const requestedPx = layouts.reduce((sum, l) => sum + l.desired, 0);
    if (requestedPx > budgetPx) {
      const normalized = layouts.map(l => toPct(l.height));
      const materialized = normalized.map(p => Math.round(h * p));
      const exact = materialized.every((v, i) => v === layouts[i].height);
      const fits = materialized.reduce((sum, v) => sum + v, 0) <= budgetPx + 1e-6;
      if (!exact || !fits) {
        const opts = this.getOptions();
        if (!opts) return;
        const hPct = (opts.heightPercent ?? 0.2) - (deltaY / totalHeight);
        opts.heightPercent = Math.max(MIN_PCT, Math.min(MAX_PCT, hPct));
        return;
      }
      for (let i = 0; i < panes.length; i++) {
        const opts = panes[i].getOptions();
        if (opts) opts.heightPercent = normalized[i];
      }
      layouts = getSubPaneStack(chart);
    }

    const heights = layouts.map(l => l.height);
    const minPx = Math.round(h * MIN_PCT);
    const maxPx = Math.round(h * MAX_PCT);

    if (index === 0) {
      // Separator between main chart and first pane: main absorbs the
      // opposite side, clamped so combined panes never exceed the budget
      // (main-chart minimum). Other panes never change.
      const others = heights.slice(1).reduce((sum, v) => sum + v, 0);
      const maxTotalPx = Math.floor(budgetPx + 1e-6);
      const maxFirstPx = Math.max(minPx, Math.min(maxPx, maxTotalPx - others));
      const nextFirst = Math.max(minPx, Math.min(maxFirstPx, heights[0] - deltaY));
      const opts = panes[0].getOptions();
      if (opts) opts.heightPercent = toPct(nextFirst);
    } else {
      // Separator between adjacent panes: transfer height between them while
      // their combined height stays constant (other panes/main unchanged).
      const pairSum = heights[index - 1] + heights[index];
      let nextBelow = Math.max(minPx, Math.min(maxPx, heights[index] - deltaY));
      nextBelow = Math.max(pairSum - maxPx, Math.min(pairSum - minPx, nextBelow));
      const nextAbove = pairSum - nextBelow;
      const aboveOpts = panes[index - 1].getOptions();
      const belowOpts = panes[index].getOptions();
      if (aboveOpts) aboveOpts.heightPercent = toPct(nextAbove);
      if (belowOpts) belowOpts.heightPercent = toPct(nextBelow);
    }
  }
}