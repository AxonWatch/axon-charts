# LLM Integration Guide — Axon Charts

This document explains how to use Axon Charts with AI language models. The library is designed from the ground up for LLM-driven usage — every feature is callable with a simple, predictable interface.

---

## How an LLM Interacts with the Chart

There are three interaction modes:

| Mode | Direction | What It Does | Methods |
|------|-----------|-------------|---------|
| **Read** | Chart → LLM | The LLM reads chart state | `getContext()`, `getData()`, `getBars()` |
| **Write** | LLM → Chart | The LLM controls the chart | `execute()`, `setOptions()`, component APIs |
| **React** | Chart → LLM callbacks | The chart notifies the LLM | `onCrosshairMove()`, `onBarClick()` |

---

## 1. Reading Chart State

### getContext() — Structured JSON Export

```typescript
const ctx = chart.getContext();
```

Returns everything an LLM needs to reason about the current chart state:

```javascript
{
  "viewport": {
    "width": 800, "height": 400,
    "visibleRange": {
      "fromIndex": 9, "toIndex": 74,
      "fromTime": 1704067200000, "toTime": 1704153600000
    },
    "priceRange": { "min": 95.50, "max": 115.30 },
    "scales": { "pricePerPixel": 0.025, "timePerBar": 60000, "barWidth": 11 }
  },
  "state": {
    "id": "ax-a1b2c3", "version": "1.8.1", "totalBars": 5000, "isAutoScrolling": true,
    "seriesType": "candlestick",
    "market": { "baseAsset": "BTC", "quoteAsset": "USDT", "timeframe": "1m", "source": "Binance" }
  },
  "visibleBars": [ /* OHLCV bars visible on screen */ ],
  "latestBar": { "time": ..., "open": ..., "high": ..., "low": ..., "close": ..., "volume": ... },
  "subPanes": {
    "volume": { "show": true, "heightPercent": 0.2, "scale": 1, "offset": 0, "latestValue": 18500, "effectiveHeightPercent": 0.23 },
    "rsi": {
      "show": true, "heightPercent": 0.15, "scale": 1, "offset": 0,
      "values": [52.3, 54.1, 56.7, ...],  // RSI values for visible bars (null where not yet defined)
      "latestValue": 56.7
    },
    "macd": {
      "show": true,
      "values": [0.523, 0.518, ...], "latestValue": 0.518,
      "signal": { "values": [0.510, 0.512, ...], "latestValue": 0.512 },
      "histogram": { "values": [0.013, 0.006, ...], "latestValue": 0.006 }
    },
    "stochastic": {
      "show": true,
      "values": [ /* %K values */ ], "latestValue": 71.2,
      "d": { "values": [ /* %D values */ ], "latestValue": 65.4 }
    },
    "adx": {
      "show": true,
      "values": [ /* ADX values */ ], "latestValue": 28.1,
      "plusDI": { "values": [...], "latestValue": 31.2 },
      "minusDI": { "values": [...], "latestValue": 18.4 }
    }
  },
  "subPaneBudget": {                    // sub-pane height constraint (layout)
    "requestedTotal": 0.86,             // Σ configured heights — fraction of the USABLE chart height
    "maxTotal": 0.45,                   // `subPane.maxTotalHeightPercent` ceiling
    "mainChartPercent": 0.55            // candle area share (guaranteed >= 1 - maxTotal)
  },
  // effectiveHeightPercent (per pane) = actual drawn height as a fraction of
  // full chart height AFTER the budget auto-fit; can be < heightPercent when
  // the stack exceeds `subPane.maxTotalHeightPercent` — all panes shrink
  // proportionally, the candle area always keeps at least (1 - maxTotal).
  // Agents: check `subPaneBudget` after enabling indicators — if the pane
  // stack is over budget it was scaled down automatically (no action needed;
  // lowering configured heightPercent values gives panes more relative room).
  "drawings": [
    {
      "id": "pos-1", "type": "position", "color": "#3b82f6",
      "text": null, "time": 1704067200000, "price": 42150.5,
      "time2": null, "price2": null,
      "data": { "side": "long", "qty": 0.5, "sl": 41800, "tp": 43000 }
    },
    {
      "id": "tl-1", "type": "trendline", "color": "#3b82f6",
      "text": "Support", "time": 1704067200000, "price": 42150,
      "time2": 1704153600000, "price2": 42500,
      "data": { "extend": "right", "lineStyle": "dashed" }
    }
  ],
  "overlays": {
    "sma-20": {
      "id": "sma-20", "type": "sma",
      "options": { "period": 20, "color": "#3b82f6" },
      "values": [42150, 42155, 42160, ...],
      "latestValue": 42160
    },
    "bb-20-2": {
      "id": "bb-20-2", "type": "bb",
      "options": { "period": 20, "numStdDev": 2, "color": "#3b82f6" },
      "values": [42150, 42155, ...],       // middle band
      "latestValue": 42155,
      "upper": { "values": [43200, 43150, ...], "latestValue": 43150 },
      "lower": { "values": [41100, 41150, ...], "latestValue": 41150 }
    },
    "supertrend-10-3": {
      "id": "supertrend-10-3", "type": "supertrend",
      "options": { "period": 10, "multiplier": 3 },
      "values": [42100, 42050, ...], "latestValue": 42050,
      "direction": { "values": [1, 1, 1, -1, -1, ...], "latestValue": -1 }
    },
    "ichimoku": {
      "id": "ichimoku", "type": "ichimoku",
      "options": { "tenkanPeriod": 9, "kijunPeriod": 26 },
      "values": [ /* tenkan-sen */ ], "latestValue": 42200,
      "kijun":   { "values": [...], "latestValue": 42150 },
      "senkouA": { "values": [...], "latestValue": 42300 },
      "senkouB": { "values": [...], "latestValue": 41800 },
      "chikou":  { "values": [...], "latestValue": 42050 }
    }
  }
}
```

