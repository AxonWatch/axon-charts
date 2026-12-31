import { DataManager } from './data.js';
import { Renderer } from './renderer.js';
import { Crosshair } from '../ui/crosshair.js';
import { EventManager } from '../interaction/events.js';
import { ChartOptions, Bar, Drawing, ScrollLockChangeCallback, ChartCommand, ChartState, CrosshairMoveCallback, BarClickCallback, VisibleRangeChangeCallback, CandleCloseCallback, DrawingChangeCallback, OverlaySnapshot } from '../types/index.js';
import { LIB_VERSION } from '../version.js';
import { LAYOUT } from './layout.js';
import { priceToY, indexToX, xToIndex, deriveVisibleStartIdx, clampOffsetX, calculateRightEdgeOffset } from '../utils/projection.js';
import { deepMerge, deepClone } from '../utils/merge.js';
import { PriceFormatter } from '../utils/formatter.js';
import { migrateSnapshot } from '../utils/migrate.js';
import { percentB, bandwidth, priceVsMA, macdHistogramTrend, macdCrossedSignal, rsiDistanceFromMid, stochKMinusD, closeVsATR, windowStats, windowPivots, positionInChannel, returnPct, bodyRatio, wicks } from '../utils/derived.js';
import { getSubPaneStack, subPaneStackTotal, subPaneStackRequested } from '../utils/subPaneLayout.js';
import { PriceScaleAPI } from '../api/price-scale.js';
import { TimeScaleAPI } from '../api/time-scale.js';
import { CrosshairAPI } from '../api/crosshair.js';
import { validateOptions, validateDrawing } from '../utils/validation.js';
import { registerDrawingType as registerDrawingTypeImpl } from '../drawings/registry.js';
import type { DrawingRenderer } from '../drawings/DrawingRenderer.js';
import { DrawingController } from '../interaction/drawing-controller.js';
import type { Overlay } from '../overlays/Overlay.js';
import { registerOverlayType as registerOverlayTypeImpl, getOverlayTypeName, getOverlayType as getOverlayTypeImpl } from '../overlays/registry.js';
import { VolumeSubPane } from '../subpanes/VolumeSubPane.js';
import { RSISubPane } from '../subpanes/RSISubPane.js';
import { MACDSubPane } from '../subpanes/MACDSubPane.js';
import { StochasticSubPane } from '../subpanes/StochasticSubPane.js';
import { WilliamsRSubPane } from '../subpanes/WilliamsRSubPane.js';
import { CCISubPane } from '../subpanes/CCISubPane.js';
import { MFISubPane } from '../subpanes/MFISubPane.js';
import { ATRSubPane } from '../subpanes/ATRSubPane.js';
import { ADXSubPane } from '../subpanes/ADXSubPane.js';
import { OBVSubPane } from '../subpanes/OBVSubPane.js';
import { ROCSubPane } from '../subpanes/ROCSubPane.js';
import { AwesomeOscillatorSubPane } from '../subpanes/AwesomeOscillatorSubPane.js';
import { Attribution } from '../ui/Attribution.js';
import type { SubPane } from '../subpanes/SubPane.js';

const DEFAULT_OPTIONS = {
  layout: {
    width: 'auto',
    height: 'auto',
    background: '#1a1a1a',
    textColor: '#ffffff',
    fontSize: 12,
    fontFamily: 'system-ui',
    padding: { top: 40, right: 60, bottom: 35, left: 10 },
    borderVisible: false
  },
  grid: {
    show: true,
    vertLines: { show: true, color: '#2a2a2a', width: 1 },
    horzLines: { show: true, color: '#2a2a2a', width: 1 }
  },
  series: {
    type: 'candlestick',
    upColor: '#10B981',
    downColor: '#E11D48',
    lineColor: '#1E90FF',
    showMarkers: false,
    showLatestPriceMarker: true,
    showLatestPriceAnimation: true
  },
  priceScale: {
    mode: 'linear',
    scaleMargins: { top: 0.1, bottom: 0.1 },
    currentPrice: {
      show: true,
      showLine: true,
      showCountdown: false,
      countdownColor: 'rgba(255, 255, 255, 0.8)',
      lineStyle: 'dashed'
    },
    reverse: false
  },
  timeScale: {
    visible: true,
    timeVisible: true,
    secondsVisible: false,
    showFullDate: true,
    showDayOfWeek: true,
    dateFormat: 'MMM dd, yyyy',
    timezone: undefined,
    rightOffset: 80,
    barSpacing: 11,
    minBarSpacing: 4,
    maxBarSpacing: 1000
  },
  crosshair: {
    mode: 'magnet',
    showLabels: true,
    showTooltip: true,
    vertLine: { color: '#555555', width: 1, style: 'dashed' },
    horzLine: { color: '#555555', width: 1, style: 'dashed' },
  },
  menu: {
    enabled: true,
    items: undefined
  },
  behavior: {
    dragToZoom: true,
    scrollToZoom: true,
    pinchToZoom: true,
    panOnMouseDrag: true,
    dragPriceScale: true,
    autoScroll: true
  },
  data: {
    maxBars: 5000,
    autoCleanup: true
  },
  market: {
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    timeframe: '1m',
    source: '',
    show: false,
    fontSize: 15
  },
  watermark: {
    text: '',
    color: '#ffffff',
    fontSize: null,
    opacity: 0.07,
    show: false,
    rotate: false
  },
  subPane: {
    maxTotalHeightPercent: 0.45
  },
  attribution: {
    show: true
  },
  drawing: {
    magnet: false
  },
  context: {
    exposeData: false
  },
  volume: {
    show: false,
    upColor: '#10B981',
    downColor: '#E11D48',
    heightPercent: 0.2
  },
  rsi: {
    show: false,
    period: 14,
    heightPercent: 0.15,
    color: '#a855f7',
    overbought: 70,
    oversold: 30,
    showLevels: true
  },
  macd: {
    show: false,
    fastPeriod: 12,
    slowPeriod: 26,
    signalPeriod: 9,
    heightPercent: 0.15,
    macdColor: '#3b82f6',
    signalColor: '#f59e0b',
    histogramUpColor: '#10B981',
    histogramDownColor: '#E11D48'
  },
  stochastic: {
    show: false,
    kPeriod: 14,
    dPeriod: 3,
    smoothK: 3,
    heightPercent: 0.15,
    kColor: '#3b82f6',
    dColor: '#f59e0b',
    overbought: 80,
    oversold: 20,
    showLevels: true
  },
  williamsR: {
    show: false,
    period: 14,
    heightPercent: 0.15,
    color: '#ec4899',
    overbought: -20,
    oversold: -80,
    showLevels: true
  },
  cci: {
    show: false,
    period: 20,
    heightPercent: 0.15,
    color: '#06b6d4',
    upperLevel: 100,
    lowerLevel: -100,
    showLevels: true
  },
  mfi: {
    show: false,
    period: 14,
    heightPercent: 0.15,
    color: '#f97316',
    overbought: 80,
    oversold: 20,
    showLevels: true
  },
  atr: {
    show: false,
    period: 14,
    heightPercent: 0.15,
    color: '#14b8a6'
  },
  adx: {
    show: false,
    period: 14,
    heightPercent: 0.15,
    adxColor: '#3b82f6',
    plusDiColor: '#10B981',
    minusDiColor: '#E11D48',
    threshold: 25,
    showThreshold: true
  },
  obv: {
    show: false,
    heightPercent: 0.15,
    color: '#eab308'
  },
  roc: {
    show: false,
    period: 12,
    heightPercent: 0.15,
    color: '#8b5cf6'
  },
  awesomeOscillator: {
    show: false,
    fastPeriod: 5,
    slowPeriod: 34,
    heightPercent: 0.15,
    histogramUpColor: '#10B981',
    histogramDownColor: '#E11D48'
  }
};

/**
 * Generate a chart ID for the global __AXON_CHARTS__ registry.
 *
 * Priority:
 * 1. User-provided context.id (used verbatim)
 * 2. Opaque random token (ax-xxxxxx) — no pair inference, no stale associations.
 *
 * Opaque IDs force agents to read state.market for instrument info.
 * User-provided IDs are used verbatim (user takes responsibility for meaning).
 */
function generateChartId(options: ChartOptions): string {
  if (options.context?.id && options.context.id.trim().length > 0) {
    return options.context.id.trim();
  }
  return 'ax-' + Math.random().toString(36).slice(2, 8);
}

/**
 * Main Chart class - Core candlestick chart implementation
 */
export class Chart {
  public readonly container: HTMLElement;
  public options: Required<ChartOptions>;

  // Canvas layers
  private bgCanvas!: HTMLCanvasElement;
  mainCanvas!: HTMLCanvasElement;
  private bgCtx!: CanvasRenderingContext2D;
  private mainCtx!: CanvasRenderingContext2D;

  // UI modules
  public crosshair!: Crosshair;

  // Sub-panes (indicators, volume, etc.)
  private subPanes: Map<string, SubPane> = new Map();

  /** Effective sub-pane layout for the last render (budget-fitted).
   *  Shared with events.ts hit-testing via getSubPaneStack recomputation. */
  private _subPaneLayout: import('../utils/subPaneLayout.js').PaneLayout[] = [];
  private _subPaneShow: Map<string, boolean> = new Map();
  public volumeSubPane!: VolumeSubPane;
  public rsiSubPane!: RSISubPane;
  public macdSubPane!: MACDSubPane;
  public stochasticSubPane!: StochasticSubPane;
  public williamsRSubPane!: WilliamsRSubPane;
  public cciSubPane!: CCISubPane;
  public mfiSubPane!: MFISubPane;
  public atrSubPane!: ATRSubPane;
  public adxSubPane!: ADXSubPane;
  public obvSubPane!: OBVSubPane;
  public rocSubPane!: ROCSubPane;
  public awesomeOscillatorSubPane!: AwesomeOscillatorSubPane;

  // Chart state
  public state: {
    w: number;
    h: number;
    devicePixelRatio: number;
    barWidth: number;
    baseBarWidth: number;
    offsetX: number;
    priceMin: number;
    priceMax: number;
    data: Bar[];
    rightGap: number;
    topMargin: number;
    bottomMargin: number;
    chartBottom: number;
    subPaneHeight: number;
    priceScale: number;
    priceOffset: number;
    priceScaleMode: 'linear' | 'logarithmic' | 'percentage';
    axisWidth: number;
    reverse: boolean;
    referencePrice: number;
  };

