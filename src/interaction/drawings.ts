import type { IChart, Drawing, DrawingChangeEvent, DrawingChangePhase } from '../types/index.js';
import type { DrawingRenderer, DrawingHandle } from '../drawings/DrawingRenderer.js';
import { getDrawingRenderer } from '../drawings/registry.js';
import { screenToAnchor, resolveAnchor, magnetToOHLC } from '../drawings/anchor.js';

/**
 * Hit-test tolerance in pixels. Cursor within this distance of a
 * handle or line counts as "on it". 6px matches the separator
 * hit-zone used elsewhere in the chart. Touch uses a larger finger
 * tolerance (a fingertip has no cursor precision).
 */
const HIT_TOLERANCE = 6;
const TOUCH_HIT_TOLERANCE = 18;

/**
 * The drawing interaction dispatcher. Owned by EventManager, called
 * on mousedown/mousemove/mouseup (and their touch counterparts) before
 * the chart's pan/zoom logic. Returns true if the event was consumed
 * (drawing took priority), false to let the chart handle it normally.
 *
 * Responsibilities:
 *   - On mousemove: find the topmost drawing + handle under the
 *     cursor. Set the canvas cursor accordingly.
 *   - On mousedown on a handle: enter drag mode for that
 *     (drawing, handle). Select the drawing. Emit onDrawingChange 'start'.
 *   - On mousemove during drag: convert pixel position to chart
 *     coordinates via screenToAnchor, emit 'move', apply the update
 *     (subject to the renderer's getDragAxes declaration), render.
 *   - On mouseup: emit 'end' if the drag changed anything; a click with
 *     no movement reverts (no-op) and emits 'cancel' — hosts listening
 *     for commits never see a spurious "modified" from a plain click.
 *   - On Escape / pointer-cancel: restore the drag-start snapshot and
 *     emit 'cancel'.
 *
 * Drawing drags participate in the onDrawingChange lifecycle contract:
 * handlers may return false on 'start' (refuse), 'move' (discard that
 * move), 'end' (revert to the start snapshot + 'cancel') and 'delete'
 * (skip removal). Programmatic chart mutations never emit.
 *
 * Drawings without hitTest/getHandles are display-only — the
 * dispatcher treats them as pass-through (cursor goes through to
 * the chart below).
 *
 * Drawings are hit-tested topmost-first (last drawn = topmost in z
 * order). The first drawing whose hitTest returns true wins.
 */
export class DrawingInteraction {
  private chart: IChart;
  /** Currently dragged drawing id + handle id, or null when not dragging. */
  private dragDrawingId: string | null = null;
  private dragHandleId: string | null = null;
  /** Anchor position at drag start (for body-drag delta computation). */
  private dragStartAnchor: { time: number; price: number; barIndex: number } | null = null;
  /** Original drawing snapshot at drag start (for two-point body drag + revert). */
  private dragStartDrawing: Drawing | null = null;
  /** Drawing id + handle id under the cursor (for cursor styling), or null. */
  private hoverDrawingId: string | null = null;
  private hoverHandleId: string | null = null;
  /** True when a drawing/handle is currently hovered (cursor is over it).
   *  Set by onMouseMove; read by EventManager to decide whether to
   *  override the cursor. Cleared when the cursor leaves the drawing. */
  private hoverActive: boolean = false;
  /** Cached handles per drawing (recomputed on each mousemove). */
  private cachedHandles: DrawingHandle[] = [];

  constructor(chart: IChart) {
    this.chart = chart;
  }

  // ── Event emission ────────────────────────────────────────────

  /**
   * Clone a drawing into a plain, JSON-serializable payload snapshot.
   * Events NEVER expose the live drawing object or the internal
   * revert snapshot — hosts (and LLM agents serializing payloads) may
   * read or store these freely.
   */
  private cloneDrawing(d: Drawing): Drawing {
    return { ...d, data: d.data ? { ...d.data } : undefined };
  }

  private emit(phase: DrawingChangePhase, drawing: Drawing, before: Drawing, handle: string | null): boolean {
    const cb = this.chart.onDrawingChange;
    if (!cb) return true;
    const snapshot = this.cloneDrawing(drawing);
    const event: DrawingChangeEvent = {
      phase,
      drawing: snapshot,
      before: this.cloneDrawing(before),
      after: phase === 'delete' ? null : snapshot,
      handle,
      source: 'user'
    };
    return cb(event) !== false;
  }

