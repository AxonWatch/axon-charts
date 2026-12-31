# Changelog

All notable changes to this project will be documented in this file.

## [1.8.1] - UNRELEASED

### Fixed
- **Sub-pane resizing stays local and respects the total-height ceiling**: automatic layout still fits over-budget stacks proportionally (preserving the main-chart minimum and existing configured percentages), but dragging a separator no longer rescales unrelated panes. The main↔first-pane separator resizes only the first pane and clamps when the combined sub-pane budget/main-chart minimum is reached; separators between panes transfer height between the two adjacent panes while keeping their combined height constant, leaving other panes and the main chart untouched; all drags respect the per-pane 0.05–0.5 `heightPercent` bounds. If the stack was auto-scaled, the drag first materializes the visible effective heights into configured percentages so interaction starts from what is shown (extreme stacks whose minimum percentages cannot fit the budget retain the proportional fallback). Dragging the top pane to the ceiling now stops instead of shrinking lower panes. The existing `subPane.maxTotalHeightPercent` option remains the only budget control (no enable/disable switch — disabling the ceiling can invalidate main-chart geometry); changing it through `setOptions()` now re-renders immediately (previously deferred until a later render), and the demo exposes it in a new Sub-Pane Layout settings section (93 settings). Indicator `heightPercent` values are now validated consistently with volume (finite 0.05–0.5), `maxTotalHeightPercent` rejects non-finite values, and the type documentation now correctly states the budget is a fraction of usable chart height. Six regression tests added (suite 89 tests), covering budget clamp, adjacent transfer, over-budget materialization, runtime option refresh, validation and the 12-pane fallback.
- **Pane separator drag feedback**: dragging a sub-pane separator now keeps the grabbed separator highlighted and retains the `ns-resize` cursor for the entire drag gesture even when rapid pointer movement carries it into the main chart area, across the price/time axes, over indicator panes, or outside the canvas (body cursor is locked/restored during the gesture). Chart-owned drags can no longer be interrupted by a drawing hover firing mid-drag. Hover/highlight state and cursor are reset cleanly on mouse release, `mouseleave` behavior during drag, window blur and `destroy()`. Normal separator hover, double-click reset, pane resizing, axis drags, chart pan and drawing interactions are unchanged. Four regression tests added (three fail against the pre-fix build).
- **Bounded vertical-grid density across market-data gaps (AX-21)**: the accurate actual-timestamp mapping introduced by AX-20 could compress every calendar boundary of a long missing interval (weekend closure, overnight session break, long outage) into the few pixels between two adjacent candles — a 1-minute chart with a 64.5-hour weekend gap generated 393 vertical lines (387 inside the gap) versus 6 for continuous data. The time-axis renderer now detects gaps whose estimated calendar boundaries would fall below the 12px minimum grid spacing, skips fine-grained calendar enumeration inside them, and considers only meaningful day/month/year transitions; a screen-space density guard keeps all rendered vertical lines at least 12px apart, resolving conflicts by significance (year > month > day > intraday). Single-candle gaps, missing holidays, weekday-only daily data, variable-length months and continuous datasets retain their existing aligned placement (actual candle timestamps still land exactly on their grid line). Main chart and sub-pane grids stay identical (single shared pass), crosshair timestamps are unchanged, and virtual past/future regions keep the robust interval. Timezone validation is cached (private, bounded) so the bounded multi-window calendar generation avoids repeated `Intl` construction. Verified before/after: 64.5h weekend gap 393 → 6 lines (1 transition marker in gap), 16h overnight gap 102 → 6, one-year gap 52,566 → 6; continuous 6 → 6. Covered across DPR 1/2 browser pixel scenarios, multiple zoom levels, explicit timezones, panes, holidays, missing candles, monthly gaps and lengthy outages.
- **Accurate time-axis dates on irregular datasets (AX-20)**: calendar boundary lines/labels were positioned with a uniform elapsed-time formula (`(t - data[0].time) / interval`), which drifted progressively on weekday-only/holiday-gap/irregular datasets and disagreed with the actual candles below them. New `utils/timeMapping.ts` maps timestamps ↔ indexes piecewise-linearly through ACTUAL bar timestamps inside the dataset (binary search; no full scans) and falls back to the robust estimated interval only in virtual past/future regions. A candle timestamp on a calendar boundary now lands exactly on that candle's center/label; missing days interpolate proportionally between neighbors with no accumulated displacement; regular continuous datasets keep identical placement. Crosshair virtual-time extrapolation now uses the robust median interval anchored to the nearest end of the dataset. Sub-pane grids share the same main-grid coordinates.
- **Stable historical boundary fallback (AX-19)**: instead of repeating a contraction/reset cycle after historical eviction (viewport shrinking to one candle then jumping back to a full view), automatic eviction displacement is clamped to the earliest navigation boundary (`clampOffsetX(0, …)`). Once offset reaches that boundary it stays anchored there across further evictions — zoom preserved, full populated view, non-following state maintained. Intentional empty-region navigation (offset at/right of the boundary) is left untouched, and `scrollToLatest()` still returns to the live candle. Tests cover 200 consecutive evictions (no offset/span change after settling), genuinely distinct effective candle widths, intentional off-boundary offsets, and latest-return.
- **Public `DataManager.updateLastBar()` contract preserved**: the exported `DataManager` class keeps its original `updateLastBar(bar: Bar): void` signature (no new return type), avoiding a TypeScript incompatibility for consumers that subclass/override it. Candle-transition outcomes are derived inside `Chart` from pre-mutation state instead. A strict consumer-declaration compilation test now locks this contract (including a `DataManager` subclass override) against the generated types.
- **Historical viewport bounded after visible data is evicted (AX-16 regression)**: preserving historical timestamps now applies only while at least one previously visible retained bar still exists. Once every previously visible candle has been evicted, the viewport falls back to the earliest retained candles within the existing `clampOffsetX` navigation bounds instead of shifting forever past the data (which previously produced positive offsets larger than the chart width and invalid visible-range/context indexes). Non-following state is preserved; users can still return to the latest candle with `scrollToLatest()`. Covered across 10/20/50/60/100/110/500 evictions, standard/fast/appendBar, multiple bar widths, retention smaller than visible capacity, and `behavior.autoScroll: false`.
- **Compatible numeric data validation**: bar validation now rejects non-finite numbers (`NaN`, `Infinity`) for `time`/`open`/`high`/`low`/`close` and for `volume` when supplied (absent/`null` volume remains valid), replacing the previous `typeof === 'number' && !isNaN` check which let `Infinity` through and produced invalid geometry/indicator values. `volume` accepts absent/`undefined`/`null` or a finite number; `NaN`/`Infinity` and non-number values such as numeric strings are rejected (untyped JavaScript integrations sending numeric strings will now receive a validation error). Ingestion assumptions (ascending unique timestamps, chronological live updates, no automatic sorting/dedup/overlap merging, OHLC consistency not enforced yet) are now explicitly documented in API.md and STREAMING.md; stricter validation remains deferred.
- **Snapshot isolation**: `saveState()` now deep-clones bar data and drawings (nested `data` included) instead of shallow-copying arrays, so later live edits never mutate previously saved snapshots and mutating a returned snapshot cannot affect the chart. `loadState()` keeps using the existing deep-cloning `migrateSnapshot()`, so mutating the caller's input snapshot after loading cannot change chart state. Schema version remains 1.1.0; JSON round-trips and overlay restoration are unchanged. Snapshot clone cost measured with 5,000 bars.
- **Fast-streaming background redraw no longer erases indicators**: when `updateLastBarFast()` expands the price range it repaints the full background canvas (grid, axes, labels) — and now immediately restores every active sub-pane with the same effective layout geometry/clipping. Ordinary same-candle ticks still stay on the lightweight path with no background or pane repaint.
- **Effective sub-pane geometry used everywhere**: sub-pane renderers previously recomputed their configured (unscaled) `heightPercent` instead of the shared layout budget's effective height, causing pane overlap/overflow when several indicators were active. `SubPane.render()` / `renderAxisLabel()` now accept the budget-adjusted effective height (optional for custom-pane backward compatibility), the chart passes the authoritative layout height, and each pane renders inside a clip rect matching its allocated region. Small containers clamp gaps so drawable height stays valid. Configured option values are unchanged; crosshair axis labels, hit-testing and agent context all follow the effective stack.
- **Single vertical time grid across panes**: removed the sub-pane's independent vertical-grid pass (it used a different step/anchor algorithm and produced duplicate/misaligned lines). The main chart's calendar-anchored vertical grid already spans the full usable chart height through every active indicator pane; horizontal indicator grids remain independent. Grid visibility is now decoupled from time-axis visibility: `grid.show` + `grid.vertLines.show` control vertical grid lines, `timeScale.visible` controls the time-axis labels, and all combinations work independently (documented matrix).
- **Calendar/timezone boundary correctness**: month-based calendar boundaries no longer depend on locale-formatted month strings (`getZonedMonthKey` now returns a canonical zero-padded `yyyy-mm` from structured wall parts, independent of timezone/locale), fixing higher-timeframe charts that lost vertical grid lines and date labels. Month/day/time walks now use structured numeric calendar components, resolve local midnight DST-safely (iterative offset resolution, first-valid-instant fallback where midnight is skipped), walk civil days/months rather than UTC-day indexes, and always progress forward. Chart timestamps, data order, drawing anchors and context timestamps are never modified by display timezone changes.
- **Streaming documentation duplicate-candle pattern**: all streaming examples now follow one update-based lifecycle — `updateLastBar()` / `updateLastBarFast()` append the new candle automatically when the timestamp advances; calling `appendBar(currentCandle)` afterwards (which inserted every completed candle twice) has been removed. `docs/STREAMING.md` now distinguishes `setData`, `prependData`, `appendBar`, `updateLastBar` and `updateLastBarFast`, documents callback timing/payloads and the maxBars rollover contract.
- **Candle-close events at maximum retention**: live updates now derive the candle transition from the actual data mutation outcome (`initialized` / `updated` / `appended`) instead of comparing dataset lengths. At `data.maxBars` capacity an append that evicts the oldest bar no longer hides `onCandleClose`, auto-scroll, or the full rollover render path. Standard and fast streaming share the same transition logic.
- **Viewport stability at retention limits**: candle lifecycle detection and viewport displacement are now separate concerns. Appending at capacity no longer shifts the viewport an extra bar per rollover (which caused cumulative drift and changed the right gap); following charts keep the latest bar at its intended right-edge position with the user's gap preserved, and historical views keep their visible timestamps while they remain in the dataset. `appendBar()` uses the same eviction-aware viewport logic.
- **Consistent live update notifications**: `updateLastBarFast()` rollovers now deliver `onDataUpdate` exactly once after the full render (matching standard streaming); first live bars on an empty dataset also emit `onDataUpdate` in both paths. Same-candle fast updates keep their pre-render notification timing, and standard streaming keeps its close → render → update order.