  // Core modules
  /** Chart identifier in global __AXON_CHARTS__ registry */
  public readonly axonId: string = "";
  public dataManager: DataManager;
  public renderer: Renderer;
  public eventManager: EventManager;
  priceFormatter!: PriceFormatter;
  private priceScaleAPI: PriceScaleAPI;
  private timeScaleAPI: TimeScaleAPI;
  private _crosshairAPI: CrosshairAPI;

  // Attribution logo overlay
  private attribution!: Attribution;

  // Real-time Countdown management
  private countdownRafId: number | null = null;
  private _destroyed: boolean = false;
  private lastCountdownUpdate: number = 0;

  // Callbacks
  public onScrollLockChange?: ScrollLockChangeCallback;
  public onCrosshairMove?: CrosshairMoveCallback;
  public onBarClick?: BarClickCallback;
  public onVisibleRangeChange?: VisibleRangeChangeCallback;
  public onDataUpdate?: ((bars: Bar[]) => void) | null = null;
  public onCandleClose?: CandleCloseCallback;
  public onDrawingChange?: DrawingChangeCallback;
  private _drawings: Drawing[] = [];
  private _selectedDrawingId: string | null = null;
  /** Drawing-creation mode controller (click-to-create new drawings). */
  private drawingController: DrawingController;

  // Event handlers stored for proper removal
  private readonly handleResizeBound: () => void;
  private resizeObserver: ResizeObserver | null = null;
  private isResizing = false;