**Type strings are stable registry names** (`'sma'`, `'ema'`, `'wma'`, `'bb'`, `'vwap'`, `'ichimoku'`, `'donchian'`, `'supertrend'`, `'psar'`) — not minified class names, so they are reliable in production builds.

**What the LLM can determine:**
- All visible OHLC candles with numeric values
- The exact price range shown on screen
- The time window (from/to timestamps)
- Total dataset size vs visible window
- Whether the chart is auto-scrolling
- What visualization mode is active (`state.seriesType`)
- The current (latest) candle with volume
- All active sub-panes with their current scale/offset
- **Sub-pane indicator values** — ALL components (RSI, MACD line + signal + histogram, Stochastic %K + %D, ADX + +DI/−DI, Williams %R, CCI, MFI, ATR, OBV, ROC, AO) for the visible bars + latest value
- **All drawings** (positions, trendlines, boxes, etc.) with their anchors, colors, and type-specific data (side, qty, SL/TP, etc.)
- **All overlay indicators** (SMA, EMA, WMA, Bollinger Bands, VWAP, Ichimoku, Donchian, SuperTrend, Parabolic SAR) with their computed values for the visible bars + latest value — including multi-component overlays (BB upper/lower, Ichimoku all 5 lines, SuperTrend/PSAR trend direction)

**Note:** `context.exposeData` controls whether visible bars, latest bar, sub-panes, drawings, and overlays are returned. When `false` (default), only viewport metadata is returned — reduces token cost for agents that only need spatial reasoning.

### getContext() with `context.derived` — Pre-computed Metrics

Enable `context: { exposeData: true, derived: true }` and `getContext()` adds a **`derived` block**: pre-computed scalars LLMs cannot reliably derive from raw arrays (arithmetic on long number arrays is error-prone), plus visible-window summary statistics. Numbers only — no textual interpretation; the consuming application does bucketing/interpretation.

**Summary mode:** `context: { exposeData: false, derived: true }` returns the derived block as a scalars-only snapshot — windowStats, windowPivots, active-indicator signals, per-pane layout metadata, and the sub-pane budget — with NO bar arrays, drawings, or overlay values. Typical payload ~1.1KB vs ~12.5KB chars for the full dump (~91% smaller). Ideal for cheap polling reads and escalation flows: read the summary first, fetch the full diet only when the scalars show something interesting.

