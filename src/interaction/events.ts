import { LAYOUT } from '../core/layout.js';
import { deriveVisibleStartIdx, clampOffsetX, xToIndex, indexToX, calculateRightEdgeOffset } from '../utils/projection.js';
import { getSubPaneStack } from '../utils/subPaneLayout.js';
import { IChart } from '../types/index.js';
import { DrawingInteraction } from './drawings.js';

/**
 * Handles mouse and touch interactions for the chart
 */
export class EventManager {
  private chart: IChart;
  private isDragging: boolean = false;
  /** True while a single-finger touch drags a drawing (not the chart). */
  private touchDraggingDrawing: boolean = false;
  private lastMouseX: number = 0;
  private lastMouseY: number = 0;
  private lastTouchDistance: number = 0;
  private autoScrollEnabled: boolean = true;
  private _separatorWasHovered: boolean = false;
  private _savedBodyCursor: string | null = null;
  private contextMenuActive: boolean = false;
  private _contextMenu: HTMLDivElement | undefined;
  private _contextMenuDismiss: ((e: MouseEvent) => void) | undefined;
  private dragMode: 'chart' | 'price' | 'time' | 'subPane' | 'separator' = 'chart';
  private activePane?: import('../subpanes/SubPane.js').SubPane;
  private rafId: number | null = null;
  /** Drawing interaction dispatcher (hit-testing + drag routing). */
  private drawingInteraction: DrawingInteraction;

  constructor(chart: IChart) {
    this.chart = chart;
    this.drawingInteraction = new DrawingInteraction(chart);
    this.setupEventListeners();
  }