### Technical
- Detailed browser rendering scenarios now repeat at device pixel ratio 2 (volume pane placement/restoration, daily timezone grid columns and date-label pixels on 2× backing stores), alongside DPR 1 frame-by-frame assertions. Interrupted intraday datasets are also checked at DPR 1 and DPR 2 for bounded grid line counts, absence of a dense band inside the compressed gap, time labels, and main/sub-pane grid column continuity.
- Added strict final release verification command `npm run verify:release` (`scripts/verify-release.mjs`): requires exact agreement across package.json, package-lock.json (top-level + packages[""]), README version badge, docs/API.md, docs/SETTINGS.md, docs/LLM.md, hosted demo/docs/index versions, demo/index/examples/bench CDN pins, all three built bundle banners/runtime versions, and a dated non-UNRELEASED CHANGELOG header. Separate from normal tests so the intermediate version-bump commit remains valid; fixture test verifies mismatch/UNRELEASED failures.
- Expanded high-risk regression coverage: touch drawing lifecycle (drag, touchcancel, multi-touch escalation, pan fallback), hidden-container resize preservation, all six series types, linear/logarithmic/percentage/reverse scales, retention limit of one bar, autoCleanup disabled streaming, real calendar-month datasets (variable month lengths), leap-day boundaries, missing trading days/irregular intervals, multiple zoom levels with rendered label assertions, and the intermediate release-convention version check (package bump commit vs reference commit). Suite then 70 tests.
- AX-21 regression coverage: weekend/overnight closures, single missing intraday candle, missing trading holidays, one-year outage, 5 zoom levels, four explicit timezones, main+multiple panes alignment, and variable-length monthly gaps (9 added tests; suite then 79 tests). Tests independently map grid x back to actual timestamps to assert alignment and minimum spacing; the seven gap-density tests fail against pre-AX-21 56c6164 (393/102/52,561 lines and dense spacing) and pass after the fix.
- Pane-separator interaction coverage: normal single-pane hover/cursors, rapid separator drags into chart/axes/panes/outside canvas, drag crossing a drawing, `mouseleave`, window blur and destroy cleanup (4 added tests; suite now 83 tests; 3 new drag tests fail against the pre-fix build).
- Sub-pane sizing coverage: budget clamp without shrinking unrelated panes, adjacent-pane transfer, over-budget materialization/normalization, immediate `setOptions` budget refresh, consistent indicator/subPane validation and extreme 12-pane fallback (6 added tests; suite now 89 tests).
- Browser regression suite strengthened (AX-17): pixel assertions now use controlled indicator/grid colors to detect the previously accepted visual defects — volume must stay inside its budget-effective pane slot (fails v1.8.0 multi-pane overflow), volume/indicator content must survive fast range-expansion ticks (relative retention ≥80%; v1.8.0 loses ~97%), SMA/EMA overlay pixels must remain inside the main chart on every captured frame, daily charts with explicit timezone must show green vertical grid columns and red date-label pixels in the time-axis row, and pane-only misaligned vertical grid columns must be zero with main grid lines continuing through panes. Captures immediate + first three presented frames after each mutation. Failure screenshots are saved to `test-artifacts/` and uploaded by CI.
- Documentation accuracy sweep: corrected README bundle size (final measured 51.7 KB gzipped), typed-command count (10), configuration option counts (167 options across 26 categories), interactive demo setting count (93), dead documentation links (`docs/API.md`), CONTRIBUTING option count/docs path/duplicate manual-testing section, hosted `html/docs.html` API coverage (drawing lifecycle/`onDrawingChange`, vetoes, `replaceDrawing`, axis restrictions, touch, `data.locked`, `data.markPrice`, `drawing.pillAlign`, programmatic-event silence, `viewLatest` command, current options/counts), and build banner repository URL/build output list. `docs/API.md`/`docs/LLM.md`/`docs/SETTINGS.md` document callback timing, data contract, snapshot isolation, effective pane geometry and independent grid/time-axis visibility.
- npm distribution now includes the repository `NOTICE` file alongside `LICENSE` (`files` allowlist). Packaging regression test verifies required distribution files are present and source/tests/dev scripts/CI/website assets stay excluded.
- Dynamic indicator rendering sequences (enable/disable/re-create panes and overlays, period/color changes, typed commands, saved-state restore, activation during streaming and price-range expansion) are now covered by deterministic Node harness tests and real-browser checks (consecutive frames, pane pixel presence, budget/geometry, failure screenshots). These verify the corrected effective-geometry and background-restoration paths; the original application-level flashing sequence was not independently reproducible in this repository.
- Added a committed Node-based regression suite (`test/`, built-in `node:test`, fake-DOM/canvas harness) covering streaming, time-axis geometry, sub-panes, drawing lifecycle, AI context, persistence and packaging, plus a real-browser smoke test (system Chrome via CDP) and a dedicated CI validation workflow. No runtime dependencies added.

- Final verification: `npm run typecheck`, `npm run build`, `npm test` (89/89), `npm run test:browser` (real headless Chrome, DPR 1 and DPR 2 detailed controlled-color frame-by-frame indicator/grid assertions including interrupted-gap density/alignment; verified it fails against published v1.8.0 and pre-AX-21 56c6164), `npm run verify:release` (exact version agreement) and `npm pack --dry-run` (NOTICE present; dev files excluded).
- Bundle: 49,619 → **51,674 bytes gzipped** (`gzip -nc dist/chart.js | wc -c`, +2,055 bytes / +4.14%); minified 195,444 → 201,708 bytes (+6,264 / +3.20%).
- Performance (deterministic Node fake-DOM harness medians, 5-7 iterations, host timing noise applies; baseline v1.8.0 vs pre-AX-21 stabilization pass 56c6164): initial 300-bar render 1.084 → 1.148 ms; 5,000-bar init 3.872 → 3.699 ms; 100 fast same-candle ticks 1.482 → 1.703 ms; 100 rollovers below capacity 8.607 → 8.602 ms; 100 rollovers at capacity 7.322 → 7.101 ms; 100 fast ticks with volume 1.130 → 1.028 ms; with 4 indicators 2.182 → 2.474 ms; 4-pane indicator activation 3.022 → 3.029 ms; saveState 5,000 bars 2.268 → 5.526 ms (expected deep-clone isolation cost); loadState 5,000 bars 8.762 → 8.054 ms. These measure JS execution/simulated canvas ops, not browser rasterization.
- AX-21 focused performance (same Node fake-DOM harness, 100 × 1-minute bars at 11px bar spacing, median full `render()` over 3 runs, host noise applies; pre-AX-21 56c6164 vs final): continuous 1.71–2.04 → 0.26–0.27 ms; 64.5h weekend gap 2.43–2.81 → 0.41–0.45 ms (393 → 6 grid lines); 16h overnight gap 1.73–2.58 → 0.33–0.35 ms (102 → 6); one-year gap 126.9–174.8 → 0.41–0.43 ms (52,566 → 6). Timezone-validation caching contributes across all paths; gap paths additionally avoid enumerating/drawing hundreds or thousands of boundaries.

## [1.8.0] - 2026-11-04

### Added — drawing drag lifecycle events (`onDrawingChange`)
- **Lifecycle invariant:** every `start` is followed by exactly one terminal phase (`end` or `cancel`); `delete` is standalone (never preceded by `start`); `destroy()` is silent. The invariant holds across every gesture end: mouseup inside/outside the canvas, Escape, Delete/Backspace mid-drag (acts as cancel), a second touch finger, `touchcancel`, window blur, and vetoed `start`/`end` (both close with `cancel`).
- **Payloads are safe snapshots:** event payloads are plain, JSON-serializable **clones** (`{phase, drawing, before, after, handle, source:'user'}`) — mutating them cannot corrupt the chart or the drag revert snapshot. `source` is `'user'` today; `'api'` is reserved.
- **Interactive drawing edits are observable**: dragging a drawing (mouse or touch) and deleting it via Delete/Backspace now emit `onDrawingChange` with a `{ phase, drawing, before, after, handle }` payload in the established callback family (same shape as `onCrosshairMove`/`onDataUpdate`). Programmatic mutations (`updateDrawing`, `replaceDrawing`, `removeDrawing`, `loadState`, `addDrawing`) stay silent.
- **Phases:** `start` (drag began), `move` (each coordinate update), `end` (finished with changes), `cancel` (concluded without a committed change: Escape, pointer-cancel, a click with no movement, or a vetoed `end`), `delete` (interactive removal).
- **Vetoes** — return `false`: `start` refuses the drag entirely; `move` discards that single move; `end` reverts to the drag-start snapshot (then `cancel` fires) for invalid drops; `delete` keeps the drawing — a host-managed order line can no longer be silently removed while its order stays live.
- **No-net-change gestures never commit:** a plain click emits `start` → `cancel` and never `end`; a drag that returns to its starting coordinates also ends in `cancel` (a host committing only on `end` can never see a phantom modification).
- **Escape mid-drag now reverts** the drawing to its pre-drag state (it previously left it wherever the drag reached) and reports `cancel`.
- New public `chart.replaceDrawing(id, drawing)` — whole-object replacement (no merge) keeping z-order; the revert primitive, also usable by hosts to restore saved snapshots verbatim.

### Fixed — drawing drag axis locks and touch support
- **`hline` and `order` drag price-only.** Previously the body/handle drag wrote BOTH `time` and `price` even though the cursor promised `ns-resize` — orders visibly slid sideways with the pointer, and hlines (which have no time anchor) had one invented by the drag. Renderer types now declare their drag axes via an optional `getDragAxes()` hook: `hline`/`order` → price-only, `vline` → time-only, anchored drawings (position/trendline/box/…) unchanged.
- **Touch drag wired.** A single-finger touch starting on a drawing handle/body (18px finger tolerance, vs 6px mouse) drags the drawing, following the same lifecycle events; any other touch pans the chart. `touchcancel` and window blur close an active drag with `cancel`; a second finger escalates to pinch and cancels the drawing drag (invariant preserved).
- **Hit-test tolerance honored:** renderers receive the interaction tolerance (6px mouse / 18px touch) and apply it with per-type minimums (`Math.max`), documented for plugin authors.

### Added — host-controlled interactivity and mark price
- **`data.locked: true`** renders a drawing non-interactive: no hover, no drag, no click selection, no delete-key target, zero events. Hosts lock host-controlled levels (e.g. a position entry that must never be moved) while leaving order lines draggable. Not a type default — existing integrations are unchanged.
- **`data.markPrice`** (position) overrides the latest-close reference for the live PnL pill. The host refreshes it via `updateDrawing()` on mark ticks; a stale mark shows a stale PnL (documented).

### Fixed — Delete mid-drag, silent teardown, live-option repaint
- Delete/Backspace during an active drag now acts as cancel (revert, one terminal phase) instead of deleting the dragged drawing.
- `destroy()` mid-drag reverts and resets without invoking `onDrawingChange` (no callbacks during or after teardown).
- `setOptions({ drawing: { pillAlign } })` now repaints immediately (previously the option was applied but the chart stayed unchanged until an unrelated redraw).

### Added — level-pill alignment
- `drawing.pillAlign: 'left' | 'right'` (default `'right'` — existing charts unchanged) sets the chart-wide placement of trading-drawing level pills; `drawing.data.pillAlign` overrides per drawing. Left- and right-aligned pills stack in independent lanes, so a left pill and a right pill at the same price no longer push each other down.

### Fixed — debug leftovers removed from the production bundle
- The `globalThis.__PILL_DEBUG__` console-log hook (shipped in 1.7.2) and the `__pillBegin`/`__pillEnd` harness markers are gone from the pill code; the bundle no longer carries test scaffolding.

### Technical
- Bundle: 48812 → **49630 bytes gzipped (+818 vs 1.7.2)**. Build + typecheck green; fake-DOM verification matrix: full phase sequence with stable `before`; start/move/end/delete vetoes; click-without-move → `start,cancel` (no `end`); Escape revert; programmatic-silence; axis locks for order/hline/position; touch drag consumes vs pans; pill left/right/override/default placement and independent lanes; debug-free bundle; plus all 1.7.2 regressions (pills, resize suite, event contract, sub-pane budget).

## [1.7.2] - 2026-10-07

### Fixed — hidden-container resize corruption (viewport jumping hours into the future)
- **Consumer-reported**: a chart panned back in history whose container was hidden (`display:none` — ResizeObserver drives a 0px content rect) then re-shown ended up with its visible window sitting hours into the future, with no data change. Reproduced live on 1.7.1.
- **Root chain (three intentional behaviors colliding at degenerate widths):**
  1. `resize()` processed a hidden container as a real 1px chart (`Math.max(1, …)` clamped instead of skipping).
  2. The preserve-center re-anchor (an intentional feature — keep the bar at the chart center fixed across resizes) ran with a NEGATIVE chart area (`1 − 60px axis = −59`), storing an offset that placed the preserved bar far off the left edge = a future-shifted window.
  3. On show-back the re-anchor was skipped (the "old center" was now invalid: `(1 − 60)/2 < 0`), so the corrupt offset persisted. Auto-scroll-following charts recovered through the other branch — hence "only some charts".
- **Fix — two guards:**
  - Early return in `resize()` when the measured width or height is ≤ `RESIZE_MIN_DIM` (2px, new layout constant): the last visible geometry is kept untouched, and the next resize at a real size re-anchors correctly from it.
  - Skip the re-anchor step when the new chart area cannot fit one bar (`width − axisWidth < barWidth`) — covers containers animating shut through 40px/20px etc., where the chart area is already zero/negative. Both the preserve-center branch AND the auto-scroll right-edge branch are guarded (the latter wrote nonsense offsets at degenerate widths while the follow flag was stale).