**Object form — per-bar derived fields:** `derived: { perBar: ['returnPct', 'bodyRatio', 'trueRange', ...] }` attaches the named fields INLINE to each `visibleBars[]` entry (the dataset itself is never mutated — a clone is returned). Available fields:

| Field | Formula | Why |
|---|---|---|
| `returnPct` | (close − prevClose) / prevClose × 100 | Normalized per-bar move; null where a dataset-prev is absent |
| `bodyRatio` | (close − open) / (high − low) | −1 (bearish marubozu) ↔ +1 (bullish marubozu), 0 = doji; null on zero range |
| `trueRange` | max(H−L, \|H−prevC\|, \|L−prevC\|) | Per-bar volatility |
| `delta` | close − prevClose | Absolute per-bar change |
| `body` | close − open | Signed candle body |
| `upperWick` / `lowerWick` | high − max(O,C) / min(O,C) − low | Rejection legs |

`perBar: []` is valid (no fields added); `derived: true` (boolean shorthand) never adds per-bar fields. All forms still get the scalars block.

```javascript
{
  "derived": {
    "windowStats": {                       // always present (computed from visibleBars)
      "changePct": 3.2,                    // (lastClose − firstClose) / firstClose × 100
      "changeAbs": 1340.5,
      "high": 43950, "highIndex": 62,      // 0-based index INTO visibleBars
      "low": 41800, "lowIndex": 8,
      "rangePct": 5.1,                     // (high − low) / midpoint × 100
      "volatilityPct": 0.82,               // stdev of per-bar returns × 100
      "avgVolume": 18500,
      "positionInRange": 0.82              // (lastClose − low) / (high − low); 0 = at low, 1 = at high
    },
    "windowPivots": {                      // classic P/R1/R2/S1/S2 math anchored to the
      "p": 42875.0, "r1": 44025.0,         // VISIBLE window itself (no session inference):
      "r2": 45100.0, "s1": 41725.0,        // P = (winHigh + winLow + winOpen) / 3,
      "s2": 40650.0                        // R1 = 2P − winLow, S1 = 2P − winHigh, ...
    },
    "indicators": {                        // only metrics for ACTIVE indicators
      "percentB": 0.82,                    // (close − lower) / (upper − lower); >1 = breakout
      "bandwidth": 0.0498,                 // (upper − lower) / middle; small = squeeze
      "priceVsSMA": 1.24,                  // (close − SMA) / SMA × 100 — per active MA overlay
      "priceVsEMA": 0.97,
      "priceVsVWAP": 1.1,
      "macdHistogramTrend": 1,             // 1 = rising, 0 = flat, −1 = falling
      "macdCrossedSignal": -1,             // +1 = bullish cross, −1 = bearish, 0 = none in last 5 bars
      "rsiDistanceFromMid": 6.7,           // RSI − 50 (signed momentum; you apply thresholds)
      "stochKMinusD": 5.8,                 // %K − %D (cross signal)
      "closeVsATR": 0.35,                  // last bar's move in ATR units
      "donchianPosition": 0.75,            // 0 = at channel low, 1 = at channel high (Donchian active)
      "cloudPosition": 0.909,              // price position within the Ichimoku Kumo (0..1; null at zero-height)
      "cloudColor": 1,                     // 1 = Span A above Span B (bullish cloud), −1 = bearish, 0 = zero-height
      "superTrendTrend": 1,                // 1 = uptrend, −1 = downtrend (SuperTrend active)
      "psarTrend": -1                      // 1 = SAR below price (uptrend), −1 = above (downtrend)
    }
  }
}
```

**Design rules** (why these and not others):
- Normalized ratios over absolute values (`percentB`, not "band distance in USD")
- Window scalars over per-bar fields (token efficiency)
- Computed only for indicators that are active — nothing for inactive indicators
- No textual interpretations, no predictive signals, no hardcoded threshold buckets — expose the number, let the consumer interpret

### getData() / getBars() — Full Data Access

```typescript
const allData = chart.getData();        // Entire dataset (shallow array copy; treat bars read-only)
const last100 = chart.getBars(0, 100);  // Bars 0-99
const range = chart.getBarsInRange(     // Bars between timestamps
  1704067200000, 1704153600000
);
```

### getBarAtTime() — Point Lookup