  /**
   * Called by EventManager on mousedown. Returns true if the event
   * was consumed (drawing took priority — chart pan should NOT fire).
   *
   * @param touchTolerance — wider hit zone for finger input.
   */
  onMouseDown(x: number, y: number, touchTolerance = false): boolean {
    // Only consider drawings when the cursor is in the chart area
    // (not over the price axis or time axis).
    if (!this.isInChartArea(x, y)) {
      return false;
    }

    const tolerance = touchTolerance ? TOUCH_HIT_TOLERANCE : HIT_TOLERANCE;

    // Check handles first (topmost drawing last in array = first checked)
    const hit = this.hitTestHandles(x, y, tolerance);
    if (hit) {
      return this.beginDrag(hit.drawingId, hit.handleId, x, y);
    }

    // Then check drawing bodies (for body-drag without a specific handle)
    const bodyHit = this.hitTestBodies(x, y, tolerance);
    if (bodyHit) {
      return this.beginDrag(bodyHit, 'body', x, y);
    }

    // Click on empty space — clear selection
    if (this.chart.getSelectedDrawingId() != null) {
      this.chart.selectDrawing(null);
    }
    return false;
  }

  /** Enter drag mode for (drawing, handle). Honors a 'start' veto. */
  private beginDrag(drawingId: string, handleId: string, x: number, y: number): boolean {
    const drawing = this.chart.getDrawings().find(d => d.id === drawingId);
    if (!drawing) return false;

    // Host-locked drawings are never interactive (no drag, no selection).
    if (drawing.data?.locked === true) return false;

    // 'start' veto: refuse the drag entirely — nothing moves, no selection
    // change. The lifecycle invariant still holds: the emitted 'start' is
    // immediately closed with exactly one 'cancel'.
    if (!this.emit('start', drawing, drawing, handleId)) {
      this.emit('cancel', drawing, drawing, handleId);
      return true; // consume the gesture so the chart doesn't pan under a refused drag
    }

    this.dragDrawingId = drawingId;
    this.dragHandleId = handleId;
    this.dragStartAnchor = screenToAnchor(this.chart, x, y);
    this.dragStartDrawing = { ...drawing, data: drawing.data ? { ...drawing.data } : undefined };
    this.chart.selectDrawing(drawingId);
    return true;
  }

  /**
   * Called by EventManager on mousemove. Returns true if the event
   * was consumed (a drawing is being dragged OR a drawing is hovered
   * — in both cases the chart's cursor logic should NOT fire, since
   * the dispatcher sets the cursor to match the handle).
   */
  onMouseMove(x: number, y: number): boolean {
    // If we're mid-drag, update the drawing position
    if (this.dragDrawingId != null && this.dragHandleId != null) {
      this.applyDrag(x, y);
      return true;
    }

    // Otherwise just update hover state for cursor styling
    if (!this.isInChartArea(x, y)) {
      if (this.hoverActive) {
        this.hoverDrawingId = null;
        this.hoverHandleId = null;
        this.hoverActive = false;
      }
      return false;
    }

    const handleHit = this.hitTestHandles(x, y, HIT_TOLERANCE);
    if (handleHit) {
      this.hoverDrawingId = handleHit.drawingId;
      this.hoverHandleId = handleHit.handleId;
      this.hoverActive = true;
      const handle = this.cachedHandles.find(h => h.id === handleHit.handleId);
      if (handle) {
        this.chart.mainCanvas.style.cursor = handle.cursor;
      }
      return true;  // consume so EventManager doesn't overwrite the cursor
    }

    const bodyHit = this.hitTestBodies(x, y, HIT_TOLERANCE);
    if (bodyHit) {
      this.hoverDrawingId = bodyHit;
      this.hoverHandleId = 'body';
      this.hoverActive = true;
      this.chart.mainCanvas.style.cursor = 'move';
      return true;  // consume so EventManager doesn't overwrite the cursor
    }

    // Not over any drawing — clear hover, let chart set the cursor
    if (this.hoverActive) {
      this.hoverDrawingId = null;
      this.hoverHandleId = null;
      this.hoverActive = false;
    }
    return false;
  }

  /** True when a drawing handle/body is currently hovered (EventManager checks this). */
  isHovering(): boolean {
    return this.hoverActive;
  }

  /** Clear hover state (called by EventManager on mouseleave). */
  clearHover(): void {
    this.hoverDrawingId = null;
    this.hoverHandleId = null;
    this.hoverActive = false;
  }