- **Follow-flag truth on resize** — `checkAutoScrollState()` (previously input-events-only) now also runs at the end of `resize()`, re-syncing the flag with what is on screen. A resize alone can never demote a following chart to pinned (with narrow `barWidth` the default right gap can exceed the 8-bar live-edge math, which would otherwise falsely demote). `chart.isAutoScrolling()` remains the public truth source.
- Harness: pinned 3.5h-equivalent → 1px-hide → show: identical window; gradual shrink through 40/20/5px → return at a different size: anchor kept, no future jump; prepend-while-hidden keeps the window by timestamp; parked chart stays parked and a following chart stays following through resize; v1.7.1 event contract + v1.7.0 budget regressions intact. Real-Chrome check with a live ResizeObserver: report's exact scenario — visible window identical before/after hide/show (`ok: true`).

### Fixed — `getVisibleRange()`/`setVisibleRange()` are now exact inverses (**behavior change**)
- **Consumer-reported asymmetry**: the getter counted half-cut edge bars plus one extra slot, so every save-a-window → restore-by-times roundtrip shrank the zoom a little; saved chart states crept each reload (measured: 17:30→07:30 becomes 21:15→09:30 after a hide/show cycle with no data change).
- `getVisibleRange()` is redefined to the setter's own anchoring convention (`count = round(chartWidth / barWidth)`, anchor bar = `round(-(offsetX + barWidth/2)/barWidth)`). Roundtrip now reproduces the same bar width (drift < 0.0001px measured) — no creep.
- **The LLM context `viewport.visibleRange` reports the same shift** (~2 bars, one-time; saved snapshots restore with a one-time shift, harmless).
- Harness: get→set→get roundtrips stable at barWidths 4/11/30 (window indices and bar width converge after the one-time quantization and never creep again).

### Fixed — level-pill label system for trading drawings (was: truncated axis-column labels)
- **Consumer-reported display bug**: `position`/`order` labels drew their text into the PRICE-AXIS column (`fillRect(chartW, …, axisWidth, h)` + right-aligned text). The strings (`"SELL LIMIT 0.0157 @ 77001.2"` ≈ 200px) never fit the ~60px column — text overflowed left over the candles behind a nearly invisible 18%-alpha box, and on the right the string was cut mid-glyph (price silently missing from the label). SL/TP values existed only as unlabeled dashed lines, and liquidation-price lines had no label support at all.
- **New shared pill system** (`drawings/LevelLabel.ts`): price-level labels are now auto-measured, right-aligned pills drawn INSIDE the plot area (10px right pad) — never truncated, never shift the axis layout. Solid 90%-alpha fill in the line's color with luminance-chosen dark/near-white text for readable contrast.
- **Per-level pills**: position renders a separate pill per level — entry (`"SIDE qty @ entry"` + live signed PnL as the second line), `SL <price>`, `TP <price>`; order renders `"SIDE KIND qty @ price"`; position_closed renders `"SIDE qty in:entry out:exit"` + realized PnL. PnL remains live (recomputed every frame including the `updateLastBarFast` path).
- **Lane stacking**: overlapping pills (several positions/orders/levels near the same price) are stacked by pill height instead of colliding; off-scale levels (SL/TP outside the visible vertical range) are dropped rather than pinned falsely to the chart edge.
- **`hline` is now the generic labeled price line** (library semantics-free; consumers own the meaning — TradingView-style primitives): optional `data.label` (verbatim pill text), `data.lineStyle` (`'dashed'` default — historical look preserved — `'dotted'`, `'solid'`), `data.showPrice` (append the formatted price, e.g. `label: 'LIQ'` + `showPrice` → `LIQ · 41,500.0`). A bare hline (no `data`) renders exactly as before — fully backward compatible.
- **`data.label` custom text override** supported on position/order/position_closed pills as well (unchanged behavior when absent).
- Hit-testing and drag handles unchanged; pill pass is display-only and runs inside the existing plot-area clip.
- Bundle: 47708 → **48683 bytes gzipped** (+975). Build + typecheck green; verified with the fake-DOM harness: per-level pill content and placement, lane stacking of 3 positions at near-identical prices, `data.label` precedence, `data.lineStyle` variants, off-screen level dropping, bare-hline pixel identity, order pill fully inside the plot, and preserved v1.7.1 event + v1.7.0 sub-pane budget regressions.

## [1.7.1] - 2026-10-07

### Fixed — `onVisibleRangeChange` now fires from programmatic viewport APIs
- **Consumer-reported restore bug** (pinned-snapshot flows): `timeScale().setVisibleRange()` re-anchored the viewport and rendered, but never called `triggerVisibleRangeChange()` — so apps listening for viewport changes (tile backfill, virtualized history loaders, agent-state sync) never ran after a *historical* restore. Only live-edge saves took the `scrollToLatest()` branch (which does fire), explaining "sometimes it works".
- Same omission existed across the **entire programmatic family**: `scrollToTime()`, `fitContent()`, `zoomIn()`, `zoomOut()` (delegates), `setBarSpacing()`. All five now fire the event after render. `types/index.ts` already documented this contract — the implementation now honors it.
- `execute({ type: 'setVisibleRange' })` and the other viewport commands delegate to the same APIs and inherit the fix automatically.
- **No event on failure**: if validation throws (`from >= to`, timestamp not found, no data), state is untouched and nothing fires. No event for calls that are clamped to no-ops either (e.g. `zoomIn()` hitting `maxBarSpacing`).
- **Rate limit unchanged** (pre-existing, documented): `triggerVisibleRangeChange` coalesces to one event per 200ms — rapid back-to-back programmatic calls receive at most one event carrying the *final* range; single restore/agent calls are unaffected.
- Bundle: 47699 → **47708 bytes gzipped** (+9 bytes — five call sites). Build and typecheck green; verified with the fake-DOM harness that each API fires exactly once per call (spaced >200ms) with correct `from/to` indices and timestamps, including via `execute()`.

## [1.7.0] - 2026-09-28

### Added — Sub-pane layout budget (keeps the main chart readable)
- **`subPane.maxTotalHeightPercent`** (default **0.45**, validated 0.2–0.8) — ceiling for the COMBINED height of all active sub-panes as a fraction of the usable chart height. Previously each pane kept its full configured `heightPercent` no matter how many were active (an LLM enabling RSI + MACD + ATR got 3×15% = 45% of the chart, squeezing the candle area further with every pane). Now when the active stack would exceed the budget, **all pane heights shrink proportionally** so the main candle area always keeps at least (1 − budget) — 55% by default — no matter how many panes get enabled or by whom (LLM `setOptions`/`execute`, right-click menu, separator drag all covered by one enforcement point).
- **Configured values are preserved** — only rendering is scaled ("requested vs effective"): `getOptions()` still returns the user's `heightPercent`; `getContext()` adds per-pane `effectiveHeightPercent` (post-budget actual) plus a `subPaneBudget: { requestedTotal, maxTotal, mainChartPercent }` summary so agents can SEE the constraint instead of guessing.
- Budget basis = the usable chart height (full height minus reserved top/bottom axis margins); ≤ 2 panes at default heights render exactly as before (budget normally only engages from the 4th pane on).
- Architecture: new shared layout helper `utils/subPaneLayout.ts` (`getSubPaneStack`) — the single source of truth for pane tops/heights, adopted by `chart.render()` AND all five `events.ts` interaction walks (wheel-zoom zones, separator drag hit-testing, axis drag, dblclick reset, hover) so hit-testing always matches drawn geometry.
- Validated behavior via fake-DOM harness: 4 panes (0.70 requested of usable) → effective sum within budget, `mainChartPercent` 0.554 ≥ 0.55; 2 panes crossing budget shrink by the same factor (0.9125) preserving relative weights; `maxTotalHeightPercent: 0.6` honored (main → 0.40); 0.9 rejected by validation.
- Bundle: 46230 → 46624 bytes gzipped (+394 bytes).

### Added — Tier 3: per-bar derived fields (opt-in)
- **`context.derived` now accepts an object form** alongside boolean: `derived: { perBar: string[] }` attaches per-bar fields **inline** to each returned `visibleBars[]` entry (dataset objects are NEVER mutated — a clone is returned). Whitelisted fields: `returnPct` (normalized per-bar return, null where no dataset-prev), `bodyRatio` (−1..+1 doji→marubozu, null on zero range), `trueRange` (Wilder), plus `delta`, `body`, `upperWick`, `lowerWick`. `perBar: []` is valid (adds nothing); the `derived: true` shorthand is unchanged (scalars only, no per-bar fields). All forms receive the scalars block.
- 3 new pure functions in `utils/derived.ts`: `returnPct()`, `bodyRatio()`, `wicks()`. Bundle: 46624 → 47260 bytes gzipped (+636 bytes).
- Validation updated: object form must be `{ perBar?: string[] }` — unknown keys/non-string members rejected with explicit field-name guidance. Args previously `ValidationError`-only boolean gate now union-typed in `ChartOptions.context`.
- Verified via harness: fields computed correctly across `visibleBars` boundaries (first-visible bar reads `data[startIdx-1]` for prevClose), empty `perBar` no-ops cleanly, boolean form (1.6.x behavior) unchanged, all three invalid-shape rejections fire.

### Added — Tier 4 + MACD cross signal
- **`windowPivots`** — classic floor-trader pivots anchored to the VISIBLE window itself: `P = (winHigh + winLow + winOpen)/3`, `R1 = 2P − winLow`, `S1 = 2P − winHigh`, `R2 = P + (winHigh − winLow)`, `S2 = P − (winHigh − winLow)`. No session inference (honors the minimal-library constraint — the window is its own anchor); new pure helper `windowPivots()`.
- **`macdCrossedSignal`** (last Tier-1 scalar) — +1 = bullish cross within the last 5 visible bars, −1 = bearish, 0 = none. New pure helper `macdCrossedSignal(macd, signal, lookback)` reads the already-cached sub-pane slices. A window-anchoring bug was caught and fixed during verification (the initial draft scanned slice-index 0..N instead of the last N bars — unit tests confirmed +1/−1 detection now fires exactly when the cross is inside the trailing window and 0 when it is outside).
- **`donchianPosition`** — 0..1 within the Donchian channel upper/lower (Donchian overlay active); **`cloudPosition`** + **`cloudColor`** (1/−1/0) — price position within the Ichimoku Kumo (null at zero-height span overlaps) — via `positionInChannel()` pure helper; **`superTrendTrend`** / **`psarTrend`** — 1/−1 trend directions from the already-exposed `direction` components.
- All new metrics follow the shipped design rules: numbers only, normalized where possible, null where undefined, computed only for ACTIVE indicators (nothing for inactive ones). Verified: bearish/bullish cross detection (−1/+1), steady-trend 0, macd null-safe on tiny datasets, donchian 0.75/0.99/bull-marked ranges, ichimoku 0.909 (0..1) + color, psar/superTrend 1/−1, zero-height cloud edge case returns null position without crashing.

### Added — Summary mode (scalars-only context snapshot)
- **`{ exposeData: false, derived: true }` is now a valid combination** — previously the derived block was gated behind `exposeData`, forcing agents to pay the full bar-array payload even when they only wanted the scalars. Now the two concerns are independent:
  - `exposeData: true` (default) → full diet as before (visibleBars, latestBar, pane value arrays, drawings, overlays) + derived block when derived is on
  - `exposeData: false, derived: true` → **summary snapshot**: windowStats + windowPivots + active-indicator scalars + per-pane layout metadata (`effectiveHeightPercent`) + `subPaneBudget` — NO bar arrays (~1.1K chars vs ~12.5K for the full dump, ~91% smaller in the verification case)
  - `exposeData: false, derived: false` (default) → viewport metadata only, unchanged
- Regressions guarded: combination C (metadata-only) remains exactly `state + viewport`; full-mode output byte-structure unchanged. Ideal for cheap agent polling and escalation flows (read summary → fetch full dump only when the scalars flag something).

### Changed
- Bundle: 46230 → **47699 bytes gzipped** (+1469 bytes, +3.2%) for the whole 1.7.0 batch: the sub-pane layout budget (394), Tier 3 per-bar derived (636), Tier 4 + MACD cross signal (306), and summary mode (98). Everything remains opt-in — default rendering is byte-for-byte equivalent to 1.6.4 for single-pane/under-budget layouts.

## [1.6.4] - 2026-09-28