```typescript
const bar = chart.getBarAtTime(1704067200000);
// { time: 1704067200000, open: 100, high: 105, low: 98, close: 103 }
```

---

## 2. Controlling the Chart

### execute() — Universal Command

The `execute()` method accepts typed action objects. It routes to the correct API internally.

```typescript
// Mode and visibility
chart.execute({ type: 'setPriceScale', mode: 'logarithmic' });
chart.execute({ type: 'setPriceScale', mode: 'percentage' });
chart.execute({ type: 'setCrosshair', mode: 'none' });
chart.execute({ type: 'setReverse', reverse: true });

// Viewport
chart.execute({ type: 'scrollToTime', time: timestamp });
chart.execute({ type: 'fitContent' });
chart.execute({ type: 'viewLatest' });   // show the newest bar WITHOUT re-engaging live-follow
chart.execute({ type: 'zoomIn', factor: 1.5 });
chart.execute({ type: 'setVisibleRange', from: 1704067200000, to: 1704153600000 });

// Sub-panes
chart.execute({ type: 'setSubPane', id: 'volume', show: true });
```

**Supported actions (discriminated union):**

```typescript
type ChartCommand =
  | { type: 'setVisibleRange'; from: number; to: number }
  | { type: 'scrollToTime'; time: number }
  | { type: 'zoomIn'; factor?: number }
  | { type: 'zoomOut'; factor?: number }
  | { type: 'fitContent' }
  | { type: 'viewLatest' }
  | { type: 'setPriceScale'; mode: 'linear' | 'logarithmic' | 'percentage' }
  | { type: 'setCrosshair'; mode: 'normal' | 'magnet' | 'none' }
  | { type: 'setSubPane'; id: string; show: boolean }
  | { type: 'setReverse'; reverse: boolean };
```

**Command semantics — which "go to latest bar" to use:**

| Command / call | Placement | Changes follow state? |
|---|---|---|
| `viewLatest` / `chart.viewLatest()` | latest bar, with the configured `rightOffset` gap | **No** — pure positioning |
| `scrollToLatest()` (direct method) | latest bar, with gap | **Yes** — re-enables live-follow |
| `scrollToTime` | any bar flush at right edge (no gap) | No |

Agents should prefer `viewLatest` for "show me the newest bar" — it never changes the chart's follow behavior.

### Direct API Access

```typescript
chart.priceScale().setMode('percentage');
chart.timeScale().setVisibleRange(from, to);
chart.timeScale().fitContent();
chart.timeScale().scrollToTime(timestamp, 'center');
chart.crosshairAPI().setMode('magnet');
chart.setOptions({ grid: { show: false } });
chart.setOptions({ volume: { show: true, heightPercent: 0.25 } });
chart.setOptions({ series: { type: 'heiken-ashi' } });
chart.setOptions({ series: { type: 'line', lineColor: '#FF6B35', showMarkers: true } });
```

### Drawing API

```typescript
// Add persistent annotations
chart.addDrawing({
  id: 'ann1', type: 'arrow_up',
  barIndex: 42, price: 105.50, color: '#22c55e', text: 'Breakout'
});

chart.addDrawing({
  id: 'sup1', type: 'hline',
  barIndex: 0, price: 95.00, color: '#ef4444'
});

```typescript
// Labeled price lines — the generic hline primitive carries any custom
// level: order fills (VWAP/TWAP), liquidation levels, alerts, etc.
// The library stays semantic-free: the consumer names the level.
chart.addDrawing({
  id: 'vwap', type: 'hline', price: 42310.0, color: '#f59e0b',
  data: { label: 'VWAP/TWAP order', lineStyle: 'dotted' }
});
chart.addDrawing({
  id: 'liq', type: 'hline', price: 41500.0, color: '#E11D48',
  data: { label: 'LIQ', showPrice: true, lineStyle: 'solid' }   // pill: "LIQ · 41,500.0"
});

// Pill alignment (v1.8.0): chart-wide left default, or per-drawing override.
chart.setOptions({ drawing: { pillAlign: 'left' } });
chart.addDrawing({ id: 'liq2', type: 'hline', price: 41500.0, color: '#E11D48',
  data: { label: 'LIQ', showPrice: true, pillAlign: 'right' } });