  /**
   * Called by EventManager on mouseup / touchend. Finishes the drag:
   *   - moved at least once → 'end' (a false return reverts and cancels)
   *   - never moved (plain click) → revert no-op + 'cancel', NO 'end'
   */
  onMouseUp(): void {
    if (this.dragDrawingId != null && this.dragStartDrawing != null) {
      const current = this.chart.getDrawings().find(d => d.id === this.dragDrawingId);
      const before = this.dragStartDrawing;
      if (current) {
        if (this.hasNetChange(current, before)) {
          if (!this.emit('end', current, before, this.dragHandleId)) {
            // 'end' veto → revert to the start snapshot, then signal cancel.
            this.chart.replaceDrawing(current.id, before);
            this.emit('cancel', before, before, this.dragHandleId);
          }
        } else {
          // No net change — a plain click, or a drag that returned to its
          // starting coordinates: no commit event; report a cancel no-op.
          // (A host committing on 'end' must never see a phantom modification.)
          this.chart.replaceDrawing(current.id, before);
          this.emit('cancel', before, before, this.dragHandleId);
        }
      }
    }
    this.resetDragState();
  }

  /** True when any drag-addressable coordinate differs from the start snapshot. */
  private hasNetChange(current: Drawing, before: Drawing): boolean {
    return current.time !== before.time
      || current.price !== before.price
      || current.time2 !== before.time2
      || current.price2 !== before.price2;
  }

  /**
   * Cancel any in-progress drag (Escape, lost pointer, blur, touchcancel,
   * delete-mid-drag). Restores the drawing to its drag-start snapshot and
   * emits exactly one 'cancel' whenever a drag was active — including
   * before the first move (the lifecycle invariant: every 'start' gets
   * exactly one terminal phase).
   */
  cancel(): void {
    if (this.dragDrawingId != null && this.dragStartDrawing != null) {
      const before = this.dragStartDrawing;
      this.chart.replaceDrawing(before.id, before);
      this.emit('cancel', before, before, this.dragHandleId);
    }
    this.resetDragState();
    this.hoverDrawingId = null;
    this.hoverHandleId = null;
    this.hoverActive = false;
  }

  /**
   * Silent teardown for chart destroy(): revert any in-progress drag and
   * reset state WITHOUT emitting — no callbacks during or after teardown.
   */
  destroy(): void {
    if (this.dragDrawingId != null && this.dragStartDrawing != null) {
      this.chart.replaceDrawing(this.dragStartDrawing.id, this.dragStartDrawing);
    }
    this.resetDragState();
    this.hoverDrawingId = null;
    this.hoverHandleId = null;
    this.hoverActive = false;
  }

  /** Silent state reset (no revert, no events), used by end-of-drag paths. */
  private resetDragState(): void {
    this.dragDrawingId = null;
    this.dragHandleId = null;
    this.dragStartAnchor = null;
    this.dragStartDrawing = null;
  }

  // ── Drag application ──────────────────────────────────────────