  /**
   * Request a throttled render using RAF
   */
  private requestRender(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.chart.render();
      this.rafId = null;
    });
  }

  /** True while a separator drag owns the pointer gesture. */
  private isSeparatorDragActive(): boolean {
    return this.isDragging
      && this.dragMode === 'separator'
      && this.activePane != null
      && this.chart.getActiveSubPanes().includes(this.activePane);
  }

  /** Keep the resize cursor while a separator drag may leave the canvas. */
  private lockBodyCursor(cursor: string): void {
    if (typeof document === 'undefined') return;
    const style = document.body?.style;
    if (!style) return;
    if (this._savedBodyCursor === null) this._savedBodyCursor = style.cursor || '';
    style.cursor = cursor;
  }

  private restoreBodyCursor(): void {
    if (this._savedBodyCursor === null) return;
    if (typeof document !== 'undefined') {
      const style = document.body?.style;
      if (style) style.cursor = this._savedBodyCursor;
    }
    this._savedBodyCursor = null;
  }

  /** Clear every pane's separator hover flag. */
  private clearSeparatorHover(): void {
    this._separatorWasHovered = false;
    for (const pane of this.chart.getActiveSubPanes()) {
      pane.separatorHovered = false;
    }
  }

  /**
   * Update separator hover highlights and the canvas cursor for a pointer
   * position. While a separator drag is active the grabbed pane stays
   * highlighted with the resize cursor regardless of where the pointer moves
   * (rapid drags into the chart area, axes, or outside the canvas).
   */
  private updateHoverAndCursor(mouseX: number, mouseY: number, separatorDrag: boolean = false): void {
    const { w, h, axisWidth, bottomMargin, chartBottom } = this.chart.state;
    const chartAreaWidth = w - axisWidth;
    const chartBottomEdge = chartBottom || (h - bottomMargin);
    const isOverPrice = mouseX > chartAreaWidth && mouseY <= chartBottomEdge;
    const isOverTime = mouseY > h - bottomMargin;

    let isOverSubPaneAxis = false;
    let separatorHovered = false;
    for (const pane of this.chart.getActiveSubPanes()) {
      pane.separatorHovered = false;
    }

    if (separatorDrag && this.activePane) {
      this.activePane.separatorHovered = true;
      separatorHovered = true;
    } else {
      for (const layout of getSubPaneStack(this.chart)) {
        const currentTop = chartBottomEdge + layout.top;
        const pane = layout.pane;
        const isOverThisPane = mouseY > currentTop && mouseY <= currentTop + layout.height;
        const isOverAxis = mouseX > chartAreaWidth;

        if (isOverThisPane && isOverAxis) {
          isOverSubPaneAxis = true;
        }

        // 6px hit zone above the pane; only when horizontally over the canvas
        const SEP_HIT = 6;
        if (Math.abs(mouseY - currentTop) < SEP_HIT && mouseX >= 0 && mouseX <= this.chart.state.w && mouseY >= 0) {
          pane.separatorHovered = true;
          separatorHovered = true;
        }

        if (isOverThisPane && isOverAxis) break;
      }
    }

    // Trigger render when separator hover state changes (highlight on/off)
    if (separatorHovered !== this._separatorWasHovered) {
      this._separatorWasHovered = separatorHovered;
      this.requestRender();
    }

    // Update cursor; active separator drag has top priority and keeps the
    // resize cursor until release even if the pointer moves off the line.
    if (separatorDrag) {
      this.chart.mainCanvas.style.cursor = 'ns-resize';
      this.lockBodyCursor('ns-resize');
      return;
    }
    if (isOverPrice) {
      // Only show resize cursor if dragPriceScale is enabled
      this.chart.mainCanvas.style.cursor = this.chart.options.behavior.dragPriceScale ? 'ns-resize' : 'default';
    } else if (isOverSubPaneAxis) {
      this.chart.mainCanvas.style.cursor = 'ns-resize';
    } else if (separatorHovered) {
      this.chart.mainCanvas.style.cursor = 'ns-resize';
    } else if (isOverTime) {
      // Only show resize cursor if dragToZoom is enabled
      this.chart.mainCanvas.style.cursor = this.chart.options.behavior.dragToZoom ? 'ew-resize' : 'default';
    } else if (this.chart.options.crosshair.mode === 'none') {
      // Crosshair disabled → regular cursor
      this.chart.mainCanvas.style.cursor = 'default';
    } else {
      this.chart.mainCanvas.style.cursor = 'crosshair';
    }
  }

  /**
   * Set up all event listeners
   */
  private setupEventListeners(): void {
    const mainCanvas = this.chart.mainCanvas;

    // Mouse events
    mainCanvas.addEventListener('wheel', this.handleWheel);
    mainCanvas.addEventListener('mousedown', this.handleMouseDown);
    mainCanvas.addEventListener('dblclick', this.handleDblClick);
    mainCanvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('mousemove', this.handleMouseMove);

    // Touch events
    mainCanvas.addEventListener('touchstart', this.handleTouchStart, { passive: false });
    mainCanvas.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    mainCanvas.addEventListener('touchend', this.handleTouchEnd, { passive: false });
    mainCanvas.addEventListener('touchcancel', this.handleTouchCancel, { passive: false });
    window.addEventListener('blur', this.handleWindowBlur);
    mainCanvas.addEventListener('mouseleave', this.handleMouseLeave);
    document.addEventListener('fullscreenchange', this.handleFullscreenChange);
    // Keyboard events (for drawing delete + escape)
    window.addEventListener('keydown', this.handleKeyDown);
  }

  /**
   * Handle keyboard events for drawing interaction:
   *   Delete / Backspace — remove the selected drawing
   *   Escape — cancel drag, deselect, or exit drawing mode (future)
   */
  private handleKeyDown = (e: KeyboardEvent): void => {
    // Don't interfere with text inputs
    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      // Delete during an active drag counts as a cancel: the gesture wins
      // over the destructive key, so the lifecycle closes with exactly one
      // terminal phase and nothing is removed. A second press deletes.
      if (this.drawingInteraction.isDragging()) {
        e.preventDefault();
        this.drawingInteraction.cancel();
        this.chart.render();
        return;
      }
      const selectedId = this.chart.getSelectedDrawingId();
      if (selectedId != null) {
        const drawing = this.chart.getDrawings().find(d => d.id === selectedId);
        // Interactive delete is vetoable: a host-managed drawing (e.g. a
        // live order line) can refuse removal. Programmatic removeDrawing
        // never emits — this is the only interactive delete site.
        if (drawing && this.chart.onDrawingChange) {
          const allowed = this.chart.onDrawingChange({
            phase: 'delete',
            drawing: { ...drawing, data: drawing.data ? { ...drawing.data } : undefined },
            before: { ...drawing, data: drawing.data ? { ...drawing.data } : undefined },
            after: null,
            handle: null,
            source: 'user'
          }) !== false;
          e.preventDefault();
          if (!allowed) return; // vetoed: drawing + selection stay, nothing further fires
        } else {
          e.preventDefault();
        }
        this.chart.removeDrawing(selectedId);
        this.chart.selectDrawing(null);
      }
    } else if (e.key === 'Escape') {
      // Cancel drawing-creation mode first (if active)
      if (this.chart.isDrawing()) {
        this.chart.cancelDrawing();
      }
      // Cancel any in-progress drag
      if (this.drawingInteraction.isDragging()) {
        this.drawingInteraction.cancel();
        this.chart.render();
      }
      // Then clear selection
      if (this.chart.getSelectedDrawingId() != null) {
        this.chart.selectDrawing(null);
      }
    }
  }

  /**
   * Handle double click
   */
  private handleDblClick = (e: MouseEvent): void => {
    const { w, h, axisWidth, bottomMargin, chartBottom } = this.chart.state;
    const chartAreaWidth = w - axisWidth;

    // Use client coordinates for consistency
    const rect = this.chart.mainCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // If double-clicked on Price Axis (main chart area only, not sub-pane axis), reset vertical zoom AND offset
    if (mouseX > chartAreaWidth && mouseY <= chartBottom) {
      this.chart.state.priceScale = 1.0;
      this.chart.state.priceOffset = 0;
      this.chart.render();
    }

    // If double-clicked on separator line, reset sub-pane height to default (20%)
    for (const layout of getSubPaneStack(this.chart)) {
      const currentTop = chartBottom + layout.top;
      const SEPARATOR_HIT = 6;
      const isOverSeparator = mouseY > currentTop - SEPARATOR_HIT && mouseY < currentTop + SEPARATOR_HIT;
      if (isOverSeparator) {
        const opts = layout.pane.getOptions();
        if (opts) opts.heightPercent = 0.2;
        this.chart.render();
        return;
      }

      // If double-clicked on sub-pane axis area, reset zoom/scale
      const isOverThisPane = mouseY > currentTop && mouseY <= currentTop + layout.height;
      const isOverAxis = mouseX > chartAreaWidth;

      if (isOverThisPane && isOverAxis) {
        layout.pane.handleDblClick(this.chart);
        this.chart.render();
        return;
      }
    }

    // If double-clicked on Time Axis, reset horizontal zoom to default
    if (mouseY > h - bottomMargin) {
      this.chart.state.barWidth = this.chart.state.baseBarWidth;
      this.chart.renderer.createBuffer();
      this.scrollToLatest();
    }
  }



  /**
   * Handle right-click: show custom context menu with chart export options
   */
  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();

    // Check if right-click menu is disabled
    if (!this.chart.options.menu.enabled) {
      return;
    }

    // Remove any existing context menu first
    this.removeContextMenu();

    const menu = document.createElement('div');
    menu.id = 'axon-context-menu';

    const opts = this.chart.options;

    // Smart positioning: stay within viewport bounds
    const menuWidth = 200;
    const approxMenuHeight = Math.max(210, (opts.menu.items?.length || 14) * 30 + 40);
    let leftPos = e.clientX;
    let topPos = e.clientY;
    const winW = window.innerWidth;
    const winH = window.innerHeight;
    if (leftPos + menuWidth > winW) leftPos = winW - menuWidth - 10;
    if (topPos + approxMenuHeight > winH) topPos = winH - approxMenuHeight - 10;
    if (leftPos < 10) leftPos = 10;
    if (topPos < 10) topPos = 10;

    menu.style.cssText = [
      'position: fixed',
      'z-index: 99999',
      'background: #1e1e1e',
      'border: 1px solid #444',
      'border-radius: 6px',
      'padding: 4px 0',
      'min-width: ' + menuWidth + 'px',
      'max-height: ' + Math.min(approxMenuHeight, winH - 40) + 'px',
      'overflow-y: auto',
      'box-shadow: 0 4px 16px rgba(0,0,0,0.4)',
      'font-family: system-ui, sans-serif',
      'font-size: 13px',
      'left: ' + leftPos + 'px',
      'top: ' + topPos + 'px'
    ].join(';');


    // Build menu from items list if provided, otherwise use defaults
    const items = opts.menu.items;

    // Item definitions: [id, type, label, action]
    type MenuDef = ['item', string, () => void] | ['toggle', string, boolean, Partial<import('../types/index.js').ChartOptions>];
    const itemDefs: Record<string, MenuDef> = {
      copy: ['item', 'Copy Chart Image', () => this.copyChartToClipboard()],
      save: ['item', 'Save Chart Image As...', () => this.saveChartImage()],
      grid: ['toggle', 'Grid', opts.grid.show ?? true, { grid: { show: !(opts.grid.show ?? true) } }],
      volume: ['toggle', 'Volume', opts.volume.show ?? false, { volume: { show: !(opts.volume.show ?? false) } }],
      rsi: ['toggle', 'RSI', opts.rsi?.show ?? false, { rsi: { show: !(opts.rsi?.show ?? false) } as any }],
      macd: ['toggle', 'MACD', opts.macd?.show ?? false, { macd: { show: !(opts.macd?.show ?? false) } as any }],
      stochastic: ['toggle', 'Stochastic', opts.stochastic?.show ?? false, { stochastic: { show: !(opts.stochastic?.show ?? false) } as any }],
      williamsR: ['toggle', 'Williams %R', opts.williamsR?.show ?? false, { williamsR: { show: !(opts.williamsR?.show ?? false) } as any }],
      cci: ['toggle', 'CCI', opts.cci?.show ?? false, { cci: { show: !(opts.cci?.show ?? false) } as any }],
      mfi: ['toggle', 'MFI', opts.mfi?.show ?? false, { mfi: { show: !(opts.mfi?.show ?? false) } as any }],
      atr: ['toggle', 'ATR', opts.atr?.show ?? false, { atr: { show: !(opts.atr?.show ?? false) } as any }],
      adx: ['toggle', 'ADX', opts.adx?.show ?? false, { adx: { show: !(opts.adx?.show ?? false) } as any }],
      obv: ['toggle', 'OBV', opts.obv?.show ?? false, { obv: { show: !(opts.obv?.show ?? false) } as any }],
      roc: ['toggle', 'ROC', opts.roc?.show ?? false, { roc: { show: !(opts.roc?.show ?? false) } as any }],
      awesomeOscillator: ['toggle', 'Awesome Osc', opts.awesomeOscillator?.show ?? false, { awesomeOscillator: { show: !(opts.awesomeOscillator?.show ?? false) } as any }],
      crosshair: ['toggle', 'Crosshair', (opts.crosshair.mode ?? 'magnet') !== 'none', { crosshair: { mode: (opts.crosshair.mode ?? 'magnet') !== 'none' ? 'none' : 'magnet' } }],
      market: ['toggle', 'Market Header', opts.market.show ?? false, { market: { show: !(opts.market.show ?? false) } }],
      watermark: ['toggle', 'Watermark', opts.watermark.show ?? false, { watermark: { show: !(opts.watermark.show ?? false) } }],
      'fit-content': ['item', 'Fit Content', () => this.chart.timeScale().fitContent()],
      'reset-price': ['item', 'Reset Price Scale', () => { this.chart.state.priceScale = 1.0; this.chart.state.priceOffset = 0; this.chart.render(); }],
      reverse: ['toggle', 'Reverse Price Scale', opts.priceScale.reverse ?? false, { priceScale: { reverse: !(opts.priceScale.reverse ?? false) } }],
      fullscreen: ['item', document.fullscreenElement ? 'Exit Fullscreen' : 'Fullscreen', () => {
        this.removeContextMenu();
        this.toggleFullscreen();
      }],
    };

    // Determine order: use items list if set, otherwise default order
    const orderedIds = Array.isArray(items) && items.length > 0
      ? items
      : ['copy', 'save', 'divider1', 'grid', 'volume', 'rsi', 'macd', 'stochastic', 'williamsR', 'cci', 'mfi', 'atr', 'adx', 'obv', 'roc', 'awesomeOscillator', 'divider2', 'crosshair', 'market', 'watermark', 'divider3', 'fit-content', 'reset-price', 'reverse', 'divider4', 'fullscreen'];

    const makeToggle = (text: string, checked: boolean, partial: Partial<import('../types/index.js').ChartOptions>) => {
      const el = document.createElement('div');
      el.textContent = text;
      el.style.cssText = [
        'padding: 8px 16px',
        'cursor: pointer',
        'color: #ccc',
        'display: flex',
        'align-items: center',
        'gap: 8px',
        'white-space: nowrap',
        'font-weight: ' + (checked ? '700' : '400')
      ].join(';');
      el.addEventListener('mouseenter', () => { el.style.background = '#333'; });
      el.addEventListener('mouseleave', () => { el.style.background = 'transparent'; });
      el.addEventListener('click', (ev2) => {
        ev2.stopPropagation();
        this.removeContextMenu();
        this.chart.setOptions(partial);
      });
      return el;
    };
    const makeItem = (text: string, fn: () => void) => {
      const el = document.createElement('div');
      el.textContent = text;
      el.style.cssText = [
        'padding: 8px 16px',
        'cursor: pointer',
        'color: #ccc',
        'display: flex',
        'align-items: center',
        'gap: 8px',
        'white-space: nowrap'
      ].join(';');
      el.addEventListener('mouseenter', () => { el.style.background = '#333'; });
      el.addEventListener('mouseleave', () => { el.style.background = 'transparent'; });
      el.addEventListener('click', (ev2) => {
        ev2.stopPropagation();
        fn();
        this.removeContextMenu();
      });
      return el;
    };
    const makeDivider = () => {
      const d = document.createElement('div');
      d.style.cssText = 'height: 1px; background: #333; margin: 4px 0;';
      return d;
    };

    // Build the menu from ordered IDs
    for (const id of orderedIds) {
      if (id.startsWith('divider')) {
        menu.appendChild(makeDivider());
        continue;
      }
      const def = itemDefs[id];
      if (!def) continue;
      if (def[0] === 'item') {
        menu.appendChild(makeItem(def[1], def[2]));
      } else if (def[0] === 'toggle') {
        menu.appendChild(makeToggle(def[1], def[2], def[3]));
      }
    }

    // Append to container (not document.body) so menu is visible in fullscreen mode
    this.chart.container.appendChild(menu);

    // Track for cleanup
    this._contextMenu = menu;

    // Close on any click outside
    this._contextMenuDismiss = (ev2: MouseEvent) => {
      if (menu && !menu.contains(ev2.target as Node)) {
        this.removeContextMenu();
      }
    };
    // Use setTimeout to avoid the current mousedown closing it immediately
    setTimeout(() => {
      if (this._contextMenuDismiss) document.addEventListener('mousedown', this._contextMenuDismiss);
    }, 0);
  }

  /**
   * Remove the custom context menu from the DOM
   */
  private removeContextMenu(): void {
    if (this._contextMenuDismiss) {
      document.removeEventListener('mousedown', this._contextMenuDismiss);
      this._contextMenuDismiss = undefined;
    }
    if (this._contextMenu) {
      this._contextMenu.remove();
      this._contextMenu = undefined;
    }
  }

  /**
   * Copy chart image to clipboard
   */
  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      const el = this.chart.container;
      if (el.requestFullscreen) {
        el.requestFullscreen().catch(() => {});
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }

  private copyChartToClipboard(): void {
    try {
      const chart = (this.chart as any);
      if (typeof chart.toDataURL === 'function') {
        const dataUrl = chart.toDataURL();
        // Use chart.toBlob() for clipboard (avoids Image() load latency)
        chart.toBlob().then(function(blob: Blob | null) {
          if (blob) {
            navigator.clipboard.write([
              new ClipboardItem({ 'image/png': blob })
            ]).catch(function() {});
          }
        }).catch(function() {});
      }
    } catch (err) {
      // Clipboard may not be available
    }
  }

  /**
   * Save chart image as PNG file
   */
  private saveChartImage(): void {
    try {
      const chart = (this.chart as any);
      if (typeof chart.toDataURL === 'function') {
        const dataUrl = chart.toDataURL();
        const link = document.createElement('a');
        link.download = 'chart-' + Date.now() + '.png';
        link.href = dataUrl;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    } catch (err) {
      // Download may fail in some contexts
    }
  }
  /**
   * Handle wheel zoom
   */
  private handleWheel = (e: WheelEvent): void => {
    // Guard: Check if scroll-to-zoom is disabled
    if (!this.chart.options.behavior.scrollToZoom) return;

    e.preventDefault();
    const factor = e.deltaY > 0 ? LAYOUT.ZOOM_FACTOR_OUT : LAYOUT.ZOOM_FACTOR_IN;
    const { w, h, rightGap, axisWidth, bottomMargin, chartBottom } = this.chart.state;
    const chartAreaWidth = w - axisWidth;
    const chartBottomEdge = chartBottom || (h - bottomMargin);

    // Use client coordinates for consistency
    const rect = this.chart.mainCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // Price Axis Zoom (only on main chart price axis, not sub-pane axis)
    if (mouseX > chartAreaWidth && mouseY <= chartBottomEdge) {
      this.chart.state.priceScale *= (e.deltaY > 0 ? LAYOUT.PRICE_SCROLL_FACTOR_IN : LAYOUT.PRICE_SCROLL_FACTOR_OUT);
      this.chart.state.priceScale = Math.max(0.1, Math.min(this.chart.state.priceScale, 10));
      this.chart.render();
      return;
    }

    // === Sub-pane axis zoom ===
    for (const layout of getSubPaneStack(this.chart)) {
      const currentTop = chartBottomEdge + layout.top;
      const isOverThisPane = mouseY > currentTop && mouseY <= currentTop + layout.height;
      const isOverAxis = mouseX > chartAreaWidth;

      if (isOverThisPane && isOverAxis && layout.pane.handleWheel(this.chart, e.deltaY)) {
        this.chart.render();
        return;
      }
    }

    // Horizontal Zoom (time axis only, not sub-pane)
    const isTimeAxis = mouseY > h - bottomMargin;
    const oldWidth = this.chart.state.barWidth;
    const maxBarWidth = Math.min(1000, Math.floor(chartAreaWidth / LAYOUT.MAX_ZOOM_DIVISOR));
    const minBarWidth = this.chart.options.timeScale.minBarSpacing ?? LAYOUT.MIN_BAR_WIDTH;
    const newWidth = oldWidth * factor;

    if (newWidth < minBarWidth || newWidth > maxBarWidth) return;

    // Use raw unclamped index so zoom stays smooth when mouse is in empty gap.
    // For naturalOffset: keep pixel under mouse fixed (raw index - smooth across gaps).
    // For centeredOffset: use clamped index so at max zoom the edge candle centers.
    const rawMouseIdx = isTimeAxis ? this.chart.dataManager.length - 1 : xToIndex(mouseX, this.chart.state);
    const clampedMouseIdx = Math.max(0, Math.min(rawMouseIdx, this.chart.dataManager.length - 1));

    this.chart.state.barWidth = newWidth;

    const zoomStart = 50; 
    const weight = Math.max(0, (newWidth - zoomStart) / Math.max(1, maxBarWidth - zoomStart));
    const naturalOffset = mouseX - (rawMouseIdx * newWidth) - (newWidth / 2);
    const centeredOffset = (chartAreaWidth / 2) - (clampedMouseIdx * newWidth) - (newWidth / 2);

    this.chart.state.offsetX = (naturalOffset * (1 - weight)) + (centeredOffset * weight);
    const maxOffsetX = chartAreaWidth - (this.chart.state.barWidth * 2);
    this.chart.state.offsetX = Math.min(maxOffsetX, this.chart.state.offsetX);

    this.checkAutoScrollState();
    this.requestRender();
    this.chart.triggerVisibleRangeChange();
  }

  private handleMouseDown = (e: MouseEvent): void => {
    const { w, h, axisWidth, bottomMargin, chartBottom } = this.chart.state;
    const chartAreaWidth = w - axisWidth;
    const chartBottomEdge = chartBottom || (h - bottomMargin);

    // Use client coordinates for consistency
    const rect = this.chart.mainCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // Drawing interaction has priority over chart pan/zoom.
    // If a drawing handle or body is under the cursor, start a
    // drawing drag and skip the chart pan logic entirely.
    if (this.drawingInteraction.onMouseDown(mouseX, mouseY)) {
      this.isDragging = true;
      this.lastMouseX = mouseX;
      this.lastMouseY = mouseY;
      // dragMode stays 'chart' so mouseup doesn't trigger auto-scroll check
      this.dragMode = 'chart';
      return;
    }

    // Drawing-creation mode has priority over chart pan/zoom too.
    // If the user is mid-drawing (clicked beginDrawing), route the
    // click to the drawing controller instead of panning the chart.
    if (this.chart.isDrawing()) {
      this.chart.routeDrawingMouseDown(mouseX, mouseY);
      this.isDragging = true;
      this.lastMouseX = mouseX;
      this.lastMouseY = mouseY;
      this.dragMode = 'chart';
      return;
    }

    this.isDragging = true;
    this.lastMouseX = mouseX;
    this.lastMouseY = mouseY;

    if (mouseX > chartAreaWidth && mouseY <= chartBottomEdge) {
      this.dragMode = 'price';
    } else if (mouseY >= chartBottomEdge - 6 && mouseY <= h - bottomMargin) {
      // Check for separator drag (6px zone, matching highlight threshold)
      const SEPARATOR_DRAG_THRESHOLD = 6;
      let foundSeparator = false;
      for (const layout of getSubPaneStack(this.chart)) {
        const sepTop = chartBottomEdge + layout.top;
        if (Math.abs(mouseY - sepTop) < SEPARATOR_DRAG_THRESHOLD) {
          this.dragMode = 'separator';
          // Store WHICH pane this separator belongs to — the pane
          // BELOW the separator line (the one whose top edge = sepTop).
          // Without this, the drag handler always resizes the first pane.
          this.activePane = layout.pane;
          this.updateHoverAndCursor(mouseX, mouseY, true);
          foundSeparator = true;
          break;
        }
      }
      if (!foundSeparator) {
        // Check if over any sub-pane axis
        let foundPane = false;
        for (const layout of getSubPaneStack(this.chart)) {
          const currentTop = chartBottomEdge + layout.top;
          const isOverThisPane = mouseY > currentTop && mouseY <= currentTop + layout.height;

          if (isOverThisPane && mouseX > chartAreaWidth) {
            this.dragMode = 'subPane';
            this.activePane = layout.pane;
            foundPane = true;
            break;
          }
        }

        if (!foundPane) {
          this.dragMode = 'chart';
        }
      }
    } else if (mouseY > h - bottomMargin) {
      this.dragMode = 'time';
    } else {
      this.dragMode = 'chart';

      // Trigger onBarClick callback when clicking in chart area
      if (this.chart.onBarClick) {
        const barIndex = xToIndex(mouseX, this.chart.state);
        const bar = this.chart.dataManager.data[barIndex];
        if (bar) {
          this.chart.onBarClick(bar, barIndex);
        }
      }
    }
  }

  private handleMouseUp = (e?: MouseEvent): void => {
    // Always release any in-progress drawing drag
    this.drawingInteraction.onMouseUp();

    const wasSeparatorDrag = this.isDragging && this.dragMode === 'separator';
    this.isDragging = false;
    this.dragMode = 'chart';
    this.activePane = undefined;

    if (wasSeparatorDrag) {
      this.restoreBodyCursor();
      // Re-evaluate hover/cursor at the release position (not the forced
      // dragged-separator state) so a release over the chart area clears
      // the highlight and restores the normal chart cursor.
      if (e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        const rect = this.chart.mainCanvas.getBoundingClientRect();
        this.lastMouseX = e.clientX - rect.left;
        this.lastMouseY = e.clientY - rect.top;
      }
      this.updateHoverAndCursor(this.lastMouseX, this.lastMouseY, false);
    }

    // After drag ends, update auto-scroll state based on where the user
    // left the chart. Do NOT snap the latest bar back to the right edge —
    // the user chose this position. `ensureRightGapAndRoll` handles
    // auto-scroll forward when new data arrives.
    this.chart.render();
    this.checkAutoScrollState();
  }

  private handleMouseMove = (e: MouseEvent): void => {
    const { w, h, rightGap, barWidth, axisWidth } = this.chart.state;
    const chartAreaWidth = w - axisWidth;

    // Use client coordinates with getBoundingClientRect for consistent positioning
    // even when mouse is outside the chart area
    const rect = this.chart.mainCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // Drawing drag in progress: route to dispatcher, skip chart pan.
    // Also handles hover cursor styling when not dragging. During a
    // chart-owned drag (pan/zoom/price/separator) the active gesture owns the
    // pointer, so drawing hover must not steal the cursor or abort the drag.
    const chartOwnedDrag = this.isDragging && !this.drawingInteraction.isDragging() && !this.chart.isDrawing();
    if (!chartOwnedDrag && this.drawingInteraction.onMouseMove(mouseX, mouseY)) {
      // Drawing is being dragged OR a drawing is hovered — update
      // lastMouse for delta calc, don't run the chart pan/cursor logic.
      this.lastMouseX = mouseX;
      this.lastMouseY = mouseY;
      return;
    }

    // Drawing-creation mode: update the preview anchor + set cursor.
    if (this.chart.isDrawing()) {
      this.chart.routeDrawingMouseMove(mouseX, mouseY);
      this.chart.mainCanvas.style.cursor = 'crosshair';
      this.lastMouseX = mouseX;
      this.lastMouseY = mouseY;
      return;
    }

    this.updateHoverAndCursor(mouseX, mouseY, this.isSeparatorDragActive());

    if (!this.isDragging) return;

    if (this.dragMode === 'price') {
      // Guard: Check if price-scale drag is disabled
      if (!this.chart.options.behavior.dragPriceScale) return;

      const deltaY = mouseY - this.lastMouseY;
      this.chart.state.priceScale *= (1 + deltaY / LAYOUT.DRAG_SCALE_DIVISOR);
      this.chart.state.priceScale = Math.max(0.1, Math.min(this.chart.state.priceScale, 10));
    } else if (this.dragMode === 'subPane' && this.activePane) {
      // Generic sub-pane drag (zoom/scale)
      const deltaY = mouseY - this.lastMouseY;
      this.activePane.handleDrag(this.chart, deltaY);
    } else if (this.dragMode === 'separator') {
      // Dragging separator resizes the pane whose separator was grabbed
      // (stored in this.activePane during mousedown). Previously this
      // always resized getActiveSubPanes()[0] — the first pane — which
      // made it impossible to resize any other pane.
      const deltaY = mouseY - this.lastMouseY;
      if (this.activePane) {
        this.activePane.handleSeparatorDrag(this.chart, deltaY, this.chart.state.h);
      }
    } else if (this.dragMode === 'time') {
      // Guard: Check if drag-to-zoom is disabled
      if (!this.chart.options.behavior.dragToZoom) return;

            const deltaX = mouseX - this.lastMouseX;
      const maxBarWidth = Math.min(1000, Math.floor(chartAreaWidth / LAYOUT.MAX_ZOOM_DIVISOR));
      const minBarWidth = this.chart.options.timeScale.minBarSpacing ?? LAYOUT.MIN_BAR_WIDTH;
      // Linear additive: symmetric zoom in/out, instant direction reversal
      const dragSpeed = 0.15;
      const newWidth = this.chart.state.barWidth - deltaX * dragSpeed;

      if (newWidth >= minBarWidth && newWidth <= maxBarWidth) {
        const lastIdx = this.chart.dataManager.length - 1;
        const anchorX = indexToX(lastIdx, this.chart.state);
        this.chart.state.barWidth = newWidth;

        const zoomStart = 50;
        const weight = Math.max(0, (newWidth - zoomStart) / Math.max(1, maxBarWidth - zoomStart));
        const naturalOffset = anchorX - (lastIdx * newWidth) - (newWidth / 2);
        const centeredOffset = (chartAreaWidth / 2) - (lastIdx * newWidth) - (newWidth / 2);
        this.chart.state.offsetX = (naturalOffset * (1 - weight)) + (centeredOffset * weight);
      }

      const maxOffsetX_time = chartAreaWidth - (this.chart.state.barWidth * 2);
      this.chart.state.offsetX = Math.min(maxOffsetX_time, this.chart.state.offsetX);
      this.lastMouseX = mouseX;
      this.lastMouseY = mouseY;
      this.checkAutoScrollState();
      this.requestRender();
      this.chart.triggerVisibleRangeChange();
      return;
    } else {
      // Guard: Check if pan-on-drag is disabled
      if (!this.chart.options.behavior.panOnMouseDrag) return;

      this.chart.state.offsetX += mouseX - this.lastMouseX;
      // When price scale is zoomed (priceScale !== 1.0), vertical drag in chart area
      // also pans the price axis — this lets users navigate the zoomed price range
      if (this.chart.state.priceScale !== 1.0) {
        this.chart.state.priceOffset += mouseY - this.lastMouseY;
      }

      // During active drag: only clamp LEFT (bar 0 off-screen right).
      // The right-edge clamp is deferred to mouse-up so the user can
      // freely place the latest bar anywhere (e.g. to create empty space
      // on the right for text labels).
      const maxOffsetX = chartAreaWidth - (barWidth * 2);
      this.chart.state.offsetX = Math.min(maxOffsetX, this.chart.state.offsetX);
    }

    this.lastMouseX = mouseX;
    this.lastMouseY = mouseY;

    // During drag, only clamp the left edge. Defer full (both sides) clamping
    // to mouse-up so chart panning can preserve the user's visible gap on
    // the right side. Price zoom, separator, and sub-pane don't modify
    // offsetX at all, so full clamping here would snap the preserved gap.
    if (this.dragMode !== 'chart' && this.dragMode !== 'subPane' && this.dragMode !== 'separator' && this.dragMode !== 'price') {
      this.chart.state.offsetX = clampOffsetX(this.chart.state.offsetX, this.chart.state.barWidth, this.chart.dataManager.length, w, rightGap, axisWidth);
    }
    this.checkAutoScrollState();
    this.requestRender();
    this.chart.triggerVisibleRangeChange();
  }

  private handleFullscreenChange = (): void => {
    this.removeContextMenu();
    this._separatorWasHovered = false;
    for (const pane of this.chart.getActiveSubPanes()) {
      pane.separatorHovered = false;
    }
    this.chart.render();
  }

  private handleMouseLeave = (): void => {
    // Reset separator hover state when mouse leaves chart — unless a
    // separator drag is still active (the window keeps receiving moves and
    // the grabbed separator must remain highlighted until release).
    if (!this.isSeparatorDragActive() && this._separatorWasHovered) {
      this._separatorWasHovered = false;
      for (const pane of this.chart.getActiveSubPanes()) {
        pane.separatorHovered = false;
      }
      this.requestRender();
    }
    // Clear drawing hover state so handle highlights don't linger
    this.drawingInteraction.clearHover();
  }

  private handleTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
    if (e.touches.length === 1) {
      // Drawing priority: a touch starting on a drawing handle/body drags
      // the drawing (18px finger tolerance); otherwise the gesture pans.
      const rect = this.chart.mainCanvas.getBoundingClientRect();
      const touchX = e.touches[0].clientX - rect.left;
      const touchY = e.touches[0].clientY - rect.top;
      if (this.drawingInteraction.onMouseDown(touchX, touchY, true)) {
        this.touchDraggingDrawing = true;
        this.isDragging = false;
        return;
      }
      this.touchDraggingDrawing = false;
      this.isDragging = true;
      this.lastMouseX = e.touches[0].clientX;
    } else if (e.touches.length === 2) {
      // A second finger escalates to pinch. If a drawing drag was in
      // progress, close its lifecycle with a revert (cancel) — the
      // invariant holds: every 'start' gets exactly one terminal phase.
      if (this.touchDraggingDrawing) {
        this.drawingInteraction.cancel();
        this.chart.render();
        this.touchDraggingDrawing = false;
      }
      this.isDragging = false;
      this.lastTouchDistance = this.getTouchDistance(e.touches);
    }
  }

  private handleTouchMove = (e: TouchEvent): void => {
    e.preventDefault();
    if (this.touchDraggingDrawing && e.touches.length === 1) {
      const rect = this.chart.mainCanvas.getBoundingClientRect();
      this.drawingInteraction.onMouseMove(
        e.touches[0].clientX - rect.left,
        e.touches[0].clientY - rect.top
      );
      return;
    }
    if (this.isDragging && e.touches.length === 1) {
      const touch = e.touches[0];
      this.chart.state.offsetX += touch.clientX - this.lastMouseX;
      this.lastMouseX = touch.clientX;
      this.requestRender();
    } else if (e.touches.length === 2) {
      // Guard: Check if pinch-to-zoom is disabled
      if (!this.chart.options.behavior.pinchToZoom) return;

      const currentDistance = this.getTouchDistance(e.touches);
      const factor = currentDistance / this.lastTouchDistance;
      const { w, axisWidth, rightGap } = this.chart.state;
      const chartAreaWidth = w - axisWidth;
      const maxBarWidth = Math.min(1000, Math.floor(chartAreaWidth / LAYOUT.MAX_ZOOM_DIVISOR));
      const minBarWidth = this.chart.options.timeScale.minBarSpacing ?? LAYOUT.MIN_BAR_WIDTH;
      const newWidth = this.chart.state.barWidth * factor;

      if (newWidth >= minBarWidth && newWidth <= maxBarWidth) {
        const centerX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const rect = this.chart.mainCanvas.getBoundingClientRect();
        const screenX = centerX - rect.left;
        const rawMouseIdx = xToIndex(screenX, this.chart.state);
        const clampedMouseIdx = Math.max(0, Math.min(rawMouseIdx, this.chart.dataManager.length - 1));

        this.chart.state.barWidth = newWidth;
        const zoomStart = 50;
        const weight = Math.max(0, (newWidth - zoomStart) / Math.max(1, maxBarWidth - zoomStart));
        const naturalOffset = screenX - (rawMouseIdx * newWidth) - (newWidth / 2);
        const centeredOffset = (chartAreaWidth / 2) - (clampedMouseIdx * newWidth) - (newWidth / 2);
        this.chart.state.offsetX = (naturalOffset * (1 - weight)) + (centeredOffset * weight);
        const maxOffsetX_pinch = chartAreaWidth - (this.chart.state.barWidth * 2);
        this.chart.state.offsetX = Math.min(maxOffsetX_pinch, this.chart.state.offsetX);
        this.lastTouchDistance = currentDistance;
        this.requestRender();
        this.chart.triggerVisibleRangeChange();
      } else {
        this.lastTouchDistance = currentDistance;
      }
    }
  }

  private handleTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();
    if (this.touchDraggingDrawing) {
      this.drawingInteraction.onMouseUp();
      this.touchDraggingDrawing = false;
    }
    if (e.touches.length === 0) this.isDragging = false;
  }

  /** OS-cancelled touch (call, gesture steal): unwind cleanly, one terminal phase. */
  private handleTouchCancel = (): void => {
    if (this.touchDraggingDrawing) {
      this.drawingInteraction.cancel();
      this.chart.render();
    }
    this.touchDraggingDrawing = false;
    this.isDragging = false;
  }

  /** Window lost focus mid-gesture: no mouseup will arrive — unwind cleanly. */
  private handleWindowBlur = (): void => {
    if (this.drawingInteraction.isDragging()) {
      this.drawingInteraction.cancel();
      this.chart.render();
    }
    const wasSeparatorDrag = this.dragMode === 'separator';
    this.touchDraggingDrawing = false;
    this.isDragging = false;
    this.dragMode = 'chart';
    this.activePane = undefined;
    if (wasSeparatorDrag) {
      this.restoreBodyCursor();
      this.clearSeparatorHover();
      this.chart.mainCanvas.style.cursor = this.chart.options.crosshair.mode === 'none' ? 'default' : 'crosshair';
      this.requestRender();
    }
  }

  private getTouchDistance(touches: TouchList): number {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * Re-evaluate the auto-scroll follow flag against the current geometry.
   * Public so Chart.resize() can re-sync the flag after a re-anchor —
   * previously it ran only on input events, so the flag could disagree
   * with what is on screen after a resize.
   *
   * @param noDemote — when true (resize path), a chart that was FOLLOWING
   * is never demoted to pinned by the check alone. A resize re-anchors a
   * following chart to the right edge; with narrow barWidths the default
   * right gap can exceed the 8-bar live-edge buffer math, which would
   * otherwise demote a correctly-following chart. Promotion (pinned →
   * following) remains allowed: the flag then matches what is on screen.
   */
  public checkAutoScrollState(noDemote: boolean = false): void {
    const { w, barWidth, axisWidth, offsetX } = this.chart.state;
    const dataLength = this.chart.dataManager.length;
    const barsVisible = Math.ceil((w - axisWidth) / barWidth);

    // Use RAW first-visible index (before clamping) to detect when the
    // latest bar is genuinely off-screen. The clamped deriveVisibleStartIdx
    // would say "firstVisible = dataLength-1" even when the entire data
    // range is to the left of the viewport, making it impossible to
    // distinguish "at right edge" from "scrolled way past it."
    const rawFirstVisible = Math.floor(-offsetX / barWidth);
    const latestBarVisible = rawFirstVisible < dataLength;
    const AUTOSCROLL_BUFFER = 8;
    const atRightEdge = latestBarVisible && (rawFirstVisible + barsVisible >= dataLength - AUTOSCROLL_BUFFER);

    const wasAutoScrolling = this.autoScrollEnabled;
    // Resize path: resize alone may never demote a following chart.
    if (noDemote && wasAutoScrolling) {
      return;
    }
    this.autoScrollEnabled = atRightEdge;

    if (wasAutoScrolling !== this.autoScrollEnabled) {
      this.chart.onScrollLockChange?.(!this.autoScrollEnabled);
    }
  }

  public isAutoScrolling(): boolean {
    return this.autoScrollEnabled;
  }

  /**
   * Scroll to the latest bar (live edge).
   *
   * Positions the last bar at the right edge of the chart with the
   * configured `timeScale.rightOffset` gap, using the current zoom level
   * (barWidth is NOT recalculated). Also RE-ENABLES auto-scroll so the
   * chart follows new bars as they arrive.
   *
   * To view the latest bar WITHOUT touching the follow state, use
   * `chart.viewLatest()` (pure positioning, no auto-scroll change).
   */
  public scrollToLatest(): void {
    const { w, barWidth, rightGap, axisWidth } = this.chart.state;
    if (this.chart.dataManager.length === 0) return;
    this.chart.state.offsetX = calculateRightEdgeOffset(this.chart.dataManager.length, barWidth, w, rightGap, axisWidth);
    this.autoScrollEnabled = true;
    this.chart.render();
    this.chart.triggerVisibleRangeChange();
  }

  /**
   * View the latest bar WITHOUT changing any state (pure positioning).
   *
   * Same placement as scrollToLatest(): last bar at the right edge with the
   * configured `timeScale.rightOffset` gap, current zoom preserved. Unlike
   * scrollToLatest(), the live-follow state (autoScrollEnabled) is NOT
   * modified — if live-following was off, it stays off; if on, it stays on.
   *
   * Use when a programmatic caller (state restore, agent tooling) wants to
   * *display* the latest bar without altering the chart's follow behavior.
   */
  public viewLatest(): void {
    const { w, barWidth, rightGap, axisWidth } = this.chart.state;
    if (this.chart.dataManager.length === 0) return;
    this.chart.state.offsetX = calculateRightEdgeOffset(this.chart.dataManager.length, barWidth, w, rightGap, axisWidth);
    this.chart.render();
    this.chart.triggerVisibleRangeChange();
  }

  /**
   * Get the drawing interaction dispatcher. Used by the renderer
   * to draw hover/selection highlights on the active handle.
   */
  public getDrawingInteraction(): DrawingInteraction {
    return this.drawingInteraction;
  }

  public destroy(): void {
    // Silent teardown: revert any in-progress drag with NO callbacks.
    this.drawingInteraction.destroy();
    this.removeContextMenu();
    this.restoreBodyCursor();
    this.clearSeparatorHover();
    this.isDragging = false;
    this.dragMode = 'chart';
    this.activePane = undefined;
    const mainCanvas = this.chart.mainCanvas;
    mainCanvas.removeEventListener('wheel', this.handleWheel);
    mainCanvas.removeEventListener('mousedown', this.handleMouseDown);
    mainCanvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    mainCanvas.removeEventListener('mouseleave', this.handleMouseLeave);
    mainCanvas.removeEventListener('touchstart', this.handleTouchStart);
    mainCanvas.removeEventListener('touchmove', this.handleTouchMove);
    mainCanvas.removeEventListener('touchend', this.handleTouchEnd);
    mainCanvas.removeEventListener('touchcancel', this.handleTouchCancel);
    window.removeEventListener('blur', this.handleWindowBlur);
    mainCanvas.removeEventListener('dblclick', this.handleDblClick);
    document.removeEventListener('fullscreenchange', this.handleFullscreenChange);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}