// Host-controlled levels: lock drawings users must not move (e.g. the entry
// marker of a live position), while order levels stay draggable.
chart.addDrawing({ id: 'pos-locked', type: 'position', time: 1704067200000, price: 42150.5,
  color: '#3b82f6', data: { side: 'long', qty: 0.5, locked: true } });

// Perp-style mark feed: the position pill's live PnL uses this price instead
// of the latest bar close. Refresh it on every mark tick (a stale mark shows
// a stale PnL):
chart.updateDrawing('pos-1', { data: { ...chart.getDrawings().find(d => d.id === 'pos-1').data, markPrice: 42187.25 } });

// Custom pill text on trading drawings too (live PnL still appended on position):
chart.addDrawing({
  id: 'pos1', type: 'position', time: 1704067200000, price: 42150.5, color: '#3b82f6',
  data: { side: 'long', qty: 0.5, sl: 41800, tp: 43000, label: 'CORE LONG' }
});
```

// Remove or clear
chart.removeDrawing('ann1');
chart.clearDrawings();

// Read back
const drawings = chart.getDrawings();
```

---

### How an agent learns the user edited a drawing

Two supported channels (document them to integrators):

1. **Push** — subscribe `chart.onDrawingChange`. Payloads are plain JSON
   snapshots (`drawing`, `before`, `after`, `phase`, `source`) and can be
   forwarded verbatim into an agent turn/tool result. A host that wants an
   agent to observe edits should funnel these into its message queue.
2. **Pull** — `chart.getContext()` already includes the current `drawings`
   array (with anchors, colors, and `data`). After any user edit, the next
   context read reflects the new state; the event is the *notification* that
   tells the agent when to re-read.

`execute()` is the command channel (agent → chart) and deliberately does not
emit events; there is no hidden third channel. Veto semantics let the host
enforce policy before state changes: return `false` on `start`/`move`/`end`
to refuse, and on `delete` to protect host-managed drawings.

**Lifecycle contract (mirror it, don't timeout):** every `start` ends in
exactly one `end` or `cancel`; `delete` is standalone; `destroy()` is silent
(no callbacks during or after teardown). Payloads are cloned and
JSON-serializable; `after` aliases `drawing` for coordinate phases and is
`null` for `delete`.

| Phase | `drawing` holds | `before` holds |
|-------|-----------------|----------------|
| `start` | drag-start state (= `before`) | same |
| `move` | post-move state | drag-start snapshot |
| `end` | final state | drag-start snapshot |
| `cancel` | restored (pre-drag) state | drag-start snapshot |
| `delete` | the drawing about to be removed | same |

---

## 3. Reacting to Chart Events

### Event Callbacks

```typescript
// User moves cursor over chart
chart.onCrosshairMove = ({ time, price, bar }) => {
  console.log(`At cursor: $${price}, bar O=${bar?.open}`);
};

// User clicks on a bar
chart.onBarClick = (bar, index) => {
  console.log(`Clicked bar #${index}: $${bar.close}`);
};

// User pans or zooms — visible range changed
chart.onVisibleRangeChange = ({ fromIndex, toIndex, fromTime, toTime }) => {
  console.log(`Now viewing bars ${fromIndex}-${toIndex}`);
};

// Auto-scroll state changes
chart.onScrollLockChange = (locked) => {
  console.log(locked ? 'Exploring history' : 'Watching live');
};

// Data updated (tick, bar, append)
chart.onDataUpdate = (bars) => {
  console.log(`Received ${bars.length} bar(s)`);
};

// Candle closed — finalized bar (new candle just opened; also fires at maxBars capacity)
chart.onCandleClose = (closedBar) => {
  console.log(`Closed: O=${closedBar.open} H=${closedBar.high} L=${closedBar.low} C=${closedBar.close}`);
};
```

### Practical LLM Integration Pattern

```typescript
// 1. LLM reads the chart
const ctx = JSON.stringify(chart.getContext(), null, 2);

// 2. LLM sends a command
chart.execute({ type: 'scrollToTime', time: 1704067200000 });