### Added
- **`chart.viewLatest()` + `execute({ type: 'viewLatest' })`** — pure positioning call: places the latest bar at the live edge (same placement as `scrollToLatest()`: `rightOffset` gap respected, current zoom preserved) but **does not modify the live-follow state**. `scrollToLatest()` still re-enables auto-follow (unchanged behavior); `viewLatest()` is the state-neutral equivalent for programmatic callers (state restore, agent tooling) that want to *display* the newest bar without changing follow behavior. Fully additive; runtime +30 bytes.

### Changed — Documentation accuracy sweep
- Corrected all pre-1.6.0 stale claims against the actual v1.6.3 state: bundle size (40.3KB/25.4KB → **46.2KB**) across README (intro ×2 + performance table), `html/index.html` stat cards, `html/docs.html` (feature chip, settings subtitle, benchmark table, size breakdowns), `html/bench.html`; option counts ("94 across 14" → **164 across 25**); `docs/API.md` indicator counts ("8 built-in sub-pane" → **11** + OBV/ROC/AO rows, "5 built-in overlays" → **9**); `docs/SETTINGS.md` now documents **all 11 indicator sub-panes** (added the 8 previously-missing option tables: RSI/MACD/Stochastic/Williams %R/CCI/MFI/ATR/ADX) with a corrected counting note; `getContext()` schema in `docs/API.md` rewritten to mirror `docs/LLM.md` (`seriesType`, secondary components, stable overlay type names, `context.derived` block + option row); `CONTRIBUTING.md` count updated.
- All counts verified against source: bundle = 46,200 gz; options = 164 documented settable fields across 25 categories + init-only `devicePixelRatio`; indicators = 11 sub-pane + 9 overlay.
- The "11 chart configurations running live" claim in README was re-verified against `html/examples.html` (11 entries in its example registry) — accurate, no change.

## [1.6.3] - 2026-09-22

### Fixed — Calendar-anchored time axis
- **Time-axis labels are now anchored to real calendar boundaries** — previously boundaries were snapped to epoch multiples of `step × interval`, so day-change (date) labels appeared near-but-not-at local midnight, and in empty regions (no bars visible — panned beyond the data) the day-rollover detection compared against a synthetic previous-time hop (`t − step × interval`), which misfired on most boundaries and produced dense interleaved date/time label merges on heavily zoomed-out/empty charts. Now a single unified rule applies everywhere (in-data and empty regions):
  - **Intraday cadence** (bars < 1 day): steps are chosen from a set that divides the 24h day (1/2/3/5/10/15/30 min; 1/2/3/4/6/8/12 h) so **local 00:00 is always a boundary** — the date label prints exactly at the midnight boundary, followed by `03:00`, `06:00`, etc. Day-change detection compares chained drawn boundaries (DST-safe; local midnight via cached `Intl` formatters, browser-local when `timeScale.timezone` is unset).
  - **Daily/weekly/monthly cadence** (bars ≥ 1 day): steps become whole days (1/2/7/14) then calendar months (1/2/3/6/12) — labels show the **month name at each month start, the year at year changes, and day numbers between**.
- **Bar-cadence is gap-proof** — the grid cadence was derived from `data[1].time − data[0].time`, which corrupted the entire virtual grid when the first two bars straddled a data gap. Now estimated as the median of successive deltas over a small head sample.
- **Label overlap suppression is width-aware** — labels were spaced with a fixed 40px minimum regardless of glyph width, letting wide date strings merge on narrow spacing. Labels now skip when the drawn string would collide with the previous one.
- New module `src/utils/calticks.ts` (calendar step chooser, tz-aware boundary iteration, robust interval). Timezone helpers added to `PriceFormatter` (`zonedDayStartMs`, `getZonedMonthKey`, `getZonedYear`, `formatMonthShort`, `formatDayNumber`).
- Behavior for the default in-data view is visually equivalent to before (times at ~80px cadence, date at day change); the fix targets empty/virtual regions and non-divisor step alignments. Verified via fake-DOM harness across intraday/empty/gap/daily/monthly scenarios.

### Changed
- Bundle: 45289 → 46200 bytes gzipped (+911 bytes).

## [1.6.2] - 2026-09-22

### Fixed — `timeScale.minBarSpacing` now fully honored
- **Mouse/touch zoom interactions now respect the configured `minBarSpacing`** — the option defined the deepest zoom-out level, but the wheel, drag-zoom, and pinch handlers enforced a hardcoded 4px floor regardless of the setting. Now all three interaction paths read `timeScale.minBarSpacing`, consistent with the `zoomIn`/`zoomOut`/`fitContent`/`setVisibleRange` APIs which already honored it. Default remains 4 (no behavior change for existing users).
- **Validation floor lowered to 0.5** — setting `minBarSpacing` below 4 previously threw a `ValidationError`, making the documented range unreachable. Now values down to 0.5 are accepted. At such small bar spacings candles render as 1px columns (graceful degradation — verified across candlestick, volume/histogram sub-panes, and line-based indicators).

### Changed
- Bundle: 45265 → 45289 bytes gzipped (+24 bytes).

## [1.6.1] - 2026-09-21

### Fixed — TypeScript types unreachable through `exports`
- **TypeScript consumers could not resolve the package's types** — `package.json`'s `exports` map had no `types` condition, and modern module resolution (`bundler`, `node16`, `nodenext` — what modern consumers use) resolves types ONLY through conditions inside `exports`; the top-level `"types": "dist/index.d.ts"` field is ignored when `exports` exists. Result: `error TS7016: Could not find a declaration file for module 'axon-charts'` under `strict`, despite the 150 `.d.ts` files shipping in the tarball since 1.6.0. Fix: added `"types": "./dist/index.d.ts"` as the first condition of the `"."` export. Verified against the live tarball with consumer simulations under `--moduleResolution bundler` and `node16`.

### Fixed — CommonJS `require()` returned an empty object
- **`"require"` condition pointed at the IIFE build** — `dist/chart.js` is `format: 'iife'` (assigns a browser global, never touches `module.exports`), so a CommonJS consumer got `{}` silently. Additionally, under the package's `"type": "module"`, a `.js` CJS file would be parsed as ESM by Node regardless. Fix: `esbuild.config.js` now emits a true CommonJS bundle as `dist/chart.cjs` (no `globalName` → esbuild assigns `module.exports`; `.cjs` extension required under `"type": "module"`), wired into `"require"` and `"default"` conditions + top-level `main`. Verified at runtime: `require('axon-charts')` returns the full exports object (`createChart`, `Chart`, `Indicators`, …).
- Browser bundles unchanged: `dist/chart.js` (IIFE) and `dist/chart.esm.js` are byte-identical in content to 1.6.0 — the `.cjs` build is an additional tarball-only artifact (~45KB packed) never loaded by browsers.

## [1.6.0] - 2026-09-21

### Changed
- Bundle: 41712 → 45259 bytes gzipped (+3547 bytes) for 7 new indicators, the derived-metrics module, and all context exposure fixes. TypeScript declarations (`.d.ts`) are additionally shipped but cost zero runtime bytes.

### Added — Derived metrics for LLM context (opt-in)
- **`context.derived: true`** — new boolean option. When enabled, `getContext()` returns a `derived` block with pre-computed metrics that LLMs cannot reliably derive from raw arrays (normalized ratios, signed momentum scalars, visible-window statistics). Default `false` — zero impact on existing consumers. Requires `exposeData !== false`.
- **`derived.windowStats`** — visible-window summary (~10 numbers): `changePct`, `changeAbs`, `high`, `highIndex`, `low`, `lowIndex` (0-based index into `visibleBars`), `rangePct`, `volatilityPct` (population stdev of per-bar returns ×100), `avgVolume`, `positionInRange` (0 = at window low, 1 = at window high).
- **`derived.indicators`** — scalars computed only for ACTIVE indicators: `percentB` + `bandwidth` (BB overlay), `priceVsSMA` / `priceVsEMA` / `priceVsWMA` (per active MA overlay), `priceVsVWAP`, `macdHistogramTrend` (1/0/−1: histogram rising/flat/falling), `rsiDistanceFromMid` (RSI − 50), `stochKMinusD`, `closeVsATR` (last-bar move in ATR units).
- **`src/utils/derived.ts`** — new pure-functions module (`percentB`, `bandwidth`, `priceVsMA`, `macdHistogramTrend`, `rsiDistanceFromMid`, `stochKMinusD`, `closeVsATR`, `windowStats`), exported via `Indicators`-adjacent `import { ... } from 'axon-charts'`-style use in `getContext()`. Numbers only — no textual interpretation ("downtrend", "overbought") by design; the consuming application buckets/interprets.
- `context.derived` validated as boolean in `src/utils/validation.ts`.

### Fixed — TypeScript declarations
- **`dist/index.d.ts` now ships with the package** — `package.json` declared `"types": "dist/index.d.ts"`, but the file never existed (esbuild emits no declarations), so TypeScript consumers got no type support. `npm run build` now runs `tsc --emitDeclarationOnly` after the esbuild bundle, emitting full declaration files for every module. Zero runtime cost (declarations only). Added `build:js` / `build:types` sub-scripts.

### Fixed — Attribution badge on narrow containers
- **Attribution logo now hides itself on too-narrow containers** — the badge was absolutely positioned with hardcoded offsets (`left: 45px`) and zero width awareness: on containers narrower than ~81px it partially or fully escaped the container (at 30px width it rendered entirely outside, over adjacent page DOM; at 50px it overlapped the price-axis strip). Now a width check on mount + every resize adds an `aw-hidden` class below the safe threshold (`45px` offset + `40px` badge width), so the badge never escapes.
- **Hover expansion clamped to container width** — hover expanded the badge to a fixed `max-width: 200px`, which on a 50–100px chart covered the whole chart and spilled into neighboring DOM. Now transitions `opacity` (0.2s) and the expanded state is clamped via the same visibility logic; the badge is simply not shown where hover expansion would overflow.

### Added — Indicator math utilities
- **6 new indicator math functions** exported from `utils/indicators.ts` (as `Indicators` namespace): `obv()`, `roc()`, `awesomeOscillator()`, `donchian()`, `superTrend()`, `parabolicSAR()`. All are pure functions taking `Bar[]` and returning aligned `number[]` (or multi-component objects for `donchian`, `superTrend`, `parabolicSAR`). These are the computation backbone for the new indicator classes below.

### Added — Overlay indicators (4 new)
- **WMA** (Weighted Moving Average) — linear-weighted MA overlay; the `wma()` math already existed but had no overlay class. `chart.addOverlay(new WMAOverlay({ period: 20 }))`. Default color `#8b5cf6`.
- **Donchian Channel** — highest-high / lowest-low / midpoint channel (3 lines). `chart.addOverlay(new DonchianChannelOverlay({ period: 20 }))`. Default color `#6366f1`.
- **SuperTrend** — ATR-based trend line that flips green (uptrend) / red (downtrend). Popular in crypto trading. `chart.addOverlay(new SuperTrendOverlay({ period: 10, multiplier: 3 }))`.
- **Parabolic SAR** — Wilder's Stop and Reverse dots above/below price. `chart.addOverlay(new ParabolicSAROverlay({ step: 0.02, maxStep: 0.2 }))`.

All 4 self-register in the overlay registry (type strings: `'wma'`, `'donchian'`, `'supertrend'`, `'psar'`) for `saveState()`/`loadState()` round-trip. Total overlay count: 5 → 9.

### Added — Sub-pane indicators (3 new)
- **OBV** (On-Balance Volume) — cumulative volume line (adds on up-close, subtracts on down-close). Auto-scaled, no fixed levels. `chart.setOptions({ obv: { show: true } })`. Default color `#eab308` (gold). Right-click menu toggle included.
- **ROC** (Rate of Change) — percentage price change vs N bars ago, oscillator centered on zero with reference line. `chart.setOptions({ roc: { show: true, period: 12 } })`. Default color `#8b5cf6` (violet). Right-click menu toggle included.
- **Awesome Oscillator (AO)** — histogram of `SMA(median,5) − SMA(median,34)`, green/red bars around a zero line (MACD-like rendering). `chart.setOptions({ awesomeOscillator: { show: true } })`. Right-click menu toggle included.

All 3 integrate via the standard `ScalePane` pattern: options in `ChartOptions`, defaults in `DEFAULT_OPTIONS`, initialized in the `Chart` constructor, toggled via right-click context menu. Total sub-pane indicator count: 8 → 11.