  constructor(container: HTMLElement | string, options: ChartOptions = {}) {
    // 1. Validation
    if (!container) throw new Error('AxonCharts: Container element is required');
    
    this.container = typeof container === 'string'
      ? document.querySelector(container)!
      : container;

    if (!this.container) {
      throw new Error(`AxonCharts: Container "${container}" not found`);
    }

    // 2. Validate and initialize options
    validateOptions(options);
    this.options = this.normalizeOptions(options);

    // Wire up callbacks from options
    this.onVisibleRangeChange = options.onVisibleRangeChange;
    this.onCrosshairMove = options.onCrosshairMove;
    this.onBarClick = options.onBarClick;
    this.onScrollLockChange = options.onScrollLockChange;
    this.onDataUpdate = options.onDataUpdate ?? null;
    this.onCandleClose = options.onCandleClose;
    this.onDrawingChange = options.onDrawingChange;

    // 3. Initialize state
    this.state = {
      w: 0,
      h: 0,
      devicePixelRatio: this.options.devicePixelRatio || window.devicePixelRatio || 1,
      barWidth: this.options.timeScale.barSpacing ?? 6,
      baseBarWidth: this.options.timeScale.barSpacing ?? 6,
      offsetX: 0,
      priceMin: 0,
      priceMax: 100,
      data: [],
      rightGap: this.options.timeScale.rightOffset ?? 0,
      topMargin: this.options.layout.padding?.top ?? LAYOUT.TOP_MARGIN,
      bottomMargin: this.options.layout.padding?.bottom ?? LAYOUT.BOTTOM_MARGIN,
      priceScale: 1.0,
      priceOffset: 0,
      priceScaleMode: this.options.priceScale.mode ?? 'linear',
      axisWidth: this.options.layout.padding?.right ?? LAYOUT.RIGHT_GAP,
      chartBottom: 0,
      subPaneHeight: 0,
      reverse: this.options.priceScale.reverse ?? false,
      referencePrice: 0
    };

    // 4. Initialize core modules
    this.dataManager = new DataManager(this.options.data.maxBars ?? 5000);
    this.dataManager.setAutoCleanup(this.options.data.autoCleanup ?? true);
    this.priceFormatter = new PriceFormatter(this.options.priceScale.priceFormat);
    this.renderer = new Renderer(this);
    this.initCanvases();
    this.crosshair = new Crosshair(this);
    this._crosshairAPI = new CrosshairAPI(this, this.crosshair);
    this.drawingController = new DrawingController(this);
    this.eventManager = new EventManager(this);
    this.attribution = new Attribution(this);
    this.priceScaleAPI = new PriceScaleAPI(this);
    this.timeScaleAPI = new TimeScaleAPI(this);

    // Initialize sub-panes
    this.volumeSubPane = new VolumeSubPane(this);
    this.addSubPane(this.volumeSubPane);
    this.rsiSubPane = new RSISubPane(this);
    this.addSubPane(this.rsiSubPane);
    this.macdSubPane = new MACDSubPane(this);
    this.addSubPane(this.macdSubPane);
    this.stochasticSubPane = new StochasticSubPane(this);
    this.addSubPane(this.stochasticSubPane);
    this.williamsRSubPane = new WilliamsRSubPane(this);
    this.addSubPane(this.williamsRSubPane);
    this.cciSubPane = new CCISubPane(this);
    this.addSubPane(this.cciSubPane);
    this.mfiSubPane = new MFISubPane(this);
    this.addSubPane(this.mfiSubPane);
    this.atrSubPane = new ATRSubPane(this);
    this.addSubPane(this.atrSubPane);
    this.adxSubPane = new ADXSubPane(this);
    this.addSubPane(this.adxSubPane);

    this.obvSubPane = new OBVSubPane(this);
    this.addSubPane(this.obvSubPane);
    this.rocSubPane = new ROCSubPane(this);
    this.addSubPane(this.rocSubPane);
    this.awesomeOscillatorSubPane = new AwesomeOscillatorSubPane(this);
    this.addSubPane(this.awesomeOscillatorSubPane);

    this.startCountdownTimer();

    // Generate chart ID for AI agent registry (handles user-provided ID, market pair, or auto-increment)
    this.axonId = generateChartId(this.options);

    // Register in global AI agent registry
    if (typeof window !== 'undefined' && this.options.context.discoverable !== false) {
      const registry = (window as any).__AXON_CHARTS__;
      if (registry) {
        registry.charts[this.axonId] = this;
      }
      // Set DOM attribute for agent discovery
      this.container.setAttribute('data-axon-charts-id', this.axonId);
    }

    // 5. Setup Resize Listeners (Memory Leak Protected)
    this.handleResizeBound = () => {
      try {
        this.resize();
      } catch (error) {
        console.warn('AxonCharts: Window resize error:', error);
      }
    };
    window.addEventListener('resize', this.handleResizeBound);

    // Use ResizeObserver for better container resize tracking
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        try {
          for (const entry of entries) {
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0) {
              this.resize(width, height);
            }
          }
        } catch (error) {
          // Silently handle ResizeObserver errors to prevent SES exceptions
          console.warn('AxonCharts: ResizeObserver callback error:', error);
        }
      });
      this.resizeObserver.observe(this.container);
    }

    // Initial resize (delayed to ensure container layout is complete)
    requestAnimationFrame(() => {
      try {
        this.resize();
      } catch (error) {
        console.warn('AxonCharts: Initial resize error:', error);
      }
    });
  }

  private initCanvases(): void {
    this.bgCanvas = document.createElement('canvas');
    this.mainCanvas = document.createElement('canvas');

    [this.bgCanvas, this.mainCanvas].forEach(canvas => {
      canvas.style.position = 'absolute';
      canvas.style.top = '0';
      canvas.style.left = '0';
      canvas.style.display = 'block';
    });

    this.bgCtx = this.bgCanvas.getContext('2d', { alpha: false })!;
    this.mainCtx = this.mainCanvas.getContext('2d', { alpha: true })!;

    // Set the chart font on bgCtx so the first axis-width measurement uses the correct font
    // (updatePriceScale measures before drawBackground sets the font)
    this.bgCtx.font = `${this.options.layout.fontSize}px ${this.options.layout.fontFamily}`;

    this.container.appendChild(this.bgCanvas);
    this.container.appendChild(this.mainCanvas);
  }

  public resize(width?: number, height?: number): void {
    if (this._destroyed) return;
    // Prevent reentrant resize calls (can happen with ResizeObserver + window resize)
    if (this.isResizing) {
      return;
    }

    this.isResizing = true;

    try {
      // If dimensions provided, use them. Otherwise read from container.
      let targetWidth = width;
      let targetHeight = height;

      if (targetWidth === undefined || targetHeight === undefined) {
        // Layout options can override container dimensions
        const containerW = typeof this.options.layout.width === 'number'
          ? this.options.layout.width
          : this.container.clientWidth;
        const containerH = typeof this.options.layout.height === 'number'
          ? this.options.layout.height
          : this.container.clientHeight;

        targetWidth = targetWidth ?? containerW;
        targetHeight = targetHeight ?? containerH;
      }

      // Ensure minimum valid dimensions
      const newWidth = Math.max(1, targetWidth);
      const newHeight = Math.max(1, targetHeight);

      // === Hidden-container guard ===
      // A container at/below RESIZE_MIN_DIM on either axis cannot render
      // meaningful geometry (display:none reads 0; animation shrink-downs
      // pass through degenerate widths). Previously Math.max(1, …) processed
      // these as real 1px charts: the preserve-center re-anchor stored a
      // corrupt offset (negative chart area → offset pointing hours into the
      // future), and on show-back the re-anchor was skipped because the
      // "old center" no longer resolved — leaving a window shifted far into
      // the future. Now: keep the last sane geometry untouched; the next
      // resize at a visible size re-anchors correctly from it.
      if (newWidth <= LAYOUT.RESIZE_MIN_DIM || newHeight <= LAYOUT.RESIZE_MIN_DIM) {
        return;
      }

      // Skip if dimensions haven't actually changed (prevents unnecessary redraws)
      if (this.state.w === newWidth && this.state.h === newHeight) {
        return;
      }

      const oldWidth = this.state.w;
      // Capture OLD center pixel BEFORE state.w is updated.
      // This is the pixel the user was actually looking at — must use the old
      // width, not the new one, to find the correct center bar.
      const oldCenterX = (oldWidth - this.state.axisWidth) / 2;
      this.state.w = newWidth;
      this.state.h = newHeight;

      // Pre-compute center bar index BEFORE scaling barWidth.
      // Uses oldCenterX (from old width) with old barWidth and old offsetX —
      // a fully consistent old coordinate system. After barWidth is scaled,
      // using the new width's center would mix coordinate systems and pick
      // the wrong bar.
      let preservedCenterIdx = -1;
      if (!this.dataManager.isEmpty && oldCenterX > 0 && this.state.barWidth > 0) {
        const raw = xToIndex(oldCenterX, this.state);
        if (!isNaN(raw) && isFinite(raw)) {
          preservedCenterIdx = Math.max(0, Math.min(Math.round(raw), this.dataManager.length - 1));
        }
      }

      // Scale barWidth to match the new width, preserving the visible range.
      // Without this, candles render at the old pixel width after resize,
      // causing them to appear "cut" at the chart edges.
      if (oldWidth >= 50 && newWidth >= 50 && this.state.barWidth > 0) {
        const ratio = newWidth / oldWidth;
        const minSpacing = this.options.timeScale.minBarSpacing ?? 4;
        const maxSpacing = this.options.timeScale.maxBarSpacing ?? 1000;
        this.state.barWidth = Math.max(minSpacing, Math.min(maxSpacing, this.state.barWidth * ratio));
        this.options.timeScale.barSpacing = this.state.barWidth;
      }

      // Smart resize: Adjust offset based on autoScroll state
      const isAutoScrolling = this.isAutoScrolling();

      try {
        if (isAutoScrolling && !this.dataManager.isEmpty) {
          // Option 1: Anchor to latest candle (user is watching live data)
          // Same chart-area guard as Option 2: on degenerate widths
          // (area can't fit one bar) the right-edge formula yields a
          // nonsense offset — skip and keep the existing position.
          if ((this.state.w - this.state.axisWidth) >= this.state.barWidth) {
            this.state.offsetX = calculateRightEdgeOffset(
              this.dataManager.length,
              this.state.barWidth,
              this.state.w,
              this.state.rightGap,
              this.state.axisWidth
            );
          }
        } else if (!this.dataManager.isEmpty) {
          // Option 2: Preserve visible center (user is viewing historical data)
          // Use the pre-computed center index (computed before barWidth scaling
          // so the coordinate system was still consistent).
          // Chart-area guard: if the NEW area cannot show even one bar
          // (width minus axis ≤ 0 on animating/collapsed containers), skip
          // the re-anchor entirely — keeping the current offset is the only
          // non-corrupting choice, and a later resize at a real size takes
          // over normally.
          if (preservedCenterIdx >= 0 && (this.state.w - this.state.axisWidth) >= this.state.barWidth) {
            const newChartAreaWidth = this.state.w - this.state.axisWidth;
            const targetCenterPixelX = newChartAreaWidth / 2;
            const targetIndexX = preservedCenterIdx * this.state.barWidth;

            // targetCenterPixelX = targetIndexX + newOffsetX + (barWidth / 2)
            // newOffsetX = targetCenterPixelX - targetIndexX - (barWidth / 2)
            const newOffsetX = targetCenterPixelX - targetIndexX - (this.state.barWidth / 2);

            // Validate newOffsetX before clamping
            if (!isNaN(newOffsetX) && isFinite(newOffsetX)) {
              // Clamp the new offset to prevent off-screen rendering
              this.state.offsetX = clampOffsetX(
                newOffsetX,
                this.state.barWidth,
                this.dataManager.length,
                this.state.w,
                this.state.rightGap,
                this.state.axisWidth
              );
            }
          }
          // If dimensions are invalid or calculations fail, keep existing offset
        }
      } catch (error) {
        // If any calculation fails, log warning and keep existing offset
        console.warn('AxonCharts: Smart resize calculation failed, keeping existing offset:', error);
        // Offset remains unchanged - safe fallback
      }

      [this.bgCanvas, this.mainCanvas].forEach(canvas => {
        canvas.width = this.state.w * this.state.devicePixelRatio;
        canvas.height = this.state.h * this.state.devicePixelRatio;
        canvas.style.width = this.state.w + 'px';
        canvas.style.height = this.state.h + 'px';
      });

      this.bgCtx.setTransform(this.state.devicePixelRatio, 0, 0, this.state.devicePixelRatio, 0, 0);
      this.mainCtx.setTransform(this.state.devicePixelRatio, 0, 0, this.state.devicePixelRatio, 0, 0);
      this.mainCtx.imageSmoothingEnabled = false;

      // Reset font after canvas resize (width/height change resets context state)
      this.bgCtx.font = `${this.options.layout.fontSize}px ${this.options.layout.fontFamily}`;

      this.renderer.createBuffer();
      this.crosshair.resize(this.state.w, this.state.h, this.state.devicePixelRatio);
      // Re-evaluate attribution badge visibility for the new container width
      this.attribution.applyVisibility();

      try {
        this.render();
        // Trigger visible range change callback after resize
        this.triggerVisibleRangeChange();

        // Re-sync the follow flag AFTER the re-anchor (the flag decides
        // which recovery branch a later resize takes — it must match what
        // is on screen now). noDemote: resize alone never demotes a
        // following chart. Runs after the event so a promotion →
        // following chart renders its live edge next frame.
        this.eventManager.checkAutoScrollState(true);
      } catch (renderError) {
        console.warn('AxonCharts: Render failed during resize:', renderError);
      }
    } finally {
      // Always reset the resizing flag, even if errors occur
      this.isResizing = false;
    }
  }

  private updatePriceScale(): boolean {
    if (this.dataManager.isEmpty) return false;

    const { h, w, barWidth, priceScale } = this.state;
    const firstVisibleIdx = deriveVisibleStartIdx(this.state, this.dataManager.length);
    
    // Use dynamic axisWidth for visible end calculation
    const visibleEnd = Math.min(
      firstVisibleIdx + Math.ceil((w - this.state.axisWidth) / barWidth) + 5,
      this.dataManager.length
    );

    const range = this.dataManager.getPriceRange(
      firstVisibleIdx,
      visibleEnd - firstVisibleIdx,
      this.options.priceScale.scaleMargins
    );
    const mid = (range.max + range.min) / 2;
    const halfRange = ((range.max - range.min) / 2) * priceScale;

    this.state.priceMin = mid - halfRange;
    this.state.priceMax = mid + halfRange;

    // In percentage mode, convert priceMin/Max to percentage space and set reference price
    if (this.options.priceScale.mode === 'percentage') {
      const firstVisibleBar = this.dataManager.data[firstVisibleIdx];
      if (firstVisibleBar) {
        this.state.referencePrice = firstVisibleBar.open;
        const ref = this.state.referencePrice;
        if (ref > 0) {
          this.state.priceMin = ((mid - halfRange - ref) / ref) * 100;
          this.state.priceMax = ((mid + halfRange - ref) / ref) * 100;
        }
      }
    }

    // --- DYNAMIC AXIS WIDTH ---
    // Ensure font is set before measuring (context state can be lost)
    this.bgCtx.font = `${this.options.layout.fontSize}px ${this.options.layout.fontFamily}`;
    const requiredWidth = this.priceFormatter.measureRequiredWidth(this.bgCtx, this.state.priceMin, this.state.priceMax);

    // Update if required width changed at all (snapping to 5px increments prevents most jitter)
    const currentWidth = this.state.axisWidth;
    if (requiredWidth !== currentWidth) {
      const minAxisWidth = this.options.layout.padding?.right ?? LAYOUT.RIGHT_GAP;
      this.state.axisWidth = Math.max(minAxisWidth, requiredWidth);
      return true;
    }

    return false;
  }

  /**
   * Fast price scale update for high-frequency tick streams.
   * Only recalculates when the last bar's high/low exceeds the current range
   * by more than the hysteresis threshold (1.5% of current range).
   * Prevents micro-updates and flickering during normal noise.
   * Returns true if range expanded (caller should redraw background).
   */
  private updatePriceScaleFast(): boolean {
    if (this.dataManager.isEmpty) return false;

    const lastBar = this.dataManager.data[this.dataManager.length - 1];
    if (!lastBar) return false;

    const currentRange = this.state.priceMax - this.state.priceMin;
    if (currentRange <= 0) return false;

    // Hysteresis: 1.5% threshold prevents jitter from normal market noise
    const threshold = currentRange * 0.015;

    const needsUpdate =
      lastBar.high > this.state.priceMax + threshold ||
      lastBar.low < this.state.priceMin - threshold;

    if (!needsUpdate) return false;

    // Recalculate using existing price range logic
    const { h, w, barWidth, priceScale } = this.state;
    const firstVisibleIdx = deriveVisibleStartIdx(this.state, this.dataManager.length);

    const visibleEnd = Math.min(
      firstVisibleIdx + Math.ceil((w - this.state.axisWidth) / barWidth) + 5,
      this.dataManager.length
    );

    const range = this.dataManager.getPriceRange(
      firstVisibleIdx,
      visibleEnd - firstVisibleIdx,
      this.options.priceScale.scaleMargins
    );
    const mid = (range.max + range.min) / 2;
    const halfRange = ((range.max - range.min) / 2) * priceScale;

    this.state.priceMin = mid - halfRange;
    this.state.priceMax = mid + halfRange;

    // In percentage mode, convert priceMin/Max to percentage space and set reference price
    if (this.options.priceScale.mode === 'percentage') {
      const firstVisibleBar = this.dataManager.data[firstVisibleIdx];
      if (firstVisibleBar) {
        this.state.referencePrice = firstVisibleBar.open;
        const ref = this.state.referencePrice;
        if (ref > 0) {
          this.state.priceMin = ((mid - halfRange - ref) / ref) * 100;
          this.state.priceMax = ((mid + halfRange - ref) / ref) * 100;
        }
      }
    }

    return true;
  }

  /**
   * Adjust the horizontal viewport after a live bar mutation.
   *
   * Candle lifecycle detection and viewport displacement are separate
   * concerns: when the retention limit evicts the oldest bar while a new
   * candle is appended, the newest bar keeps its final array index, so the
   * viewport must NOT shift again (the old blind `offsetX -= barWidth`
   * caused cumulative drift at maxBars).
   *
   * - Following: keep the latest bar at its intended right-edge position
   *   preserving the user's gap; new bar count determines the edge.
   * - Not following: preserve visible timestamps while they remain in the
   *   dataset — evicting E oldest bars shifts indices by -E, compensated
   *   by shifting the offset by +E bar widths.
   */
  private applyAppendedBarViewport(outcome: 'initialized' | 'updated' | 'appended', previousLength: number): void {
    if (outcome === 'updated') return;
    const { barWidth, axisWidth, w, rightGap } = this.state;
    const chartAreaWidth = w - axisWidth;
    if (chartAreaWidth <= 0 || barWidth <= 0) return;

    const following = this.options.behavior.autoScroll && this.isAutoScrolling();
    const newLength = this.dataManager.length;

    if (outcome === 'initialized') {
      if (following && newLength > 0) {
        this.state.offsetX = calculateRightEdgeOffset(newLength, barWidth, w, rightGap, axisWidth);
      }
      return;
    }

    // appended
    const evicted = Math.max(0, previousLength + 1 - newLength);
    if (following) {
      const oldEdge = chartAreaWidth - rightGap - 1 - previousLength * barWidth;
      const userGapPx = this.state.offsetX - oldEdge;
      const newEdge = chartAreaWidth - rightGap - 1 - newLength * barWidth;
      let nextOffset = newEdge + userGapPx;
      const maxOffsetX = chartAreaWidth - barWidth * 2;
      nextOffset = Math.min(maxOffsetX, nextOffset);
      this.state.offsetX = nextOffset;
      return;
    }

    // Viewing historical data: preserve visible timestamps while they
    // remain in the retained dataset, but settle at the earliest supported
    // historical boundary instead of contracting/resetting repeatedly.
    if (evicted > 0) {
      const offsetBefore = this.state.offsetX;
      // Earliest boundary allowed by the existing navigation clamp (0 for
      // long datasets; right-aligned min offset when data fits the view).
      const boundaryOffset = clampOffsetX(0, barWidth, newLength, w, rightGap, axisWidth);
      if (offsetBefore < boundaryOffset) {
        const lastVisibleOld = Math.min(
          previousLength - 1,
          Math.floor((chartAreaWidth - 1 - offsetBefore) / barWidth)
        );
        if (lastVisibleOld >= 0) {
          // Preserve timestamps while possible, but never auto-create an
          // empty region before the earliest retained bar: clamp to the
          // stable historical boundary once displacement would pass it.
          const candidate = offsetBefore + evicted * barWidth;
          this.state.offsetX = Math.min(candidate, boundaryOffset);
        }
        // If the viewport showed no data at all (virtual future region),
        // leave its offset unchanged so eviction cannot move it.
      }
      // offsetBefore >= boundaryOffset: already at (or intentionally right
      // of) the earliest historical boundary — keep the user's position.
      // This makes the fallback stable: subsequent evictions keep the same
      // anchored view instead of contracting to one candle then resetting.
    }
  }

  /**
   * Render every active sub-pane using the authoritative budget-adjusted
   * layout geometry, clipped to its allocated vertical region so indicator
   * content can never bleed into neighboring panes or the main chart.
   */
  private renderSubPanes(ctx: CanvasRenderingContext2D): void {
    if (this.state.data.length === 0) return;
    for (const layout of this._subPaneLayout) {
      const top = this.state.chartBottom + layout.top;
      if (layout.height <= 0) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, top, this.state.w, layout.height);
      ctx.clip();
      layout.pane.render(ctx, this, top, layout.height);
      ctx.restore();
    }
  }

  public render(): void {
    if (this._destroyed) return;
    this.state.data = this.dataManager.data;

    // === Sub-pane geometry with total-height budget ===
    // Single layout pass shared with events.ts hit-testing (getSubPaneStack):
    // effective stack total can shrink below the requested sum when the
    // combined pane heights would exceed subPane.maxTotalHeightPercent —
    // the main candle area keeps at least (1 - budget) of chart height.
    this._subPaneLayout = getSubPaneStack(this);
    const totalHeight = subPaneStackTotal(this._subPaneLayout);
    this.state.subPaneHeight = totalHeight;
    this.state.chartBottom = this.state.h - this.state.bottomMargin - totalHeight;

    const layoutChanged = this.updatePriceScale();

    // Recreate buffer ONLY if layout changed
    if (layoutChanged) {
      this.renderer.createBuffer();
    }

    this.renderer.renderCandles();
    this.renderer.drawBackground(this.bgCtx, true);
    this.renderer.drawViewport(this.mainCtx);
    this.renderSubPanes(this.bgCtx);
    this.crosshair.draw();
  }

  /**
   * Trigger onVisibleRangeChange callback with current visible range
   */
  private _lastRangeChangeTime: number = 0;

  public triggerVisibleRangeChange(): void {
    if (!this.onVisibleRangeChange || this.dataManager.isEmpty) return;
    const now = Date.now();
    if (now - this._lastRangeChangeTime < 200) return;
    this._lastRangeChangeTime = now;

    const { w, axisWidth, barWidth, offsetX } = this.state;
    const data = this.dataManager.data;

    const fromIndex = deriveVisibleStartIdx(this.state, data.length);
    const barsVisible = Math.ceil((w - axisWidth) / barWidth);
    const toIndex = Math.min(fromIndex + barsVisible, data.length - 1);

    // Read actual bar.time directly — avoids fictional timestamps during data gaps
    const fromTime = data[fromIndex]?.time ?? Date.now();
    const toTime = data[toIndex]?.time ?? Date.now();

    this.onVisibleRangeChange({
      fromIndex,
      toIndex,
      fromTime,
      toTime
    });
  }

  public setData(bars: Bar[]): void {
    if (!Array.isArray(bars)) throw new Error('AxonCharts: Data must be an array');
    
    // Validate structural integrity of data
    for (const bar of bars) {
      this.validateBar(bar);
    }

    // Invalidate measurement cache — new data means completely different prices
    this.priceFormatter.resetMeasurement();

    this.dataManager.setData(bars, this.options.data.autoCleanup);
    if (this.dataManager.length === 0) return;
    this.state.offsetX = calculateRightEdgeOffset(this.dataManager.length, this.state.barWidth, this.state.w, this.state.rightGap, this.state.axisWidth);
    this.render();
  }

  public appendBar(bar: Bar): void {
    const previousLength = this.dataManager.length;
    this.validateBar(bar);
    this.dataManager.appendBar(bar);
    this.applyAppendedBarViewport(previousLength === 0 ? 'initialized' : 'appended', previousLength);
    this.render();
    if (this.onDataUpdate) this.onDataUpdate([bar]);
  }

  /**
   * Prepend historical bars to the beginning of the chart.
   * Keeps the current viewport position — does not jump to the latest bar.
   * Use this in combination with onVisibleRangeChange to load more history
   * when the user scrolls to the first bar.
   */
  public prependData(bars: Bar[]): void {
    if (!Array.isArray(bars)) throw new Error('AxonCharts: Data must be an array');
    if (bars.length === 0) return;

    for (const bar of bars) {
      this.validateBar(bar);
    }

    // Invalidate measurement cache — new data changes the price range
    this.priceFormatter.resetMeasurement();

    // Insert at beginning
    this.dataManager.prependData(bars);

    // Shift offsetX left by the width of the new bars to keep the viewport
    // showing the same bars at the same screen positions
    this.state.offsetX -= bars.length * this.state.barWidth;

    this.renderer.createBuffer();
    this.render();

    if (this.onDataUpdate) this.onDataUpdate(bars);
  }

  public updateLastBar(bar: Bar): void {
    const previousLength = this.dataManager.length;
    // Capture the bar that is about to close BEFORE the data mutation.
    // When updateLastBar appends a new bar (time advanced), this is the finalized
    // version of the previous candle — its O/H/L/C/volume are final.
    const closingBar = previousLength > 0 ? this.dataManager.data[previousLength - 1] : null;
    this.validateBar(bar);
    // Derive the mutation outcome from pre-mutation state (independent of
    // dataset length, which stays constant when maxBars evicts an old bar).
    const outcome: 'initialized' | 'updated' | 'appended' =
      previousLength === 0 ? 'initialized' : (bar.time === (closingBar as Bar).time ? 'updated' : 'appended');
    this.dataManager.updateLastBar(bar);
    this.applyAppendedBarViewport(outcome, previousLength);

    // A candle just closed — notify listeners with the finalized bar.
    if (outcome === 'appended' && this.onCandleClose && closingBar) {
      this.onCandleClose(closingBar);
    }

    this.render();
    if (this.onDataUpdate && this.dataManager.length > 0) this.onDataUpdate([bar]);
  }

  /**
   * Lightweight live update for high-frequency tick streams.
   * Skips full buffer re-render, grid/axis redraw, and axis width re-measurement.
   * Only re-draws the last candle in the buffer and copies to screen.
   * ~10-20x faster than updateLastBar() for rapid stream updates.
   *
   * Use this when receiving 10+ ticks/second.
   * Fall back to updateLastBar() occasionally when the candle closes
   * so axes/grid catch up with any price range changes.
   */
  public updateLastBarFast(bar: Bar): void {
    const previousLength = this.dataManager.length;
    // Capture the bar that is about to close BEFORE the data mutation.
    // See updateLastBar() for rationale.
    const closingBar = previousLength > 0 ? this.dataManager.data[previousLength - 1] : null;
    this.validateBar(bar);
    const outcome: 'initialized' | 'updated' | 'appended' =
      previousLength === 0 ? 'initialized' : (bar.time === (closingBar as Bar).time ? 'updated' : 'appended');
    this.dataManager.updateLastBar(bar);

    // New candle (or first live bar): full render handles buffer boundary,
    // auto-scroll and axis updates. Candle lifecycle is derived from the
    // actual mutation outcome, never from dataset length (constant at maxBars).
    if (outcome === 'appended' || outcome === 'initialized') {
      this.applyAppendedBarViewport(outcome, previousLength);
      if (outcome === 'appended' && this.onCandleClose && closingBar) {
        this.onCandleClose(closingBar);
      }
      this.renderer.createBuffer();
      this.render();
      if (this.onDataUpdate) this.onDataUpdate([bar]);
      return;
    }

    // Fast price scale check: update priceMin/priceMax if range expanded
    // beyond hysteresis threshold (1.5%). Only redraws background when needed.
    const rangeChanged = this.updatePriceScaleFast();

    // Same-candle high-frequency path: keep pre-render update notification
    // timing (plugins may refresh calculations before the redraw).
    if (this.onDataUpdate) this.onDataUpdate([bar]);

    // Lightweight path: only update last candle in buffer, then composite
    this.renderer.updateLastCandleInBuffer();
    this.renderer.drawViewport(this.mainCtx);

    // Redraw background if price range expanded significantly (flash crash).
    // drawBackground clears the entire bg canvas (including sub-pane regions),
    // so restore active sub-panes with the same effective layout geometry.
    if (rangeChanged) {
      this.renderer.drawBackground(this.bgCtx, true);
      this.renderSubPanes(this.bgCtx);
    }

    // Current price line is drawn atomically inside drawViewport — no separate call needed
  }

  /**
   * Internal validation for Bar structure
   */
  private validateBar(bar: Bar): void {
    if (!bar) throw new Error('AxonCharts: Bar data is null or undefined');
    const fields: (keyof Bar)[] = ['time', 'open', 'high', 'low', 'close'];
    for (const field of fields) {
      if (typeof bar[field] !== 'number' || !Number.isFinite(bar[field] as number)) {
        throw new Error(`AxonCharts: Invalid bar data. Field "${field}" must be a finite number.`);
      }
    }
    // Optional volume: absent/null allowed; when supplied it must be finite.
    if (bar.volume != null && (typeof bar.volume !== 'number' || !Number.isFinite(bar.volume))) {
      throw new Error('AxonCharts: Invalid bar data. Field "volume" must be a finite number.');
    }
  }

  public getContext() {
    const { w, h, axisWidth, priceMin, priceMax, barWidth, offsetX, rightGap, topMargin, bottomMargin } = this.state;
    const data = this.dataManager.data;
    const usableWidth = w - axisWidth;
    const startIdx = Math.max(0, Math.ceil((1 - offsetX - barWidth) / barWidth));
    const endIdx = Math.min(data.length - 1, Math.floor((usableWidth - 1 - offsetX) / barWidth));
    const visibleBars = data.slice(startIdx, endIdx + 1);
    const usableH = h - topMargin - bottomMargin;
    const pricePerPixel = (priceMax - priceMin) / (usableH || 1);
    const timePerBar = data.length > 1 ? data[1].time - data[0].time : 0;

    const result: Record<string, any> = {
      viewport: { width: w, height: h, rightGap,
        visibleRange: { fromIndex: startIdx, toIndex: endIdx, fromTime: data[startIdx]?.time, toTime: data[endIdx]?.time },
        priceRange: { min: priceMin, max: priceMax },
        scales: { pricePerPixel, timePerBar, barWidth }
      },
      state: { id: this.axonId, version: LIB_VERSION, totalBars: data.length, isAutoScrolling: this.isAutoScrolling(),
        seriesType: this.options.series?.type ?? 'candlestick',
        market: {
          baseAsset: this.options.market?.baseAsset || null,
          quoteAsset: this.options.market?.quoteAsset || null,
          timeframe: this.options.market?.timeframe || null,
          source: this.options.market?.source || null
        } }
    };

    // Two exposure channels:
    //  exposeData !== false  → full diet (visibleBars, latestBar, pane value
    //    arrays, drawings, overlays)
    //  derived === true | { perBar } → derived scalars block; works standalone
    //    as a SUMMARY snapshot (no bar arrays) when exposeData === false.
    const derivedOn = this.options.context?.derived === true || typeof this.options.context?.derived === 'object';
    const exposeData = this.options.context?.exposeData !== false;

    if (exposeData || derivedOn) {
      // Helper: slice a full-length array to the visible range (full mode only consumers)
      const sliceComponent = (arr: number[]): { values: (number | null)[]; latestValue: number | null } => ({
        values: arr.slice(startIdx, endIdx + 1).map(v => (v != null && !isNaN(v)) ? v : null),
        latestValue: (() => { const lv = arr[arr.length - 1]; return (lv != null && !isNaN(lv)) ? lv : null; })()
      });

      if (exposeData) {
        // Tier 3 per-bar derived fields: when opted in, attach them INLINE on
        // a CLONE of the visible slice (the dataset objects are never mutated).
        const derivedCfg = this.options.context?.derived;
        const perBarFields = (typeof derivedCfg === 'object' && derivedCfg !== null && Array.isArray((derivedCfg as any).perBar))
          ? (derivedCfg as { perBar: string[] }).perBar : [];
        if (perBarFields.includes('returnPct') || perBarFields.includes('bodyRatio') || perBarFields.includes('trueRange')
          || perBarFields.includes('delta') || perBarFields.includes('body')
          || perBarFields.includes('upperWick') || perBarFields.includes('lowerWick')) {
          const prevBar = startIdx > 0 ? data[startIdx - 1] : null;
          result.visibleBars = visibleBars.map((b, i) => {
            const prev = i === 0 ? prevBar : visibleBars[i - 1];
            const clone: Record<string, unknown> = { ...b };
            for (const f of perBarFields) {
              switch (f) {
                case 'returnPct': clone.returnPct = prev ? returnPct(b.close, prev.close) : null; break;
                case 'delta': clone.delta = prev ? b.close - prev.close : null; break;
                case 'body': clone.body = b.close - b.open; break;
                case 'bodyRatio': clone.bodyRatio = bodyRatio(b.open, b.high, b.low, b.close); break;
                case 'trueRange': {
                  if (!prev) { clone.trueRange = b.high - b.low; break; }
                  const tr1 = b.high - b.low, tr2 = Math.abs(b.high - prev.close), tr3 = Math.abs(b.low - prev.close);
                  clone.trueRange = Math.max(tr1, tr2, tr3);
                  break;
                }
                case 'upperWick': case 'lowerWick': {
                  const wk = wicks(b.open, b.high, b.low, b.close);
                  if (f === 'upperWick') clone.upperWick = wk.upperWick; else clone.lowerWick = wk.lowerWick;
                  break;
                }
              }
            }
            return clone as unknown as typeof b;
          });
        } else {
          result.visibleBars = visibleBars;
        }
        result.latestBar = data[data.length - 1];
      }

      // Auto-expose all active sub-panes (with computed values for the visible range)
      const subPanes: Record<string, any> = {};
      // Budget-fitted layout once — effectiveHeightPercent per pane + budget summary.
      // Budget/main-chart percentages are relative to the USABLE height
      // (full height minus reserved top/bottom axis margins).
      const paneStack = getSubPaneStack(this);
      const budgetMax = this.options.subPane?.maxTotalHeightPercent ?? 0.45;
      const usableH = Math.max(1, this.state.h - this.state.topMargin - this.state.bottomMargin);
      const mainChartPercent = (this.state.chartBottom - this.state.topMargin) / usableH;
      for (const layout of paneStack) {
        const pane = layout.pane;
        const ctxData = pane.getContextData();
        // EFFECTIVE height after the sub-pane budget (may be < configured
        // heightPercent when the active stack exceeds the budget)
        if (this.state.h > 0) {
          ctxData.effectiveHeightPercent = layout.height / this.state.h;
        }
        const scalePane = pane as any;
        // Include computed values for the visible range if available
        // (full mode only — summary mode keeps pane metadata + budget only)
        if (exposeData && scalePane.paneState?.computedValues) {
          const values = scalePane.paneState.computedValues as number[];
          ctxData.values = values.slice(startIdx, endIdx + 1).map(v =>
            (v != null && !isNaN(v)) ? v : null
          );
          const latestVal = values[values.length - 1];
          if (latestVal != null && !isNaN(latestVal)) {
            ctxData.latestValue = latestVal;
          }
        }
        // Expose secondary components for multi-component indicators
        // (MACD signal/histogram, Stochastic %D, ADX +DI/-DI) — full mode only
        if (exposeData) {
          const extraComps = scalePane.getSecondaryComponents?.() ?? {};
          for (const [name, arr] of Object.entries(extraComps)) {
            if (Array.isArray(arr) && (arr as number[]).length > 0) {
              ctxData[name] = sliceComponent(arr as number[]);
            }
          }
        }
        subPanes[pane.id] = ctxData;
      }
      if (Object.keys(subPanes).length > 0) {
        result.subPanes = subPanes;
        // Layout budget summary — lets agents SEE the constraint
        result.subPaneBudget = {
          requestedTotal: subPaneStackRequested(this) / usableH,
          maxTotal: budgetMax,
          mainChartPercent
        };
      }

      // Expose drawings (positions, trendlines, boxes, etc.) — full mode only
      if (exposeData && this._drawings.length > 0) {
        result.drawings = this._drawings.map(d => ({
          id: d.id,
          type: d.type,
          color: d.color,
          text: d.text ?? null,
          time: d.time ?? null,
          price: d.price ?? null,
          time2: d.time2 ?? null,
          price2: d.price2 ?? null,
          data: d.data ?? null
        }));
      }

      // Expose overlays (SMA, EMA, Bollinger Bands, etc.) with their computed values — full mode only
      const overlays = this.renderer.getOverlays();
      if (exposeData && overlays.length > 0) {
        const overlayData: Record<string, any> = {};
        for (const overlay of overlays) {
          const opts = overlay.getOptions();
          if (opts?.show === false) continue;
          const values = overlay.compute(this);
          const entry: Record<string, any> = {
            id: overlay.id,
            type: getOverlayTypeName(overlay.constructor) ?? overlay.constructor.name,
            options: { ...opts }
          };
          if (values) {
            entry.values = values.slice(startIdx, endIdx + 1).map(v =>
              (v != null && !isNaN(v)) ? v : null
            );
            const latestVal = values[values.length - 1];
            if (latestVal != null && !isNaN(latestVal)) {
              entry.latestValue = latestVal;
            }
          }
          // Expose secondary components for multi-component overlays
          // (BB upper/lower, Ichimoku kijun/senkouA/senkouB/chikou, SuperTrend/PSAR direction)
          const extraComps = overlay.getComponents?.() ?? {};
          for (const [name, arr] of Object.entries(extraComps)) {
            if (Array.isArray(arr) && (arr as number[]).length > 0) {
              entry[name] = sliceComponent(arr as number[]);
            }
          }
          overlayData[overlay.id] = entry;
        }
        if (Object.keys(overlayData).length > 0) {
          result.overlays = overlayData;
        }
      }

      // === Derived metrics — fires in BOTH modes (full diet and summary) ===
      // Tier 1+2 scalars: normalized ratios for each ACTIVE indicator +
      // visible-window stats. In summary mode (exposeData false) this is
      // the ONLY payload beyond viewport/budget metadata — pure scalars.
      if (derivedOn) {
        // Window self-anchored pivots (no session inference — anchor is the
        // visible window itself: P/R1/R2/S1/S2 from its own extremes).
        const ws = windowStats(visibleBars);
        const derived: Record<string, any> = {
          windowStats: ws
        };
        if (ws.high != null && ws.low != null && visibleBars.length > 0) {
          derived.windowPivots = windowPivots(ws.high, ws.low, visibleBars[0].open);
        }

        const indicators: Record<string, any> = {};
        const lastBar = data[data.length - 1];
        const prevBar = data[data.length - 2];

        // Overlays (Bollinger, MA deviations, VWAP)
        for (const overlay of overlays) {
          const opts = overlay.getOptions();
          if (opts?.show === false) continue;
          const typeName = getOverlayTypeName(overlay.constructor);
          if (typeName === 'bb') {
            const comps = overlay.getComponents?.() ?? {};
            const upper = comps.upper?.[comps.upper.length - 1];
            const lower = comps.lower?.[comps.lower.length - 1];
            const middle = (overlay as any).middle?.[(overlay as any).middle.length - 1];
            if (upper != null && lower != null) {
              indicators.percentB = percentB(lastBar?.close, upper, lower);
              indicators.bandwidth = bandwidth(upper, lower, middle);
            }
          } else if (typeName === 'sma' || typeName === 'ema' || typeName === 'wma') {
            const values = overlay.compute(this);
            const ma = values?.[values.length - 1];
            const maVal = (ma != null && !isNaN(ma)) ? ma : null;
            if (maVal != null) {
              indicators[`priceVs${typeName.toUpperCase()}`] = priceVsMA(lastBar?.close, maVal);
            }
          } else if (typeName === 'vwap') {
            const values = overlay.compute(this);
            const vwap = values?.[values.length - 1];
            const vwapVal = (vwap != null && !isNaN(vwap)) ? vwap : null;
            if (vwapVal != null) {
              indicators.priceVsVWAP = priceVsMA(lastBar?.close, vwapVal);
            }
          } else if (typeName === 'donchian') {
            const comps = overlay.getComponents?.() ?? {};
            const upper = comps.upper?.[comps.upper.length - 1];
            const lower = comps.lower?.[comps.lower.length - 1];
            if (upper != null && lower != null) {
              indicators.donchianPosition = positionInChannel(lastBar?.close, upper, lower);
            }
          } else if (typeName === 'ichimoku') {
            const comps = overlay.getComponents?.() ?? {};
            const a = comps.senkouA?.[comps.senkouA.length - 1];
            const b = comps.senkouB?.[comps.senkouB.length - 1];
            if (a != null && b != null && !isNaN(a) && !isNaN(b)) {
              indicators.cloudPosition = positionInChannel(lastBar?.close, Math.max(a, b), Math.min(a, b));
              indicators.cloudColor = a > b ? 1 : (a < b ? -1 : 0);  // 1 bullish A>B (same basis as TV-style cloud shading)
            }
          } else if (typeName === 'supertrend' || typeName === 'psar') {
            const dir = overlay.getComponents?.()?.direction?.[(overlay.getComponents?.() as any).direction.length - 1];
            if (dir != null && dir !== 0) {
              indicators[typeName === 'psar' ? 'psarTrend' : 'superTrendTrend'] = dir;
            }
          }
        }

        // Sub-panes (RSI, MACD, Stochastic, ATR)
        const subPaneMap: Record<string, any> = {};
        for (const pane of this.getActiveSubPanes()) {
          subPaneMap[(pane as any).id] = pane as any;
        }

        const rsiValues = (subPaneMap['rsi'] as any)?.paneState?.computedValues;
        if (rsiValues) {
          const rsi = rsiValues[rsiValues.length - 1];
          if (rsi != null && !isNaN(rsi)) indicators.rsiDistanceFromMid = rsiDistanceFromMid(rsi);
        }

        const macdPane = subPaneMap['macd'] as any;
        if (macdPane?.macdValues) {
          const hist = macdPane.macdValues.histogram.slice(startIdx, endIdx + 1).map((v: number) => (v != null && !isNaN(v)) ? v : null);
          indicators.macdHistogramTrend = macdHistogramTrend(hist as any);
          // Cross within the last N visible bars
          const macdSlice = macdPane.macdValues.macd.slice(startIdx, endIdx + 1).map((v: number) => (v != null && !isNaN(v)) ? v : null) as any[];
          const signalSlice = macdPane.macdValues.signal.slice(startIdx, endIdx + 1).map((v: number) => (v != null && !isNaN(v)) ? v : null) as any[];
          indicators.macdCrossedSignal = macdCrossedSignal(macdSlice, signalSlice, 5);
        }

        const stochPane = subPaneMap['stochastic'] as any;
        const kValues = stochPane?.paneState?.computedValues;
        const dValues = stochPane?.getSecondaryComponents?.().d;
        if (kValues && dValues) {
          const k = kValues[kValues.length - 1];
          const d = dValues[dValues.length - 1];
          if (k != null && d != null) indicators.stochKMinusD = stochKMinusD(k, d);
        }

        const atrValues = (subPaneMap['atr'] as any)?.paneState?.computedValues;
        if (atrValues && prevBar) {
          const atr = atrValues[atrValues.length - 1];
          if (atr != null && !isNaN(atr)) {
            indicators.closeVsATR = closeVsATR(lastBar?.close, prevBar.close, atr);
          }
        }

        if (Object.keys(indicators).length > 0) {
          derived.indicators = indicators;
        }
        result.derived = derived;
      }
    }

    return result;
  }

  public setOptions(partialOptions: Partial<ChartOptions>): void {
    // Validate options before applying
    validateOptions(partialOptions);

    const normalizedPartial = this.normalizePartialOptions(partialOptions);
    this.options = deepMerge(this.options, normalizedPartial) as Required<ChartOptions>;

    let needsRender = false;
    let needsCrosshairUpdate = false;
    let needsResize = false;

    // === TIME SCALE ===
    if (normalizedPartial.timeScale) {
      if (normalizedPartial.timeScale.barSpacing !== undefined) {
        this.state.barWidth = this.options.timeScale.barSpacing!;
        this.renderer.createBuffer();
        needsRender = true;
      }
      if (normalizedPartial.timeScale.rightOffset !== undefined) {
        this.state.rightGap = this.options.timeScale.rightOffset!;
        needsRender = true;
      }
      if (normalizedPartial.timeScale.visible !== undefined) {
        needsRender = true;
      }
      if (normalizedPartial.timeScale.minBarSpacing !== undefined ||
          normalizedPartial.timeScale.maxBarSpacing !== undefined) {
        // Options updated by deepMerge, enforced in events.ts
        // No immediate render needed unless we want to clamp current barWidth
      }
    }

    // === PRICE SCALE ===
    if (normalizedPartial.priceScale) {
      if (normalizedPartial.priceScale.mode !== undefined) {
        this.state.priceScaleMode = normalizedPartial.priceScale.mode;
        needsRender = true;
      }
      if (normalizedPartial.priceScale.priceFormat !== undefined) {
        this.priceFormatter = new PriceFormatter(this.options.priceScale.priceFormat);
        needsRender = true;
      }
      if (normalizedPartial.priceScale.currentPrice !== undefined) {
        this.restartCountdownTimer();
        needsRender = true;
      }
      if (normalizedPartial.priceScale.reverse !== undefined) {
        this.state.reverse = normalizedPartial.priceScale.reverse;
        needsRender = true;
      }
    }

    // === LAYOUT ===
    if (normalizedPartial.layout) {
      if (normalizedPartial.layout.width !== undefined || normalizedPartial.layout.height !== undefined) {
        needsResize = true;
      }
      // Visual changes that need re-render
      if (normalizedPartial.layout.background !== undefined ||
          normalizedPartial.layout.textColor !== undefined ||
          normalizedPartial.layout.fontSize !== undefined ||
          normalizedPartial.layout.fontFamily !== undefined) {
        this.priceFormatter.resetMeasurement();
        needsRender = true;
      }
      if (normalizedPartial.layout.borderVisible !== undefined) {
        needsRender = true;
      }
      // Padding changes
      if (normalizedPartial.layout.padding) {
        if (normalizedPartial.layout.padding.top !== undefined) {
          this.state.topMargin = normalizedPartial.layout.padding.top;
          needsRender = true;
        }
        if (normalizedPartial.layout.padding.bottom !== undefined) {
          this.state.bottomMargin = normalizedPartial.layout.padding.bottom;
          needsRender = true;
        }
        if (normalizedPartial.layout.padding.right !== undefined) {
          this.state.axisWidth = normalizedPartial.layout.padding.right;
          needsRender = true;
        }
      }
    }

    // === GRID ===
    if (normalizedPartial.grid) {
      // Any grid change requires re-render
      needsRender = true;
    }

    // === CROSSHAIR ===
    if (normalizedPartial.crosshair) {
      needsCrosshairUpdate = true;
    }

    // === BEHAVIOR ===
    // No state updates needed - flags are read directly in events.ts
    // Changes take effect immediately on next event

    // === DATA ===
    if (normalizedPartial.data) {
      if (normalizedPartial.data.maxBars !== undefined) {
        this.dataManager.setMaxBars(normalizedPartial.data.maxBars);
        needsRender = true;
      }
      if (normalizedPartial.data.autoCleanup !== undefined) {
        this.dataManager.setAutoCleanup(normalizedPartial.data.autoCleanup);
      }
    }

    // === MARKET ===
    if (normalizedPartial.market) {
      // Market changes (pair, timeframe, source) need a re-render
      // to update the header label and the watermark pair fallback
      needsRender = true;
    }

    // === SERIES ===
    if (normalizedPartial.series) {
      // Series type change: recreate the series renderer
      if (normalizedPartial.series.type !== undefined) {
        this.renderer.setSeriesType();
      }
      // Visual changes need a full buffer redraw
      needsRender = true;
      this.renderer.createBuffer();
    }

    // === WATERMARK ===
    if (normalizedPartial.watermark) {
      // Watermark visibility, text, color, font size, opacity
      needsRender = true;
    }

    // === VOLUME ===
    if (normalizedPartial.volume) {
      // Volume sub-pane visibility, colors, height
      // Always recreate buffer when show changes (old buffer may be wrong height)
      if (normalizedPartial.volume.show !== undefined || this.options.volume.show) {
        this.renderer.createBuffer();
      }
      needsRender = true;
    }

    // === INDICATOR SUB-PANES ===
    // Any indicator option change (show/hide, color, period, height) requires
    // a re-render. Showing/hiding a sub-pane changes chartBottom, so the candle
    // buffer must be recreated when the pane becomes visible.
    const indicatorKeys = ['rsi', 'macd', 'stochastic', 'williamsR', 'cci', 'mfi', 'atr', 'adx', 'obv', 'roc', 'awesomeOscillator'];
    for (const key of indicatorKeys) {
      const partial = (normalizedPartial as any)[key];
      if (partial) {
        if (partial.show !== undefined || (this.options as any)[key]?.show) {
          this.renderer.createBuffer();
        }
        needsRender = true;
        break;
      }
    }

    // === SUB-PANE LAYOUT BUDGET ===
    if (normalizedPartial.subPane?.maxTotalHeightPercent !== undefined) {
      // Changing the combined ceiling changes effective pane heights and
      // chartBottom; refresh layout and buffers immediately.
      this.renderer.createBuffer();
      needsRender = true;
    }

    // === DRAWING TOOLS (visual options) ===
    // pillAlign changes rendered pill placement — repaint immediately.
    // (drawing.magnet changes future interaction only: no repaint needed.)
    if (normalizedPartial.drawing?.pillAlign !== undefined) {
      needsRender = true;
    }

    // === ATTRIBUTION LOGO ===
    if (normalizedPartial.attribution) {
      this.attribution.update();
    }

    // === APPLY CHANGES ===
    if (needsResize) {
      this.resize();
    } else if (needsRender) {
      this.render();
    }

    if (needsCrosshairUpdate) {
      this.crosshair.draw();
    }
  }

  private normalizePartialOptions(options: Partial<ChartOptions>): Partial<ChartOptions> {
    return options;
  }

  private normalizeOptions(options: ChartOptions): Required<ChartOptions> {
    return deepMerge<ChartOptions>(deepClone(DEFAULT_OPTIONS) as ChartOptions, this.normalizePartialOptions(options)) as Required<ChartOptions>;
  }

  public getOptions(): Readonly<ChartOptions> { return deepClone(this.options); }
  public resetOptions(): void {
    this.options = deepClone(DEFAULT_OPTIONS) as Required<ChartOptions>;
    this.state.reverse = false;
    this.state.priceScale = 1.0;
    this.state.priceOffset = 0;
    this.renderer.setSeriesType();
    this.render();
  }

  /**
   * Start the real-time countdown timer loop
   */
  private startCountdownTimer(): void {
    if (!this.options.priceScale.currentPrice?.showCountdown) return;

    const updateCountdown = () => {
      if (this._destroyed) return;
      const now = Date.now();
      // Throttle to 100ms to save CPU
      if (now - this.lastCountdownUpdate >= 100) {
        this.lastCountdownUpdate = now;
        this.renderer.drawViewport(this.mainCtx); 
      }
      this.countdownRafId = requestAnimationFrame(updateCountdown);
    };

    this.countdownRafId = requestAnimationFrame(updateCountdown);
  }

  /**
   * Stop the countdown timer
   */
  private stopCountdownTimer(): void {
    if (this.countdownRafId !== null) {
      cancelAnimationFrame(this.countdownRafId);
      this.countdownRafId = null;
    }
  }

  private restartCountdownTimer(): void {
    this.stopCountdownTimer();
    this.startCountdownTimer();
  }

  /**
   * Add a sub-pane (indicator, volume, etc.)
   */
  public addSubPane(pane: SubPane): void {
    this.subPanes.set(pane.id, pane);
    this.render();
  }

  /**
   * Remove a sub-pane by id
   */
  public removeSubPane(id: string): void {
    this.subPanes.delete(id);
    this.render();
  }

  /**
   * Get a sub-pane by id
   */
  public getSubPane(id: string): SubPane | undefined {
    return this.subPanes.get(id);
  }

  /**
   * Get all active (visible) sub-panes
   */
  public getActiveSubPanes(): SubPane[] {
    return Array.from(this.subPanes.values()).filter(p => p.getOptions()?.show);
  }

  // ── Drawing API ──────────────────────────────────────────
  addDrawing(drawing: Drawing): void {
    validateDrawing(drawing);
    this._drawings.push(drawing);
    this.render();
  }
  removeDrawing(id: string): void {
    this._drawings = this._drawings.filter(d => d.id !== id);
    this.render();
  }
  clearDrawings(): void {
    this._drawings = [];
    this.render();
  }
  getDrawings(): Drawing[] {
    return this._drawings;
  }
  /**
   * Update an existing drawing in place by id. Used by the drag
   * interaction layer to move/resize drawings without removing and
   * re-adding them. Triggers a render so the new position is visible.
   */
  updateDrawing(id: string, updates: Partial<Drawing>): void {
    const idx = this._drawings.findIndex(d => d.id === id);
    if (idx < 0) return;
    this._drawings[idx] = { ...this._drawings[idx], ...updates };
    this.render();
  }
  /**
   * Replace a drawing wholesale (no field merge) at the same position in
   * the drawing order. This is the revert/cancel primitive for interactive
   * drags (a merge cannot remove keys a drag invented); hosts can also use
   * it to restore saved snapshots verbatim. Silent — never emits
   * onDrawingChange (that contract belongs to the interaction layer).
   */
  replaceDrawing(id: string, drawing: Drawing): void {
    const idx = this._drawings.findIndex(d => d.id === id);
    if (idx < 0) return;
    this._drawings[idx] = drawing;
    this.render();
  }
  getSelectedDrawingId(): string | null {
    return this._selectedDrawingId;
  }
  selectDrawing(id: string | null): void {
    this._selectedDrawingId = id;
    this.render();
  }
  getHoveredHandle(): { drawingId: string; handleId: string } | null {
    return this.eventManager.getDrawingInteraction().getHoveredHandle();
  }
  /** Enter drawing-creation mode for the given type. */
  beginDrawing(type: string): void {
    this.drawingController.begin(type);
  }
  /** Cancel drawing-creation mode. */
  cancelDrawing(): void {
    this.drawingController.cancel();
  }
  /** True when drawing-creation mode is active. */
  isDrawing(): boolean {
    return this.drawingController.isDrawing();
  }
  /** Get the in-progress drawing's preview anchor(s), or null. */
  getDrawingPreview(): { time: number; price: number; time2?: number; price2?: number } | null {
    return this.drawingController.getPreview();
  }
  getDrawingPreviewShape(): 'line' | 'rect' | 'hline' | 'vline' | 'point' | null {
    return this.drawingController.getPreviewShape();
  }
  /**
   * Register a custom drawing type. After registration, drawings with
   * this `type` value passed to addDrawing() will be rendered by the
   * provided renderer. Overwriting a built-in type is allowed.
   */
  registerDrawingType(type: string, renderer: DrawingRenderer): void {
    registerDrawingTypeImpl(type, renderer);
  }

  /** Add an overlay indicator (drawn on top of candles on the main chart). */
  addOverlay(overlay: Overlay): void {
    this.renderer.addOverlay(overlay);
    this.render();
  }

  /** Remove an overlay by id. */
  removeOverlay(id: string): void {
    this.renderer.removeOverlay(id);
    this.render();
  }

  /** Get all registered overlays. */
  getOverlays(): Overlay[] {
    return this.renderer.getOverlays();
  }

  /**
   * Update a sub-pane indicator's options at runtime.
   * For sub-panes: merges into chart.options[id] (e.g. 'rsi', 'macd').
   * For overlays: finds the overlay by id and replaces its options object.
   * Triggers a render so the new settings are immediately visible.
   *
   * Usage:
   *   chart.setIndicatorOptions('rsi', { period: 21, overbought: 80 });
   *   chart.setIndicatorOptions('sma-20', { color: '#ff0000' });
   */
  setIndicatorOptions(id: string, options: Record<string, any>): void {
    // Check sub-panes first
    const pane = this.getSubPane(id);
    if (pane) {
      const current = (this.options as any)[id] || {};
      (this.options as any)[id] = { ...current, ...options };
      this.render();
      return;
    }
    // Check overlays
    const overlay = this.renderer.getOverlays().find(o => o.id === id);
    if (overlay) {
      // Overlays store their options internally — we can't mutate them
      // directly (they're passed by the caller), but we can replace the
      // overlay with one that has the merged options. Since we don't
      // know the constructor, we mutate the options object in place
      // if it's an object, or fall back to setOptions for sub-panes.
      // The common pattern: the caller passes a mutable options object,
      // so we merge into it:
      const opts = overlay.getOptions() as any;
      Object.assign(opts, options);
      this.render();
      return;
    }
    // Not found — silently no-op (or could throw, but lenient is better
    // for dynamic UIs that might call this before the indicator is added)
  }

  /**
   * Toggle drawing magnet mode at runtime. When on, drawing anchors
   * snap to the nearest OHLC of the bar under the cursor during both
   * create mode and drag.
   */
  setDrawingMagnet(enabled: boolean): void {
    this.options.drawing.magnet = enabled;
  }

  /** Route a mousedown to the drawing controller (create mode). */
  routeDrawingMouseDown(x: number, y: number): boolean {
    return this.drawingController.onMouseDown(x, y);
  }

  /** Route a mousemove to the drawing controller (create mode preview). */
  routeDrawingMouseMove(x: number, y: number): void {
    this.drawingController.onMouseMove(x, y);
  }

  public destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    this.stopCountdownTimer();

    // Unregister from AI agent registry
    if (typeof window !== 'undefined') {
      const registry = (window as any).__AXON_CHARTS__;
      if (registry) {
        delete registry.charts[this.axonId];
      }
    }

    window.removeEventListener('resize', this.handleResizeBound);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.eventManager.destroy();
    this.attribution.removeElement();
    this.bgCanvas.remove();
    this.mainCanvas.remove();
    this.crosshair.destroy();
    this.renderer.destroy();
    // Nullify references to prevent use-after-destroy
    this.dataManager = null!;
    this.renderer = null!;
    this.crosshair = null!;
    this.eventManager = null!;
    this.priceScaleAPI = null!;
    this.timeScaleAPI = null!;
    this._crosshairAPI = null!;
    this.priceFormatter = null!;
    this.bgCtx = null!;
    this.mainCtx = null!;
    this.bgCanvas = null!;
    this.mainCanvas = null!;
  }

  public isAutoScrolling(): boolean { return this.eventManager.isAutoScrolling(); }

  /**
   * Re-evaluate the auto-scroll follow flag against current geometry.
   *
   * @param noDemote — resize path passes true so a resize alone can
   * never demote a following chart to pinned. Programmatic viewport
   * APIs pass false: the flag should reflect the newly-anchored view
   * (a pinned remote window reads pinned, the live edge reads following).
   */
  public refreshAutoScrollState(noDemote: boolean = false): void {
    this.eventManager.checkAutoScrollState(noDemote);
  }
  public scrollToLatest(): void { this.eventManager.scrollToLatest(); }

  /**
   * View the latest bar WITHOUT changing any state (pure positioning).
   *
   * Same placement as scrollToLatest() (last bar at the live edge with the
   * configured rightOffset gap, current zoom preserved) but the live-follow
   * state is NOT modified. See docs/API.md for the full trio:
   * viewLatest (view only) / scrollToLatest (view + re-enables follow) /
   * timeScale().scrollToTime (geometric, no gap).
   */
  public viewLatest(): void { this.eventManager.viewLatest(); }

  /**
   * Get all chart data (returns a copy)
   */
  public getData(): Bar[] {
    return [...this.dataManager.data];
  }

  /**
   * Get bar by index
   */
  public getBar(index: number): Bar | undefined {
    return this.dataManager.data[index];
  }

  /**
   * Get bar at specific timestamp
   */
  public getBarAtTime(time: number): Bar | undefined {
    return this.dataManager.getBarAtTime(time);
  }

  /**
   * Get range of bars
   */
  public getBars(startIndex: number, count: number): Bar[] {
    return this.dataManager.data.slice(startIndex, startIndex + count);
  }

  /**
   * Get bars in time range
   */
  public getBarsInRange(startTime: number, endTime: number): Bar[] {
    return this.dataManager.data.filter(bar => bar.time >= startTime && bar.time <= endTime);
  }

  /**
   * Execute a command for LLM-driven chart control
   */
  public execute(command: ChartCommand): void {
    switch (command.type) {
      case 'setVisibleRange':
        this.timeScale().setVisibleRange(command.from, command.to);
        break;
      case 'scrollToTime':
        this.timeScale().scrollToTime(command.time);
        break;
      case 'zoomIn':
        this.timeScale().zoomIn(command.factor || 1.5);
        break;
      case 'zoomOut':
        this.timeScale().zoomOut(command.factor || 1.5);
        break;
      case 'fitContent':
        this.timeScale().fitContent();
        break;
      case 'viewLatest':
        this.viewLatest();
        break;
      case 'setPriceScale':
        this.priceScale().setMode(command.mode);
        break;
      case 'setCrosshair':
        this.crosshairAPI().setMode(command.mode);
        break;
      case 'setSubPane':
        const pane = this.getSubPane(command.id);
        if (pane) {
          // Try options schema key first (volume uses this.options.volume.show)
          const currentOpts = this.options[command.id as keyof ChartOptions] as any;
          if (currentOpts) {
            currentOpts.show = command.show;
          } else {
            // Custom sub-pane without top-level options key: store in a visibility map
            this._subPaneShow.set(command.id, command.show);
          }
          this.render();
        }
        break;
      case 'setReverse':
        this.state.reverse = command.reverse;
        this.options.priceScale.reverse = command.reverse;
        this.render();
        break;
      default:
        const _exhaustive: never = command;
        throw new Error(`Unknown command type: ${(command as any).type}`);
    }
  }

  /**
   * Export chart as PNG data URL
   */
  public toDataURL(): string {
    const exportCanvas = this.createExportCanvas();
    return exportCanvas.toDataURL('image/png');
  }

  /**
   * Export chart as Blob
   */
  public async toBlob(): Promise<Blob> {
    return new Promise((resolve) => {
      const exportCanvas = this.createExportCanvas();
      exportCanvas.toBlob((blob) => {
        resolve(blob!);
      }, 'image/png');
    });
  }

  /**
   * Create export canvas with all chart layers merged
   */
  private createExportCanvas(): HTMLCanvasElement {
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = this.state.w * this.state.devicePixelRatio;
    exportCanvas.height = this.state.h * this.state.devicePixelRatio;
    const ctx = exportCanvas.getContext('2d')!;

    // Draw background layer
    ctx.drawImage(this.bgCanvas, 0, 0);
    // Draw main chart layer
    ctx.drawImage(this.mainCanvas, 0, 0);
    // Draw crosshair overlay (if visible)
    const overlayCanvas = this.crosshair.getOverlayCanvas();
    if (overlayCanvas) {
      ctx.drawImage(overlayCanvas, 0, 0);
    }

    return exportCanvas;
  }

  /**
   * Save complete chart state (options, data, viewport, drawings, overlays).
   *
   * The returned object is JSON-serializable. Pass it to loadState() to
   * restore the chart, or to JSON.stringify() for persistence in
   * localStorage / IndexedDB / backend storage.
   *
   * Schema version: 1.1.0 (adds drawings + overlays).
   * Older 1.0.0 snapshots load fine — new fields default to empty arrays.
   * See migrateSnapshot() for upgrading old snapshots.
   */
  public saveState(): ChartState {
    // Serialize overlays: walk the overlay stack, look up each
    // overlay's registered type string, and capture { id, type, options }.
    const overlaySnapshots: OverlaySnapshot[] = [];
    for (const overlay of this.renderer.getOverlays()) {
      const typeName = getOverlayTypeName(overlay.constructor);
      if (typeName) {
        overlaySnapshots.push({
          id: overlay.id,
          type: typeName,
          options: deepClone(overlay.getOptions()) as Record<string, unknown>
        });
      }
      // If the overlay's constructor isn't registered (e.g. a custom
      // overlay the consumer didn't register), it's silently skipped —
      // can't reconstruct without the constructor.
    }

    return {
      version: '1.1.0',
      options: deepClone(this.options),
      data: deepClone(this.dataManager.data),
      referencePrice: this.state.referencePrice,
      priceScaleMode: this.state.priceScaleMode,
      reverse: this.state.reverse,
      viewport: {
        offsetX: this.state.offsetX,
        barWidth: this.state.barWidth,
        priceScale: this.state.priceScale,
        priceOffset: this.state.priceOffset
      },
      drawings: deepClone(this._drawings),
      overlays: overlaySnapshots
    };
  }

  /**
   * Load chart state (options, data, viewport, drawings, overlays).
   *
   * Accepts snapshots from any schema version 1.x. Older snapshots
   * (version 1.0.0, without drawings/overlays) load fine — new fields
   * default to empty arrays.
   *
   * Call migrateSnapshot() first if you want to upgrade a stored
   * snapshot to the current schema before loading.
   */
  public loadState(state: ChartState): void {
    // Migrate old snapshots to current schema
    const snap = migrateSnapshot(state);

    // Restore options
    this.setOptions(snap.options);

    // Restore data
    this.setData(snap.data);

    // Restore drawings (direct assignment, bypass addDrawing to avoid
    // per-drawing validation + render — one render at the end)
    this._drawings = snap.drawings ?? [];

    // Restore overlays (clear existing, reconstruct from snapshots)
    this.renderer.clearOverlays();
    if (snap.overlays) {
      for (const oSnap of snap.overlays) {
        const ctor = getOverlayTypeImpl(oSnap.type);
        if (ctor) {
          this.renderer.addOverlay(new ctor(oSnap.options as any));
        }
        // Unknown overlay types are silently skipped — can't reconstruct
        // without the constructor. The consumer should register custom
        // overlay types before calling loadState().
      }
    }

    // Restore viewport
    this.state.offsetX = snap.viewport.offsetX;
    this.state.barWidth = snap.viewport.barWidth;
    this.state.priceScale = snap.viewport.priceScale;
    this.state.priceOffset = snap.viewport.priceOffset;

    // Re-render with restored state
    this.render();
  }

  /**
   * Reset user-added state (drawings + overlays) in a single render call.
   * Preserves options, data, and viewport.
   *
   * @param opts  { drawings?: boolean; overlays?: boolean }
   *              Both default to true. Set one to false to skip it.
   *
   * Usage:
   *   chart.resetState();                         // clears both
   *   chart.resetState({ overlays: false });      // clears drawings only
   *   chart.resetState({ drawings: false });      // clears overlays only
   */
  public resetState(opts?: { drawings?: boolean; overlays?: boolean }): void {
    const clearDrawings = opts?.drawings !== false;
    const clearOverlays = opts?.overlays !== false;

    if (clearDrawings) this._drawings = [];
    if (clearOverlays) this.renderer.clearOverlays();
    if (clearDrawings || clearOverlays) this.render();
  }

  /**
   * Register a custom overlay type. After registration, saveState()
   * can serialize instances of this overlay type, and loadState() can
   * reconstruct them from { type, options } snapshots.
   *
   * Custom overlays must be registered before loadState() is called
   * with a snapshot that contains them.
   */
  public registerOverlayType(type: string, ctor: new (opts?: any) => Overlay): void {
    registerOverlayTypeImpl(type, ctor);
  }

  /**
   * Get the Price Scale API
   * Provides methods to control the Y-axis (price scale) behavior
   */
  public priceScale(): PriceScaleAPI {
    return this.priceScaleAPI;
  }

  /**
   * Get the Time Scale API
   * Provides methods to control the X-axis (time scale) behavior
   */
  public timeScale(): TimeScaleAPI {
    return this.timeScaleAPI;
  }

  /**
   * Get the Crosshair API
   * Provides methods to control the crosshair overlay behavior and appearance
   */
  public crosshairAPI(): CrosshairAPI {
    return this._crosshairAPI;
  }
}