// 3. Chart fires events for BOTH user interaction AND programmatic/agent commands:
//    onVisibleRangeChange fires after every viewport-changing execute() command
//    (setVisibleRange, scrollToTime, fitContent, zoomIn, zoomOut, setBarSpacing)
//    — so the agent's own actions loop back into its state view automatically.
//    (v1.7.1; throttled to 1 event/200ms — rapid command bursts report the final range)
chart.onVisibleRangeChange = (range) => {
  const updated = chart.getContext();
  sendToLLM(updated);
};
```

---

## Exported Utilities for LLM Coordinate Reasoning

```typescript
import { Projection } from 'axon-charts';

// Convert a bar index to screen X position
const x = Projection.indexToX(42, chart.state);

// Convert a price to screen Y position
const y = Projection.priceToY(105.50, chart.state);

// Convert screen Y back to price
const price = Projection.yToPrice(y, chart.state);

// Layout constants
import { LAYOUT } from 'axon-charts';
```

---

## Screenshot for Vision LLMs

```typescript
// Get a base64 data URL (merges all canvas layers)
const screenshot = chart.toDataURL();

// Or get a Blob (async)
const blob = await chart.toBlob();

// Send to vision-capable LLM
// The LLM can SEE the chart AND read the structured JSON
// for combined visual + quantitative analysis
```

---

## State Management Across Sessions

```typescript
// Save current chart state (includes all options, data, and viewport)
const state = chart.saveState();

// Later, restore everything
const newChart = createChart('#container');
newChart.loadState(state);
```

The saved state includes: chart options, zoom level, scroll position, all bar data, volume sub-pane settings, and viewport geometry (offsetX, barWidth, priceScale, priceOffset).

---

## Streaming Data for LLM Monitoring

The chart supports high-frequency tick streams for live monitoring:

```typescript
// Fast path for every tick during live streaming
chart.updateLastBarFast(currentCandle);

// Periodically call chart.render() to refresh axes/grid every 20 ticks
```

See [STREAMING.md](./STREAMING.md) for detailed patterns and throttling strategies.

---

## Quick Reference for LLM Prompts

When instructing an LLM to use Axon Charts, include the following summary:

```
You have access to a chart instance. Use these methods:

READ:
  chart.getContext()         → JSON with visible bars, price range, scales
  chart.getData()            → full Bar[] array
  chart.getBars(N, count)    → range of bars
  chart.getBarAtTime(ts)     → single bar by timestamp