  /**
   * Convert the current cursor position to chart coordinates and
   * build the drawing's next state. Emits 'move'; a false return
   * discards the move. Updates are filtered through the renderer's
   * getDragAxes declaration (price-level drawings never move in time).
   */
  private applyDrag(x: number, y: number): void {
    const drawing = this.chart.getDrawings().find(d => d.id === this.dragDrawingId);
    if (!drawing) return;

    const renderer = getDrawingRenderer(drawing.type);
    if (!renderer) return;

    // Convert screen to chart coordinates (with magnet snapping if enabled)
    const magnet = (this.chart.options as any).drawing?.magnet === true;
    let anchor: { time: number; price: number; barIndex: number } | null;
    if (magnet) {
      anchor = magnetToOHLC(this.chart, x, y);
      if (!anchor) anchor = screenToAnchor(this.chart, x, y);
    } else {
      anchor = screenToAnchor(this.chart, x, y);
    }
    if (!anchor) return;  // outside data range — skip update, drawing stays put

    const axes = renderer.getDragAxes?.(this.chart, drawing) ?? { time: true, price: true };

    const updates: Partial<Drawing> = {};

    if (this.dragHandleId === 'p1') {
      // Primary anchor: update time + price (preferred over barIndex)
      if (axes.time) updates.time = anchor.time;
      if (axes.price) updates.price = anchor.price;
    } else if (this.dragHandleId === 'p2') {
      // Secondary anchor
      if (axes.time) updates.time2 = anchor.time;
      if (axes.price) updates.price2 = anchor.price;
    } else if (this.dragHandleId === 'body') {
      // Body drag: move the whole drawing by the same delta.
      // Uses the drag-start anchor + original drawing snapshot to
      // compute the delta and apply it to both anchors (for two-point
      // drawings) or just p1 (for single-point drawings).
      if (this.dragStartAnchor && this.dragStartDrawing) {
        const dTime = anchor.time - this.dragStartAnchor.time;
        const dPrice = anchor.price - this.dragStartAnchor.price;
        const orig = this.dragStartDrawing;

        if (orig.time2 != null && orig.price2 != null) {
          // Two-point drawing: move both anchors by the delta
          if (axes.time) {
            updates.time = (orig.time ?? anchor.time) + dTime;
            updates.time2 = orig.time2 + dTime;
          }
          if (axes.price) {
            updates.price = (orig.price ?? anchor.price) + dPrice;
            updates.price2 = orig.price2 + dPrice;
          }
        } else {
          // Single-point drawing: move p1 to the cursor
          if (axes.time) updates.time = anchor.time;
          if (axes.price) updates.price = anchor.price;
        }
      } else {
        // No start state (shouldn't happen) — fall back to p1 move
        if (axes.time) updates.time = anchor.time;
        if (axes.price) updates.price = anchor.price;
      }
    }

    if (Object.keys(updates).length > 0) {
      const after: Drawing = { ...drawing, ...updates };

      // 'move' veto: discard just this move; the drawing keeps its last state.
      if (!this.emit('move', after, this.dragStartDrawing ?? drawing, this.dragHandleId)) {
        return;
      }

      this.chart.updateDrawing(drawing.id, updates);
    }
  }

  // ── Hit testing ───────────────────────────────────────────────

  /**
   * Check if (x, y) is in the chart area (not over the price axis
   * or time axis). Drawings only respond inside the chart area.
   */
  private isInChartArea(x: number, y: number): boolean {
    const { w, h, axisWidth, bottomMargin, chartBottom } = this.chart.state;
    const chartBottomY = chartBottom || (h - bottomMargin);
    return x >= 0 && x <= w - axisWidth && y >= 0 && y <= chartBottomY;
  }

  /**
   * Find the topmost handle under the cursor. Returns the drawing id
   * + handle id, or null. Also caches the handles of the hit drawing
   * so the caller can look up the cursor style.
   */
  private hitTestHandles(x: number, y: number, tolerance: number): { drawingId: string; handleId: string } | null {
    const drawings = this.chart.getDrawings();
    // Topmost first (last drawn = on top)
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (d.data?.locked === true) continue;
      const renderer = getDrawingRenderer(d.type);
      if (!renderer?.getHandles) continue;

      const handles = renderer.getHandles(this.chart, d);
      // Handle hit: within tolerance pixels of the handle position
      for (const handle of handles) {
        const dx = x - handle.x;
        const dy = y - handle.y;
        if (Math.abs(dx) <= tolerance && Math.abs(dy) <= tolerance) {
          this.cachedHandles = handles;
          return { drawingId: d.id, handleId: handle.id };
        }
      }
    }
    this.cachedHandles = [];
    return null;
  }

  /**
   * Find the topmost drawing body under the cursor (no handle).
   * Returns the drawing id, or null.
   */
  private hitTestBodies(x: number, y: number, tolerance: number): string | null {
    const drawings = this.chart.getDrawings();
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (d.data?.locked === true) continue;
      const renderer = getDrawingRenderer(d.type);
      if (!renderer?.hitTest) continue;
      if (renderer.hitTest(x, y, this.chart, d, tolerance)) {
        return d.id;
      }
    }
    return null;
  }

  // ── Selection rendering hook ──────────────────────────────────

  /**
   * Expose the currently hovered handle's drawing id + handle id.
   * Used by renderers to draw a highlight on the hovered handle.
   * Returns null when nothing is hovered.
   */
  getHoveredHandle(): { drawingId: string; handleId: string } | null {
    if (this.hoverDrawingId == null || this.hoverHandleId == null) {
      return null;
    }
    return { drawingId: this.hoverDrawingId, handleId: this.hoverHandleId };
  }

  isDragging(): boolean {
    return this.dragDrawingId != null;
  }
}