### Changed — Documentation
- **Clarified `scrollToTime()` vs `scrollToLatest()` in API docs and JSDoc** — `scrollToTime(timestamp, 'right')` is now documented as a *geometric* right-align (bar flush at the edge, no `rightOffset` gap, auto-scroll unchanged). `scrollToLatest()` is documented as a *live-edge* operation (positions the last bar with the configured gap AND re-enables auto-scroll). The distinction was previously implicit and caused confusion.
- Updated `README.md` indicator counts (11 sub-pane, 9 overlay, 19 math functions).
- Updated `docs/SETTINGS.md` with OBV, ROC, and Awesome Oscillator option tables.
- Updated `docs/API.md` overlay table with 4 new overlay classes.

### Fixed
- **`setOptions()` now triggers a re-render for indicator sub-panes** — previously, calling `chart.setOptions({ rsi: { show: true } })` (or any indicator: MACD, Stochastic, Williams %R, CCI, MFI, ATR, ADX, OBV, ROC, Awesome Oscillator) updated the option value but did NOT call `render()`, so the indicator didn't appear until the next independent render (pan, zoom, data tick). The right-click context menu toggles were affected. Only Volume had an explicit render handler. Now all 11 indicator sub-panes trigger `needsRender` + buffer recreation (when `show` changes) via a unified handler. `setIndicatorOptions()` was already unaffected (it calls `render()` directly).
- **`getContext()` now exposes ALL indicator components** — multi-component indicators previously exposed only their primary line, hiding secondary components:
  - MACD: now exposes `signal` + `histogram` (was: MACD line only)
  - Stochastic: now exposes `d` (was: %K only)
  - ADX: now exposes `plusDI` + `minusDI` (was: ADX only)
  - Bollinger Bands: now exposes `upper` + `lower` (was: middle band only)
  - Ichimoku: now exposes `kijun`, `senkouA`, `senkouB`, `chikou` (was: tenkan only)
  - Donchian Channel: now exposes `upper` + `lower` (was: middle only)
  - SuperTrend: now exposes `direction` (1=uptrend, −1=downtrend) (was: values only)
  - Parabolic SAR: now exposes `direction` (was: values only)
  Each secondary component is a `{ values: number[], latestValue: number }` sub-object, sliced to the visible range.