CONTROL:
  chart.execute({ type, ... })
    - { type: 'setPriceScale', mode: 'linear'|'logarithmic'|'percentage' }
    - { type: 'setCrosshair', mode: 'normal'|'magnet'|'none' }
    - { type: 'setReverse', reverse: boolean }
    - { type: 'scrollToTime', time: timestamp }
    - { type: 'fitContent' }
    - { type: 'zoomIn', factor?: number }
    - { type: 'zoomOut', factor?: number }
    - { type: 'setVisibleRange', from: number, to: number }
    - { type: 'setSubPane', id: string, show: boolean }

  chart.setOptions({ ... })   → any ChartOptions field
  chart.addDrawing({ ... })   → persistent annotations (arrow, label, hline, vline, position, position_closed, order, trendline, box, fib_retracement, measure, text, highlighter, custom)
                                 interactive edits emit onDrawingChange {phase, drawing, before, after, handle}; hline/order drag price-only, vline time-only
                                 — trading drawings render as right-aligned level pills (position entry/SL/TP + live PnL; order; closed position); hline becomes a labeled price line via data.label/lineStyle/showPrice
  chart.registerDrawingType(type, renderer) → add custom drawing type

  Position drawing example:
    chart.addDrawing({
      id: 'pos-1', type: 'position',
      time: 1704067200000, price: 42150.5, color: '#3b82f6',
      data: { side: 'long', qty: 0.5, sl: 41800, tp: 43000 }
    })
    → renders entry marker, dashed entry line, optional SL/TP lines,
      and a live PnL label on the right axis (updates every tick)

  Closed position example:
    chart.addDrawing({
      id: 'posc-1', type: 'position_closed',
      time: 1704067200000, price: 42150.5,
      time2: 1704153600000, price2: 42850.0,
      color: '#3b82f6', data: { side: 'long', qty: 0.5 }
    })
    → entry + exit markers, connector, realized PnL label (green/red)

  Order drawing example:
    chart.addDrawing({
      id: 'ord-1', type: 'order',
      time: 1704067200000, price: 42150.5,
      data: { side: 'long', qty: 0.5, kind: 'limit' }
    })
    → dashed line at order price + "BUY LIMIT 0.5 @ 42150.5" label

  Trendline example:
    chart.addDrawing({
      id: 'tl-1', type: 'trendline',
      time: ..., price: 42150, time2: ..., price2: 42500,
      color: '#3b82f6', text: 'Support',
      data: { extend: 'right', lineStyle: 'dashed' }
    })
    → 2-point line with optional extend (left/right/both) + end label

  Box example:
    chart.addDrawing({
      id: 'box-1', type: 'box',
      time: ..., price: 42800, time2: ..., price2: 42100,
      color: '#ef4444', text: 'Supply',
      data: { fill: 'rgba(239,68,68,0.12)', lineStyle: 'dashed' }
    })
    → 2-point rectangle (opposite corners) with fill + optional label

  Fib retracement example:
    chart.addDrawing({
      id: 'fib-1', type: 'fib_retracement',
      time: ..., price: 41800, time2: ..., price2: 42900,
      color: '#3b82f6', text: 'Fib Retracement'
    })
    → 7 horizontal levels (0/23.6/38.2/50/61.8/78.6/100%) with
      right-axis price labels; tier-colored green/amber/red

  Measure example:
    chart.addDrawing({
      id: 'meas-1', type: 'measure',
      time: ..., price: 42150, time2: ..., price2: 42850,
      color: '#3b82f6', data: { lineStyle: 'dashed' }
    })
    → connector line + 2-line label: "+700.0 (+1.66%)" / "10 bars"

  Text example:
    chart.addDrawing({
      id: 'note-1', type: 'text',
      time: ..., price: 42800, color: '#f59e0b',
      data: { lines: ['Earnings release', 'Q3 2026'] }
    })
    → multi-line annotation box (richer than 'label')

  Highlighter example:
    chart.addDrawing({
      id: 'hl-1', type: 'highlighter',
      time: ..., time2: ..., color: '#f59e0b', text: 'Earnings Q3',
      data: { fill: 'rgba(245,158,11,0.10)', lineStyle: 'dashed' }
    })
    → vertical band spanning full chart height between two times

REACT:
  chart.onCrosshairMove = fn     → fires on cursor move
  chart.onBarClick = fn          → fires on bar click
  chart.onVisibleRangeChange = fn → fires on pan/zoom, resize, and ALL viewport commands
      (setVisibleRange/scrollToTime/fitContent/zoomIn/zoomOut/setBarSpacing — v1.7.1)
  chart.onDrawingChange = fn     → interactive drawing edits: start/move/end/cancel/delete
                                   (return false to veto; programmatic changes are silent)
                                   Invariant: every start gets exactly one end|cancel; delete is
                                   standalone; destroy() is silent. Payloads are JSON-safe clones
                                   with {phase, drawing, before, after, handle, source:'user'}. 
  chart.onDataUpdate = fn        → fires on data mutation
  chart.onCandleClose = fn       → fires once per valid candle rollover (standard + fast, incl. maxBars capacity)

EXPORT:
  chart.toDataURL()           → base64 PNG screenshot
  chart.toBlob()              → Blob (async)
  chart.saveState()           → full state JSON (options, data, viewport, drawings, overlays)
  chart.loadState(state)      → restore everything (accepts any 1.x schema version)
  chart.resetState(opts?)     → clear drawings + overlays (preserves options/data/viewport)
  migrateSnapshot(oldState)  → upgrade old snapshot to current schema
```

---

## Performance Considerations

- `getContext()` returns a new object on every call — cheap
- `execute()` is a thin routing layer — no overhead
- Event callbacks fire on every relevant interaction — keep handlers lightweight
- `toDataURL()` is the most expensive operation (canvas → base64) — debounce to every 500ms
- `getBars()` returns a new array each call — internal array never exposed
- `updateLastBarFast()` uses a lighter render path than `updateLastBar()` for high-frequency streams