- **Overlay `type` field in context now uses stable registry names** — `overlay.constructor.name` was used for the `type` field, which shows minified names (e.g. `"V4"`) in production builds. Now uses `getOverlayTypeName()` from the registry (stable strings like `'bb'`, `'ichimoku'`, `'supertrend'`).
- **`seriesType` now exposed in context** — the chart's current visualization mode (`'candlestick'`, `'line'`, `'area'`, `'bar'`, `'heiken-ashi'`, `'hollow'`) is now included in `state.seriesType`.
- **Volume sub-pane now includes `latestValue` in context** — Volume was the only sub-pane without a `latestValue` in its context entry (it doesn't use `computedValues`). Now includes `latestValue` from the last bar's volume.

## [1.5.9] - 2026-07-26

### Fixed
- **Ichimoku cloud color now respects A/B crossovers (Kumo twist)** — the entire visible cloud was tinted green or red based on a single midpoint sample of Senkou Span A vs. B, so the color toggled incorrectly when the spans crossed within the visible range. Now the cloud is segmented at every crossover: each contiguous region where A ≥ B is filled green (bullish) and each region where A < B is filled red (bearish), matching standard Ichimoku rendering.
- **VWAP daily reset now respects the configured timezone** — the reset boundary was hardcoded to UTC midnight (`Math.floor(bar.time / 86400000)`), splitting non-UTC trading sessions mid-session (e.g. a US equity session resetting at 7–8 PM EST). Now uses `PriceFormatter.isDifferentDay()` with the chart's `timeScale.timezone`, so the reset lands on the same calendar-day boundary the axis labels display. DST-correct via cached `Intl.DateTimeFormat`. When no timezone is set, falls back to browser-local.
- **Stochastic slow-%K no longer contaminated during warmup** — the smoothing step replaced NaN raw-%K values with `0` before computing the SMA, then re-masked only the output index. This pulled the first `smoothK − 1` slow-%K values toward zero (e.g. a window of `[NaN, NaN, 50]` became `[0, 0, 50]` → SMA = 16.6 instead of waiting for 3 real bars). Now a smoothed value is emitted only when all `smoothK` consecutive raw-%K values are valid, matching the same pattern the %D loop already used correctly.
- **Eliminated O(n) `indexOf` in sub-pane tooltip lookups** — all 8 indicator sub-panes used `data.indexOf(bar)` inside `getTooltipValue` to find the bar's index, called on every crosshair move and every render via `getHoveredValue`. At 5000 bars across 8 panes this was up to ~2.4M array comparisons/sec. `getTooltipValue` now accepts an optional `barIndex` parameter; the two active call sites (`getHoveredValue` and `detectPrecisionFromData`) already had the index and now pass it directly, skipping the linear scan entirely.
- **Ichimoku leading cloud (Senkou Span A/B) now projects into the right gap** — forward-shifted Span A/B values were dropped when `shiftedIdx >= data.length`, truncating the leading cloud (Kumo) at the last bar and removing one of the indicator's core features (future support/resistance projection). Now the senkou arrays are sized to `data.length + displacement` so forward-shifted values survive, and the cloud + span lines render into the reserved right-gap space (`timeScale.rightOffset`). For the full 26-bar default projection, set `rightOffset` to at least `displacement × barSpacing` (default: 286px). No axis-engine changes — the existing `indexToX` math already maps future indices into the gap.

### Changed
- Bundle: 41566 → 41712 bytes gzipped (+146 bytes).

## [1.5.8] - 2026-07-20

### Fixed
- **Separator drag resized the wrong sub-pane** — when multiple sub-panes were stacked (e.g. RSI + Stochastic + Volume), dragging any separator always resized the FIRST sub-pane, not the one whose separator was grabbed. Root cause: `handleMouseDown` found which separator was hit but didn't store which pane it belonged to; `handleMouseMove` always used `getActiveSubPanes()[0]`. Fix: store the pane in `this.activePane` during mousedown (same field used for sub-pane axis drag), and use it in mousemove.
- **Sub-pane label too close to the separator line** — labels were drawn at `subPaneTop + 2` (2px below the line). Now drawn at `subPaneTop + 4` for visual breathing room, matching the chart's tooltip margin convention.

### Changed
- **Distinct default colors for all 5 gray indicators** — RSI, Williams %R, CCI, MFI, and ATR all defaulted to `#9ca3af` (light gray), making them indistinguishable. Now each has a distinct default:
  - RSI: `#a855f7` (purple)
  - Williams %R: `#ec4899` (pink)
  - CCI: `#06b6d4` (cyan)
  - MFI: `#f97316` (orange)
  - ATR: `#14b8a6` (teal)
  
  Colors are configurable via `chart.setOptions({ rsi: { color: '#ff0000' } })` or `chart.setIndicatorOptions('rsi', { color: '#ff0000' })` — the `color` option was already available but defaulted to gray.
- Bundle: 41515 → 41566 bytes gzipped (+51 bytes).

## [1.5.7] - 2026-07-20

### Fixed
- **Sub-pane: extra right-side tooltip removed** — a right-aligned tooltip was accidentally added on each sub-pane in v1.5.6. Now each sub-pane shows only the top-left label (name + value), nothing on the right side.
- **Sub-pane label format** — now shows `RSI(14): 56.7` with the value colored in the indicator's tooltip color (same coloring as the original tooltip). When the crosshair hovers over a bar, the value updates to show that bar's value; otherwise shows the latest value.
- **Overlay label alignment** — labels are now aligned to `TOOLTIP_MARGIN_X` (10px), same as the OHLC tooltip. Previously used 8px (2px offset). Labels start below the OHLC tooltip line, accounting for the market header height.
- **Overlay label format** — now shows `EMA(20): 42,150.5` with the label in text color and the value in the overlay's color (e.g. blue for SMA, amber for EMA). Previously was a single-color string.

### Changed
- Sub-pane tooltips from the crosshair are no longer drawn separately — the sub-pane label (drawn by ScalePane.render on the bgCanvas) serves both purposes (shows latest value by default, hovered bar's value when the crosshair is active).
- Overlay labels now use a structured { label, valueText, color } format so the label and value can be drawn in different colors.
- Bundle: 41313 → 41515 bytes gzipped (+202 bytes).

## [1.5.6] - 2026-07-20

### Fixed
- **Overlay labels showed minified class names** (e.g. `V4(14)`, `U4(50)`) instead of proper indicator names — `constructor.name` gets renamed by esbuild's minifier in production builds. Now uses the overlay registry's type name (`'sma'`, `'ema'`, `'bb'`, `'vwap'`, `'ichimoku'`) which is stable across minification. Labels now correctly show `SMA(20)`, `EMA(12)`, `BB(20,2)`, `VWAP`, `Ichimoku`.
- **Sub-pane crosshair tooltips all stacked on the first sub-pane** — all active sub-pane tooltips (RSI, Stoch, etc.) were drawn at the top of the first sub-pane, overlapping each other. Now each tooltip is drawn inside its own sub-pane, right-aligned (near the axis), so the indicator name label (left) and the hover-value tooltip (right) don't overlap.

### Changed
- **Overlay labels now show the current value** — e.g. `SMA(20)  42,150.5` instead of just `SMA(20)`. The latest computed value is appended using `priceFormatter.formatPrice`.
- **Sub-pane labels now show the current value** — e.g. `RSI(14)  56.7` instead of just `RSI(14)`. The latest indicator value is appended using the pane's `formatValue` method.
- **Sub-pane tooltips moved to the right side** of each sub-pane (right-aligned, near the axis) to avoid overlapping the indicator name label on the left. Shows the value at the hovered bar: `RSI(14): 54.1`.
- Bundle: 41226 → 41313 bytes gzipped (+87 bytes).

## [1.5.5] - 2026-07-20

### Fixed
- **Drawings visible in sub-pane area** — `renderDrawings()` was not clipping to the main chart area, so drawings (trendlines, boxes, text, etc.) rendered across sub-panes (RSI, MACD, Volume). Now clips to `chartBottom` (same clip as the candle buffer copy and overlays).
- **`text` drawing — text overflowed the chart** — long single lines had no wrapping and could exceed the chart width. Now the box width is constrained to the chart area, and `data.maxWidth` wraps long lines at word boundaries (greedy word-break algorithm with character-level fallback for very long words).

### Added — Text drawing options
- `data.showBackground` (boolean, default `true`) — set `false` for transparent background.
- `data.showBorder` (boolean, default `true`) — set `false` for borderless text.
- `data.borderColor` (CSS color, default: `drawing.color`) — independent border color.
- `data.textColor` (CSS color, default: `drawing.color`) — independent text color (e.g. dark border + white text).
- `data.maxWidth` (number, optional) — wrap long lines at word boundaries to fit within this width in pixels. Text height grows to accommodate wrapped lines.
- `data.showAnchorDot` (boolean, default `true`) — set `false` to hide the anchor dot unless the drawing is selected/hovered.

### Added — Label drawing options
- `data.showPrice` (boolean, default `false`) — prepend the formatted anchor price to the label text (e.g. `"42,150.50 — Support"`). Turns the label into a price-pointing annotation.

### Changed
- `DrawingData` interface: 7 new optional fields (showBackground, showBorder, borderColor, textColor, maxWidth, showAnchorDot, showPrice).
- Bundle: 40885 → 41226 bytes gzipped (+341 bytes for the wrap algorithm, clipping, and new option handling).

## [1.5.4] - 2026-07-20

### Fixed — State Persistence

- **`saveState()` now includes drawings and overlays.** Previously, user-drawn annotations (trendlines, boxes, positions) and overlay indicators (SMA, EMA, BB, VWAP, Ichimoku) were not captured in the serialized state — users lost their work on page reload. Now `saveState()` returns `{ ..., drawings: Drawing[], overlays: OverlaySnapshot[] }`.
- **`loadState()` now restores drawings and overlays.** Drawings are restored via direct internal assignment (bypassing `addDrawing()` to avoid O(n) validation + render per drawing). Overlays are reconstructed from `{ id, type, options }` snapshots via the overlay registry. Unknown overlay types are silently skipped — consumers must register custom overlay types before calling `loadState()`.
- **Schema version bumped from 1.0.0 to 1.1.0** (additive — old snapshots still load, with `drawings`/`overlays` defaulting to empty arrays). Version contract documented: major = breaking, minor = additive, patch = no shape change.
- **`migrateSnapshot(state)` helper** — upgrades a snapshot from any 1.x schema version to the current one. Returns a deep-cloned, upgraded copy. Does not mutate the input. Exported from the package.

### Added — Overlay Registry + Reset

- **`chart.registerOverlayType(type, ctor)`** — register a custom overlay type so `saveState()` can serialize it and `loadState()` can reconstruct it. Mirrors the existing `registerDrawingType()` pattern for custom drawing types. Built-in overlays (SMA, EMA, BB, VWAP, Ichimoku) self-register at module load.
- **`chart.resetState(opts?)`** — clears user-added state (drawings + overlays) in a single render call. Preserves options, data, and viewport. Defaults to clearing both; pass `{ drawings: false }` or `{ overlays: false }` to skip one.
- **`OverlaySnapshot` interface** — `{ id: string; type: string; options: Record<string, unknown> }` — the serialized form of an overlay, used by `saveState`/`loadState`.
- **`registerOverlayType` / `getOverlayType`** exported from the package — lets external code register and look up overlay constructors.

### Changed
- `ChartState` interface: `drawings?: Drawing[]` and `overlays?: OverlaySnapshot[]` are now optional fields (backward compatible with 1.0.0 snapshots).
- `Renderer.clearOverlays()` added (internal — used by `resetState` and `loadState`).
- Bundle: 40576 → 40885 bytes gzipped (+309 bytes for the overlay registry, `migrateSnapshot`, `resetState`, `registerOverlayType`, and the extended `saveState`/`loadState`).

## [1.5.3] - 2026-07-20

### Added
- **On-chart indicator labels** — each active sub-pane shows its name + key params (e.g. `RSI(14)`, `MACD(12,26,9)`) in the top-left corner. Overlay indicators (SMA, EMA, BB, VWAP, Ichimoku) show similar labels on the main chart. Canvas-rendered, no DOM overhead.
- **Right-click context menu — indicator toggles** — the existing right-click menu now includes toggle entries for all 8 sub-pane indicators (RSI, MACD, Stochastic, Williams %R, CCI, MFI, ATR, ADX), alongside the existing Volume and Grid toggles.
- **`setIndicatorOptions` API** — `chart.setIndicatorOptions(id, options)` updates a sub-pane or overlay indicator's options at runtime. For sub-panes: merges into `chart.options[id]` and re-renders. For overlays: merges into the overlay's options object in place.
- **`onIndicatorClick` callback** — `chart.onIndicatorClick = (id, type) => { ... }` fires when the user clicks an indicator label. The integrating app can use this to open a custom settings panel (`type` is `'subpane'` or `'overlay'`).

### Changed
- Bundle: 39989 → 40576 bytes gzipped (+587 bytes, +1.5%) for the indicator labels, 8 context menu entries, `setIndicatorOptions` method, and `onIndicatorClick` callback.

## [1.5.2] - 2026-07-20

### Fixed
- **Negative-value sub-pane indicators were clipped** — two bugs in the `ScalePane` base class broke MACD, CCI, and Williams %R:
  - `visibleMin` was computed as `Math.max(getMinVisible(), paneState.offset)` — `paneState.offset` defaults to 0, so `Math.max(-200, 0) = 0`, clipping the entire negative half of the indicator off-screen. Fixed to `getMinVisible() + paneState.offset` (add the pan offset instead of max'ing it). Same fix applied to `renderAxisLabel()`.
  - `formatValue()` only checked `value >= 1000` for the K/M suffix — negative values like `-50000` rendered as `-50000.00` instead of `-50.00K`. Fixed to use `Math.abs(value)` for the threshold check.
- **Williams %R** (range -100..0) never rendered at all — the entire indicator was below the clipped Y-axis minimum of 0. Now renders correctly with the full -100..0 range visible.

## [1.5.1] - 2026-07-20

### Fixed
- `getContext()` now exposes three previously-missing data blocks when `context.exposeData !== false`:
  - **Sub-pane indicator values**: RSI, MACD, Stochastic, etc. now include their computed values for the visible bars (`values: number[]`) and `latestValue`, not just metadata (show, heightPercent, scale, offset).
  - **Drawings**: all drawings (positions, trendlines, boxes, etc.) are now exposed as a flat array with their id, type, color, anchors (time/price/time2/price2), and type-specific data (side, qty, SL/TP, etc.).
  - **Overlays**: all active overlays (SMA, EMA, Bollinger Bands, VWAP, Ichimoku) are now exposed as an object keyed by overlay id, with their type, options, computed values for the visible bars, and `latestValue`. Hidden overlays (`show === false`) are skipped.

## [1.5.0] - 2026-07-20

### Added — Sub-Pane Indicators (8 indicators)
- **RSI sub-pane** — Relative Strength Index (Wilder's smoothing), 0-100 oscillator with overbought/oversold reference lines. Options: `chart.options.rsi` (period, color, overbought, oversold, showLevels, heightPercent).
- **MACD sub-pane** — MACD line + signal line + histogram. Auto-scaled Y-axis symmetric around zero. Options: `chart.options.macd` (fastPeriod, slowPeriod, signalPeriod, macdColor, signalColor, histogramUpColor, histogramDownColor).
- **Stochastic sub-pane** — %K and %D lines, 0-100 range. Supports fast (%K smoothing=1) and slow (smoothing=3) stochastic. Options: `chart.options.stochastic` (kPeriod, dPeriod, smoothK, kColor, dColor, overbought, oversold).
- **Williams %R sub-pane** — -100..0 oscillator. Options: `chart.options.williamsR`.
- **CCI sub-pane** — Commodity Channel Index, around 0, auto-scaled. Options: `chart.options.cci`.
- **MFI sub-pane** — Money Flow Index (uses volume), 0-100. Options: `chart.options.mfi`.
- **ATR sub-pane** — Average True Range, absolute values, auto-scaled. Options: `chart.options.atr`.
- **ADX sub-pane** — ADX + +DI / -DI (Directional Movement System), 3 lines + threshold at 25. Options: `chart.options.adx`.

All sub-pane indicators:
- Extend the existing `ScalePane` base class (inherit zoom/pan, separator drag, grid, axis labels, tooltip, current-value line, LLM context)
- Registered in the `Chart` constructor alongside VolumeSubPane
- Toggle via `chart.setOptions({ rsi: { show: true } })` or `chart.execute({ type: 'setSubPane', id: 'rsi', show: true })`
- Exported from the package (`RSISubPane`, `MACDSubPane`, etc.)

### Added — Overlay Indicators (4 indicators)
- **Overlay stack infrastructure** — `Overlay` interface + `chart.addOverlay(overlay)` / `chart.removeOverlay(id)` / `chart.getOverlays()`. Overlays draw on the main chart on top of candles, sharing the main price scale.
- **SMA overlay** — Simple Moving Average line. `chart.addOverlay(new SMAOverlay({ period: 20, color: '#3b82f6' }))`.
- **EMA overlay** — Exponential Moving Average line. `chart.addOverlay(new EMAOverlay({ period: 12, color: '#f59e0b' }))`.
- **Bollinger Bands overlay** — 3 lines (mid/upper/lower) + filled band region. `chart.addOverlay(new BollingerBandsOverlay({ period: 20, numStdDev: 2 }))`.
- **VWAP overlay** — Volume Weighted Average Price, daily reset by default. `chart.addOverlay(new VWAPOverlay())`.
- **Ichimoku Cloud overlay** — 5 components (Tenkan, Kijun, Senkou A, Senkou B, Chikou) + filled cloud (Kumo). `chart.addOverlay(new IchimokuCloudOverlay())`.
- `LineOverlay` abstract base class for single-line overlays (SMA, EMA, VWAP extend it).
- All overlays exported from the package.

### Added — Indicators Math Utilities
- `Indicators` namespace exported from the package with pure functions:
  - `sma(bars|values, period, field?)` — Simple Moving Average
  - `ema(bars, period, field?)` — Exponential MA (SMA-seeded)
  - `wma(bars, period, field?)` — Weighted MA (linear weights)
  - `rollingStdDev(bars|values, period, field?)` — Rolling population stdev
  - `trueRange(bar, prevClose)` — Single-bar True Range
  - `rsi(bars, period=14)` — RSI (Wilder's smoothing)
  - `macd(bars, 12, 26, 9)` — MACD line + signal + histogram
  - `stochastic(bars, 14, 3, 1)` — %K, %D (configurable slow)
  - `williamsR(bars, period=14)` — Williams %R
  - `cci(bars, period=20)` — Commodity Channel Index
  - `mfi(bars, period=14)` — Money Flow Index
  - `atr(bars, period=14)` — Average True Range
  - `adx(bars, period=14)` — ADX + +DI / -DI
- All functions are pure (no chart dependency), return `number[]` aligned with input bars, NaN where not yet defined.

### Changed
- Bundle: 33851 → 39725 bytes gzipped (+5874 bytes, +17.3%) for the indicators math utils, 8 sub-pane indicators, overlay stack infrastructure, and 4 overlay indicators.
- New exports: `Indicators` (namespace), `RSISubPane`, `MACDSubPane`, `StochasticSubPane`, `WilliamsRSubPane`, `CCISubPane`, `MFISubPane`, `ATRSubPane`, `ADXSubPane`, `Overlay`, `LineOverlay`, `SMAOverlay`, `EMAOverlay`, `BollingerBandsOverlay`, `VWAPOverlay`, `IchimokuCloudOverlay`.

### Backward Compatibility
- All existing options, APIs, and sub-panes unchanged.
- New sub-pane indicators default to `show: false` — no visual change unless explicitly enabled.
- Overlays are opt-in via `chart.addOverlay()` — no visual change unless explicitly added.

## [1.4.1] - 2026-07-20

### Fixed
- **Cursor overwritten by chart's cursor logic** — `DrawingInteraction.onMouseMove()` set the cursor when hovering a drawing handle/body, but returned `false` so `EventManager`'s cursor logic below overwrote it with `'crosshair'` or `'default'`. The user got no visual feedback when hovering a draggable drawing. Fix: `onMouseMove` now returns `true` when a drawing is hovered (consuming the event); new `hoverActive` flag + `clearHover()` method.
- **Hover state not cleared on mouseleave** — `handleMouseLeave` only reset the separator hover state; the drawing hover circle stayed drawn after the cursor left the canvas. Fix: `handleMouseLeave` now calls `drawingInteraction.clearHover()`.
- **Rubber-band preview always drew a line, even for box** — creating a `box` showed a line while dragging, then the box appeared only after the second click. Fix: the preview is now type-aware (`getDrawingPreviewShape()`): `box`/`highlighter` → dashed rectangle, `hline` → horizontal line, `vline` → vertical line, `trendline`/`measure`/`fib`/`position_closed` → line, single-point types → just a dot at p1.
- **`arrow_up` and `arrow_down` rendered with swapped directions** — pre-existing bug from the original `Renderer.renderDrawings()` switch (ported verbatim). In canvas coordinates Y increases downward, so `arrow_up` used `y+8` (point below anchor, looked like down) and `arrow_down` used `y-8` (point above, looked like up). Fix: swapped the y offsets.

### Added
- **OHLC magnet mode for drawing anchors** — new `drawing.magnet` option (default `false`) + `chart.setDrawingMagnet(enabled)` runtime toggle. When on, drawing anchors snap to the nearest Open, High, Low, or Close of the bar under the cursor during both create mode and drag. New `magnetToOHLC(chart, x, y)` helper exported from the package.
- **Crosshair cursor in create mode** — when `chart.isDrawing()` is true, the canvas cursor becomes `crosshair`, signaling placement mode.

### Changed
- `DrawingController` accessed via `(this.chart as any).drawingController` in `EventManager` — replaced with proper `IChart` methods `routeDrawingMouseDown` / `routeDrawingMouseMove` for type-safe access.
- `Renderer.previewTimeToX` — reimplemented to reuse `DataManager.getBarAtTime` (the same binary search `resolveAnchor` uses) instead of an inline duplicate. Bundle shrank by 50 bytes.
- Bundle: 33365 → 33851 bytes gzipped (+486 bytes, +1.5%) for the hover-consume fix, type-aware preview, magnet mode, crosshair cursor, and clean controller routing.

## [1.4.0] - 2026-07-20

### Added — Interactive Drawing System
- **Hit-testing + drag**: all 14 drawing types now respond to mouse interaction. Click on a drawing to select it (blue handle circles appear); drag a handle to resize/move; drag the body of a two-point drawing to move the whole drawing while preserving its shape.
- **Drawing-creation mode** (`chart.beginDrawing(type)` / `chart.cancelDrawing()` / `chart.isDrawing()`): enter a create mode for a drawing type, click on the chart to place the first anchor, move the mouse to see a dashed rubber-band preview, click again to commit. Single-point drawings (hline, vline, arrow, label, text, position, order) commit on the first click; two-point drawings (trendline, box, fib_retracement, measure, highlighter, position_closed) need two clicks.
- **Keyboard handling**: Delete/Backspace removes the selected drawing; Escape cancels an in-progress drag, deselects, or exits create mode.
- **New public API on `Chart`**:
  - `beginDrawing(type)` / `cancelDrawing()` / `isDrawing()` — create mode
  - `selectDrawing(id | null)` / `getSelectedDrawingId()` — selection state
  - `updateDrawing(id, updates)` — patch a drawing in place (used by the drag layer)
  - `getHoveredHandle()` — current hovered handle (drawingId + handleId), for renderer highlight drawing
  - `getDrawingPreview()` — in-progress drawing's preview anchors (p1 + p2Preview), for rubber-band rendering
- **Extended `DrawingRenderer` interface** with two optional methods:
  - `hitTest(x, y, chart, drawing)` — is the cursor over this drawing?
  - `getHandles(chart, drawing)` — what draggable handles does it expose?
  - New `DrawingHandle` interface: `{ id, x, y, cursor }` (id convention: `'p1'`, `'p2'`, `'body'`)
- **New `screenToAnchor(chart, x, y)` helper** — the inverse of `resolveAnchor`. Converts a screen point to chart coordinates (time + price + barIndex). Snaps X to the nearest bar center, maps Y to price via `yToPrice`. Returns null when the cursor is outside the data range.
- **New `DrawingInteraction` dispatcher** (`src/interaction/drawings.ts`) — central module that EventManager delegates to on mousedown/mousemove/mouseup. Routes events to drawings, manages drag state, updates drawing anchors in place, sets the canvas cursor based on the handle under the cursor.
- **New `DrawingController`** (`src/interaction/drawing-controller.ts`) — owns the click-to-create state machine, with per-type default colors and sensible defaults (position/order/position_closed get `side:'long', qty:1`).
- **Handle + selection rendering** in `Renderer.renderDrawings()`: selected drawing's handles drawn as small open circles; hovered handle drawn as a filled circle (uses `#4a9eff`, matching the sub-pane separator hover color).
- **Rubber-band preview** during create mode: dashed line from p1 to the cursor, with filled circles at both anchors.

### Per-Drawing-Type Interaction
| Drawing | Handles | Drag behavior |
|---------|---------|---------------|
| `hline` | 1 body (ns-resize) | Drag to change price |
| `vline` | 1 body (ew-resize) | Drag to change time |
| `arrow_up`/`arrow_down` | 1 body (move) | Drag to move anchor |
| `label` | 1 body (move) | Drag to move anchor |
| `text` | 1 body (move) | Drag to move anchor |
| `position` | 1 body (move) | Drag to move entry |
| `order` | 1 body (ns-resize) | Drag to change price |
| `trendline` | 2 endpoints (p1, p2) | Drag endpoints to resize; drag body to move whole line |
| `box` | 2 corners (p1, p2) | Drag corners to resize; drag body to move whole box |
| `measure` | 2 endpoints (p1, p2) | Drag endpoints; label updates live |
| `fib_retracement` | 2 endpoints (p1, p2) | Drag swing endpoints |
| `highlighter` | 2 edges (p1, p2, ew-resize) | Drag edges to resize time window; drag body to move |
| `position_closed` | 2 endpoints (entry, exit) | Drag either endpoint; realized PnL recomputes |

### Refactor
- `VLineRenderer`, `ArrowRenderer`, `LabelRenderer` updated to use `resolveAnchor()` for consistency with the other renderers (makes them time-anchor-aware, surviving `maxBars` cleanup). Pixel output identical for callers passing `barIndex`.
- `pointToSegmentDistance()` helper added to `TrendlineRenderer`, `MeasureRenderer`, `PositionClosedRenderer` for line hit-testing (perpendicular distance from cursor to line segment).

### Changed
- Bundle: 30401 → 33365 bytes gzipped (+2964 bytes, +9.7%) for the full interaction layer: interface extension, `screenToAnchor`, `DrawingInteraction` dispatcher, `DrawingController`, per-type `hitTest`/`getHandles` for all 14 renderers, handle/selection rendering, rubber-band preview, Delete/Escape keyboard handling.
- `IChart` interface: added `updateDrawing`, `getSelectedDrawingId`, `selectDrawing`, `getHoveredHandle`, `beginDrawing`, `cancelDrawing`, `isDrawing`, `getDrawingPreview`.
- `EventManager` now routes mousedown/mousemove to `DrawingInteraction` first (drawings take priority over chart pan/zoom), then to `DrawingController` (create mode), then falls through to the existing chart pan/zoom logic. All three return early when they consume the event.
- New keyboard listener on `window` for Delete/Escape (ignored when the target is an input/textarea/contentEditable).

### Backward Compatibility
- `addDrawing`/`removeDrawing`/`clearDrawings`/`getDrawings` unchanged.
- Existing programmatic drawings still render and are now also draggable.
- `DrawingRenderer.hitTest` and `DrawingRenderer.getHandles` are optional — custom renderers without them remain display-only.
- The 3 refactored legacy renderers (`VLine`, `Arrow`, `Label`) produce pixel-identical output for callers passing `barIndex`.

## [1.3.0] - 2026-07-19

### Added
- `onCandleClose` callback — fires once per actual candle close (when an incoming bar's timestamp differs from the last bar's, causing a new bar to be appended via `updateLastBar()` or `updateLastBarFast()`). Receives the finalized closed bar with its final O/H/L/C/volume values. Does not fire from `setData()`, `appendBar()`, or `prependData()` (bulk loads are not live closes).
- New `CandleCloseCallback` type exported from the package.
- Wired from constructor options (`onCandleClose`) and assignable as a property on the chart instance.
- `position` drawing type — renders a trading position with live unrealized PnL, optional stop-loss and take-profit lines, and a right-axis label showing side, qty, entry price, and signed PnL. PnL is recomputed every frame (including the high-frequency `updateLastBarFast` path) using `lastBar.close` as the current price. Anchored via `time` (preferred, survives `maxBars` cleanup) or `barIndex`.
- `trendline` drawing type — 2-point straight line between two anchors on the chart. Supports optional `extend` (`'none'`/`'left'`/`'right'`/`'both'`), `lineStyle` (`'solid'`/`'dashed'`/`'dotted'`), `lineWidth`, and an end-point text label. Both anchors resolved via `resolveAnchor` (prefers `time`/`time2` for stability). Works in all scale modes.
- `box` drawing type — 2-point rectangle (opposite corners) for trading ranges, supply/demand zones, and highlight regions. Supports optional `fill` (defaults to 15%-alpha of `color`), `lineStyle`, `lineWidth`, and a top-left corner label. Works in all scale modes.
- `fib_retracement` drawing type — Fibonacci retracement levels (0/23.6/38.2/50/61.8/78.6/100%) between a swing's two anchors. Direction-agnostic (works for uptrend and downtrend swings). Each level is a horizontal line between the anchor X positions with a right-axis `level% price` label. Tier-colored by default (shallow=green, mid=amber, deep=red); optional `data.fill` override and `text` header label.
- `measure` drawing type — 2-point measurement annotation showing price delta, percentage change, and bar count between two anchors. Draws a connector line, endpoint markers, and a two-line label near the second anchor (clamped to the chart area). Color-coded green/red by sign of the price delta.
- `order` drawing type — pending order (limit/stop/stop_limit/market) drawn as a dashed horizontal line at the order price with a right-axis label showing `"SIDE KIND qty @ price"` (e.g. `"BUY LIMIT 0.5 @ 42150.5"`). Complements the `position` drawing — where `position` visualizes a filled trade, `order` visualizes a resting order that hasn't filled yet. Color defaults to side-based (green for buy/long, red for sell/short), overridable via `drawing.color`.
- `text` drawing type — multi-line freeform text annotation. Distinct from the simpler `label` type (single-line, fixed 16px box, centered): `text` accepts `data.lines` (array of strings), sizes the box to content, and anchors at the top-left with auto-flip when near the right edge. Optional `data.textFill` overrides the default 10%-alpha-of-color background. Falls back to the `text` field as a single-line convenience when `data.lines` is not set.
- `highlighter` drawing type — vertical time band spanning the full chart height between two time anchors. Common uses: earnings windows, news event periods, session ranges. Unlike `box`, only the X range (time range) is user-controlled; price/price2 are ignored. Optional `data.fill` (defaults to 20%-alpha of `color`), `lineStyle`, `lineWidth`, and a top-left text label. Draws on top of candles — use low fill alpha (0.05–0.15) for readability.
- `position_closed` drawing type — closed trade with entry + exit markers, a connector line between them, entry/exit dashed lines, and a right-axis label showing side, qty, entry price, exit price, and realized PnL (green for profit, red for loss). Complements the `position` drawing: where `position` shows an open trade with live unrealized PnL, `position_closed` shows a finalized trade with fixed realized PnL computed from the two anchor prices. Useful for trade history visualization.
- Extensible drawing system:
  - `DrawingRenderer` interface — plugin contract for rendering a drawing type (mirrors the `SeriesRenderer` pattern used for series types).
  - `chart.registerDrawingType(type, renderer)` — register custom drawing types without forking the library. Overwriting built-ins is allowed.
  - `resolveAnchor(chart, spec)` helper exported — resolves `{barIndex|time, price}` to screen coordinates. Prefers `time` (survives `maxBars` auto-cleanup) over `barIndex`.
  - New `DrawingData` interface — typed bag for type-specific fields (side, qty, sl, tp, lineWidth, lineStyle, extend, fill, plus `[key: string]: unknown` for custom types).
  - `PositionRenderer` — built-in renderer for the `position` drawing type. Exported from the package.
  - `TrendlineRenderer` — built-in renderer for the `trendline` drawing type. Exported from the package.
  - `BoxRenderer` — built-in renderer for the `box` drawing type. Exported from the package.
  - `FibRetracementRenderer` — built-in renderer for the `fib_retracement` drawing type. Exported from the package.
  - `MeasureRenderer` — built-in renderer for the `measure` drawing type. Exported from the package.
  - `OrderRenderer` — built-in renderer for the `order` drawing type. Exported from the package.
  - `TextRenderer` — built-in renderer for the `text` drawing type. Exported from the package.
  - `HighlighterRenderer` — built-in renderer for the `highlighter` drawing type. Exported from the package.
  - `PositionClosedRenderer` — built-in renderer for the `position_closed` drawing type. Exported from the package.
  - `validateDrawing()` — validates drawings on `addDrawing()`. Lenient on legacy types (no regression for existing callers); strict on `position` (requires `data.side`, `data.qty`, `price`, and an anchor), `order` (requires `data.side`, `data.qty`, `data.kind`, and `price`), and `position_closed` (requires `data.side`, `data.qty`, both `price` and `price2`, and both anchors).
  - Exports: `DrawingRenderer`, `registerDrawingType`, `getDrawingRenderer`, `resolveAnchor`, `ArrowRenderer`, `LabelRenderer`, `HLineRenderer`, `VLineRenderer`, `PositionRenderer`, `TrendlineRenderer`, `BoxRenderer`, `FibRetracementRenderer`, `MeasureRenderer`, `OrderRenderer`, `TextRenderer`, `HighlighterRenderer`, `PositionClosedRenderer`.

### Changed
- `Drawing` interface restructured for extensibility:
  - `type` widens from `'arrow_up' | ... | 'vline'` union to `string` (open for plugin registration).
  - `barIndex` and `price` become optional (vline never needed price; time-based anchoring makes barIndex optional).
  - New optional fields: `time`, `time2`, `barIndex2`, `price2`, `data`.
- `Renderer.renderDrawings()` slimmed from 80-line switch statement to 12-line registry lookup. Unknown drawing types are silently skipped.
- `IChart.dataManager` interface: added `getBarAtTime(timestamp)` (already existed on concrete `DataManager` class; now part of the contract for drawing anchor resolution).
- Color/style helpers (`hexToRgba`, `NAMED_COLORS`) extracted from `Renderer` to `src/utils/style.ts` for reuse by drawing renderers. New helpers: `chartBottomEdge()`, `clampYToChartArea()`.
- Bundle: 26709 → 30401 bytes gzipped (+3692 bytes, +13.8%) for the plugin registry, 4 extracted renderers, anchor helper, validation, shared style utils, and 9 new drawing types.

### Backward Compatibility
- All 5 legacy drawing types (`arrow_up`, `arrow_down`, `label`, `hline`, `vline`) render pixel-identically (verbatim port to per-type renderer classes).
- `addDrawing`/`removeDrawing`/`clearDrawings`/`getDrawings` signatures unchanged.
- Existing callers passing drawings to the 5 legacy types are unaffected — validation is lenient on legacy types (only checks `id`, `type`, `color`).

## [1.2.8] - 2026-06-24

### Fixed
- Separator ns-resize cursor no longer appears near chart/time-axis boundary when no sub-panes are active — cursor now only shows near real separators

## [1.2.7] - 2026-06-24

### Fixed
- Preserve-center resize now correctly captures the OLD viewport's center pixel before width update — the candle the user was viewing stays centered after resize instead of drifting

## [1.2.6] - 2026-06-24

### Fixed
- Preserve-center resize now correctly maintains scroll position when barWidth is scaled — center index is pre-computed before scaling to avoid mixing old/new coordinate systems
- Time axis crosshair label no longer clips at left/right chart edges — clamped to stay within visible chart area
- Sub-pane separator hover no longer triggers when cursor is to the right of the chart area — added upper bound check on mouseX

## [1.2.5] - 2026-06-24

### Fixed
- barWidth scaling now guards against degenerate resize sizes (< 50px) — prevents zoom corruption when containers are detached or transitioning
- Round-trip resize through degenerate sizes (e.g., 300→1→300) no longer permanently clamps barWidth to maxBarSpacing

## [1.2.4] - 2026-06-23

### Fixed
- Buffer height recreation — candles no longer disappear when chart height changes without width change
- Buffer reuse logic now checks both width and height before skipping recreation

### Changed
- Version strings now read dynamically from package.json (single source of truth)
- Updated all documentation and HTML version references to v1.2.4

## [1.2.3] - 2026-06-23

### Fixed
- Candles now scale proportionally when chart is resized, preventing them from appearing cut at chart edges
- barWidth respects minBarSpacing/maxBarSpacing limits during resize

## [1.2.2] - 2026-05-24

### Fixed
- Crosshair now shows projected timestamps in empty chart areas (before first bar, after last bar) using virtual time calculation
- Removed fallback to `Date.now()` when hovering outside data range

### Changed
- Crosshair time extrapolation uses data interval for accurate virtual time projection

## [1.2.1] - 2026-05-19

### Added
- Callback wiring — `onVisibleRangeChange`, `onCrosshairMove`, `onBarClick`, `onScrollLockChange`, `onDataUpdate` now work when passed via `ChartOptions` (previously only worked via property assignment on the chart instance)
- `prependData(bars)` — inserts historical bars at the beginning without shifting the viewport. Use with `onVisibleRangeChange` to implement infinite scroll-to-past-history

### Fixed
- Report that `onVisibleRangeChange` never fired when passed via options constructor parameter — all 5 callbacks now assigned from the options object

### Changed
- Bundle: ~25.4KB gzipped (unchanged — callback wiring + prependData are negligible code)
- Version: 1.2.0 → 1.2.1


## [1.2.0] - 2026-05-19

### Added
- `attribution` option (with `show` toggle) — Axon.Watch brand logo at bottom-left of the chart area
- `src/ui/Attribution.ts` — DOM overlay widget with CSS-only hover-expand animation
- Attribution doc section in `html/docs.html`, `docs/SETTINGS.md`, `docs/API.md`
- SETTINGS entry for attribution in `html/demo.html` settings panel

### Changed
- Bundle: ~25.1KB gzipped → ~25.4KB gzipped (attribution widget)
- Version: 1.1.1 → 1.2.0
- Updated all documentation to reflect v1.2.0 option counts (91 → 94) and bundle size (25.1KB → 25.4KB)
- `html/bench.html`: benchmark upgrade — 5000 → 10000 bars, 100 → 1000 tight-loop iters, 100 → 500 async ticks at 100Hz, p99 reporting, live stat cards, CDN bundle source
- `html/index.html`: stat cards updated (25.1 → 25.4 KB, 91 → 94 options)
- `CONTRIBUTING.md`: docs listing cleaned up, bundle size updated, open-source + commercial contribution note added
- `NOTICE` file added with attribution request and trademark boundaries

## [1.1.1] - 2026-05-16

### Added
- `layout.borderVisible` option (default: false) — controls axis border lines and sub-pane vertical borders
- Sub-pane vertical axis border matching main chart axis border style
- Independent RAF animation loop for latest price marker pulse (works without countdown timer)
- Bottom gap (`bottomGap`) for sub-pane content areas preventing edge-to-edge rendering

### Changed
- Pulse animation eased from linear to ease-out cubic — front-loaded shrinkage, smoother feel
- Pulse duration: 500ms → 800ms with early RAF stop at eased < 0.005
- Market header default font size: 20px → 15px
- Market header, OHLC tooltip, and sub-pane tooltip fonts: bold → regular weight
- `showCountdown` default: `true` → `false`
- `layout.textColor` default: `#aaaaaa` → `#ffffff`
- `series.upColor` default: `#22c55e` → `#10B981`
- `series.downColor` default: `#ef4444` → `#E11D48`
- All docs defaults updated to match source code

### Fixed
- Hollow candle body outline anti-aliasing mismatch with wicks — added half-pixel offset for crisp rendering
- Axis border lines crisp rendering — added half-pixel offset (matches wick technique)
- Sub-pane Y-axis tick Y positions now use `areaTop` instead of hardcoded `subPaneTop + 14` — fixes drift when `topGap ≠ 14`
- ScalePane `renderAxisLabel()` coordinate system now consistent with `render()` gap calculation

## [1.1.0] - 2026-05-14

### Added
- **6 series types**: line, area, bar (OHLC), heiken-ashi, hollow -- runtime-swappable via `series.type`
- **lineColor option** -- fully independent of upColor/downColor (default: #1E90FF). Line/area series only.
- **showMarkers / showLatestPriceMarker / showLatestPriceAnimation** options for line/area series
- **Heiken-Ashi**: single-compute architecture, separate compact HA price label with overlap detection, O(1) updateLast
- **Drawing API**: `addDrawing()`, `removeDrawing()`, `clearDrawings()`, `getDrawings()` -- persistent annotations on overlay canvas
- **Plugin system preparations**: `onDataUpdate` callback, `ScalePane.setData()` for external data injection, `renderDrawings()` in drawViewport
- **onBarClick** and **onVisibleRangeChange** callbacks on IChart interface
- New timeScale options: `showDayOfWeek`, `dateFormat`, `timezone` (IANA)
- New layout option: `borderVisible` (axis border lines)
- New menu option: `items` (ordered item ID array for right-click menu)
- New market option: `fontSize`
- New watermark option: `rotate` (-45 degree diagonal)
- New context block: `exposeData`, `discoverable`, `id` for AI agent integration
- New volume options: `precision`, `minMove`
- New currentPrice sub-options: `show`, `showLine`, `upColor`, `downColor`, `lineStyle`, `textColor`
- Cascading defaults for currentPrice colors (currentPrice -> series -> hardcoded fallback)
- Percentage mode: 0% reference line and label injection

### Changed
- Bundle: ~80KB minified / ~21.8KB gzipped -> ~80KB minified / ~25.4KB gzipped (series types + audit hardening)
- Full codebase audit completed: 22 bugs fixed, 5 intentional behaviors documented
- All `(this.chart as any)` casts eliminated -- 12 occurrences replaced with IChart interface methods
- ScalePane text colors now follow layout.textColor (no more hardcoded #666/#888)
- All axis label X positions unified to LAYOUT.LABEL_OFFSET (15px from edge)
- hexToRgba handles named colors, short hex (#fff), and rgba() strings
- Buffer reuse logic compares actual pixel dimensions (not barWidth)
- Log scale asymmetric clamp fixed (both priceMin/priceMax use 0.01)
- Grid drawing uses chartBottom instead of h-bottomMargin
- Separator highlight only triggers when mouse is over canvas (not settings panel)
- Documentation restructured: public docs in docs/, internal planning in .guide/, hosted pages in html/
- esbuild.config.js maintained for bundling (UMD + ESM)

### Fixed
- Countdown timer crash after chart.destroy() -- RAF callback now checks _destroyed flag
- render() and resize() now guard against use-after-destroy
- loadState() now triggers a render call to paint the restored viewport
- setSubPane execute() command works for sub-panes without top-level options schema key
- B5-B7: Price label Y, HA label Y, and shifted HA label minY all clamped to topMargin
- B8: Negative spareBars on ultra-wide screens fixed with Math.max(0, ...)
- B9: Multi-sub-pane separator drag now iterates all sub-panes (not just first)
- B10: Stale lastTouchDistance on out-of-bounds pinch -- moved assignment outside bounds guard
- HA updateLast() using wrong predecessor index (was reading current bar's old HA instead of previous bar)
- HA first-bar formula corrected: open = (rawOpen + rawClose) / 2, high/low use max/min of HA values
- HA wicks invisible on live candles -- updateLast() now returns true (triggers full renderCandles)
- demo.html restored from git after OUTPUT_TRUNCATED corruption, series entries re-applied

### Technical
- Zero external dependencies
- Apache-2.0 licensed
- tsc --noEmit: 0 errors
- Bundle: ~25.4KB gzipped (under 25KB target)
- Added CSS for crosshair overlay z-index (zIndex: 10) for proper stacking

## [1.0.0] - 2026-05-04

### Added
- Core candlestick rendering engine with dual-canvas architecture
- Smart resize behavior (preserves center or anchors to latest based on autoScroll)
- Crosshair with magnetic snapping, OHLC tooltip, and axis labels
- Real-time updates with updateLastBarFast()
- Streaming support (docs/STREAMING.md)
- Event callbacks (onCrosshairMove, onBarClick, onVisibleRangeChange)
- Query methods (getData, getBar, getBarAtTime, getBars, getBarsInRange)
- Command execution interface (execute() for LLM-driven control)
- Screenshot capture (toDataURL, toBlob)
- State serialization (saveState, loadState)
- LLM integration context (getContext())
- Component APIs (priceScale, timeScale, crosshair)
- Runtime configuration with 73+ options across 11 categories
- Option validation with 76 checks
- WebSocket-ready demo with Binance integration
- Market info header (in-chart top-left label)
- Watermark with auto-scaling and rotation support
- Volume histogram sub-pane with independent Y-axis
- Draggable separator for resizing volume sub-pane
- Volume axis zoom/pan via scroll wheel and drag
- Custom right-click context menu (copy/save chart image)
- Full date crosshair time label option
- Right-click menu toggle option
- Dynamic chart margins (layout.padding)
- Series colors (upColor/downColor) replacing legacy colors block

### Changed
- Price axis width no longer shrinks by 20px tolerance
- Buffer now uses smart sizing with margin bars for smoother panning
- Vertical grid lines extend through sub-pane area
- Crosshair spans full chart height (including sub-pane)
- Separator extends through axis column full width

### Fixed
- Auto-scroll now correctly mapped to behavior.autoScroll
- Right-click no longer triggers chart pan
- Export images now include background, grid, and axes (uses merged canvas)
- Current price line no longer draws diagonally at extreme zoom levels
- getBarAtTime uses binary search (was O(n))
- onVisibleRangeChange no longer fires duplicate callbacks

### Technical
- Bundle size: 17.6KB gzipped (v1.0.0)
- Zero external dependencies
- Apache-2.0 licensed
