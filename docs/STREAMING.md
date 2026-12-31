# Streaming Price Data Guide

Axon Charts works with both pre-aggregated kline data and raw price tick streams — no special "mode" flag needed. The same `updateLastBar()` method handles both.

## How It Works

| Data Type | What You Send | What the Library Does |
|-----------|---------------|-----------------------|
| **Kline / OHLC** | Live candles `{time, open, high, low, close}` | `updateLastBar()` — updates the current candle when the timestamp is unchanged, appends a new candle when the timestamp advances |
| **Raw Tick Stream** | Individual `{price, timestamp}` | You aggregate the current candle in memory; call `updateLastBar()` on every tick and let the library insert the candle exactly once |

`DataManager.updateLastBar()` distinguishes the actual candle lifecycle:

| Incoming timestamp | Outcome | Events |
|---|---|---|
| Empty dataset | `initialized` — first bar inserted | `onDataUpdate` |
| Same as the last bar | `updated` — current candle updated in place | `onDataUpdate` |
| Newer than the last bar | `appended` — new candle added (evicting the oldest at `data.maxBars`) | `onCandleClose(previous)` then `onDataUpdate([bar])` |

**Never call `appendBar()` for a candle that is already managed by `updateLastBar()`.** `updateLastBar()` appends the new candle automatically when the period changes; an extra `appendBar(currentCandle)` duplicates the previous candle (`[100, 100, 200, 200, ...]`).

## Basic Streaming Pattern

```typescript
let currentCandle: Bar | null = null;
const TIMEFRAME_MS = 60000; // 1 minute

function onPriceTick(price: number, timestamp = Date.now(), volume = 0) {
  // Round timestamp to the start of the current candle period
  const candleStart = Math.floor(timestamp / TIMEFRAME_MS) * TIMEFRAME_MS;

  if (!currentCandle || currentCandle.time !== candleStart) {
    // Open a new candle — updateLastBar() appends it automatically
    currentCandle = {
      time: candleStart,
      open: price,
      high: price,
      low: price,
      close: price,
      volume
    };
  } else {
    // Update the live candle
    currentCandle.high = Math.max(currentCandle.high, price);
    currentCandle.low = Math.min(currentCandle.low, price);
    currentCandle.close = price;
    currentCandle.volume = (currentCandle.volume || 0) + volume;
  }

  // Updates the current candle, or appends a new one when the timestamp advances.
  chart.updateLastBar(currentCandle);
}
```

## Performance: `updateLastBarFast()` for High-Frequency Streams

For tick streams with 10+ ticks/second, use `updateLastBarFast()` instead of `updateLastBar()`. It skips axis re-measurement, grid redraw, and full buffer re-render — only the last candle is re-drawn in the offscreen buffer, then composited to screen.

```typescript
// Fast path for every tick during live streaming
chart.updateLastBarFast(currentCandle);
```

**When a new candle period starts**, `updateLastBarFast()` automatically falls back to a full render (including auto-scroll) and delivers the candle-close and data-update callbacks exactly like the standard method. The same-no-extra-append rule applies.

**Periodically call `chart.render()`** to refresh axes/grid/price range, for example every 20 ticks, or once per second:

```typescript
let tickCount = 0;
function onPriceTick(price, timestamp) {
  // ... candle aggregation logic ...
  chart.updateLastBarFast(currentCandle);
  
  if (++tickCount % 20 === 0) {
    chart.render(); // Full render keeps axes/grid in sync
  }
}
```

## Performance Comparison

| Update Method | Operations per Call | Use When |
|--------------|-------------------|----------|
| `updateLastBar()` | Full render: price scale, all candles, grid, axes, current price line, watermark, viewport composition, crosshair | Data frequency < 5 updates/sec, or after candle close |
| `updateLastBarFast()` | Single candle re-draw + viewport composite only (full render on candle rollover) | High-frequency streams (10-1000 ticks/sec) |

## Complete Example

```typescript
const chart = AxonCharts.createChart('#container', {
  layout: { background: '#1a1a1a' },
  timeScale: { barSpacing: 11 }
});

let currentCandle: Bar | null = null;
const TIMEFRAME_MS = 60000;
let tickCount = 0;

const ws = new WebSocket('wss://api.example.com/trades?symbol=BTCUSDT');
ws.onmessage = (event) => {
  const trade = JSON.parse(event.data);
  const timestamp = trade.timestamp || Date.now();
  const price = parseFloat(trade.price);
  const volume = parseFloat(trade.quantity || 0);

  const candleStart = Math.floor(timestamp / TIMEFRAME_MS) * TIMEFRAME_MS;

  if (!currentCandle || currentCandle.time !== candleStart) {
    // New period: opening a fresh candle is enough — updateLastBarFast()
    // appends it automatically when called below.
    currentCandle = {
      time: candleStart,
      open: price,
      high: price,
      low: price,
      close: price,
      volume
    };
  } else {
    currentCandle.high = Math.max(currentCandle.high, price);
    currentCandle.low = Math.min(currentCandle.low, price);
    currentCandle.close = price;
    currentCandle.volume = (currentCandle.volume || 0) + volume;
  }

  // Fast path for every tick (falls back to full render on a new candle)
  chart.updateLastBarFast(currentCandle);

  // Full render every 20 ticks
  if (++tickCount % 20 === 0) {
    chart.render();
  }
};
```

## Callback Timing

Both live update methods deliver the same notifications for a candle transition:

| Operation | `onCandleClose` | `onDataUpdate` | Order |
|---|---|---|---|
| First live bar (empty dataset) | — | once | `onDataUpdate` |
| Same-candle update (standard) | — | once | after the render |
| Same-candle update (fast) | — | once | before the lightweight redraw (plugins can refresh calculations first) |
| Candle rollover (standard or fast) | once per valid transition | once | `onCandleClose(previousFinalized)` → render → `onDataUpdate([bar])` |

`onCandleClose` receives the finalized previous candle; `onDataUpdate` receives the incoming bar. Bulk loads (`setData`, `prependData`) and explicit `appendBar()` never emit `onCandleClose`. At `data.maxBars` capacity, a rollover that evicts the oldest bar still emits both callbacks exactly once.

## Throttling

If the stream exceeds 100 ticks/second, consider throttling `updateLastBarFast()` to every 2-3 ticks:

```typescript
let tickCounter = 0;
ws.onmessage = (event) => {
  // ... candle aggregation ...
  if (++tickCounter % 3 === 0) {
    chart.updateLastBarFast(currentCandle);
  }
};
```

Or use a time-based throttle:

```typescript
let lastUpdate = 0;
ws.onmessage = (event) => {
  // ... candle aggregation ...
  const now = Date.now();
  if (now - lastUpdate > 50) { // max 20 updates/sec
    chart.updateLastBarFast(currentCandle);
    lastUpdate = now;
  }
};
```

## Data requirements

- Bars require finite numeric `time`, `open`, `high`, `low`, `close`; `volume` is optional (absent/`undefined`/`null` allowed; otherwise must be a finite number — numeric strings and non-finite values are rejected).
- Supply bars in ascending, unique timestamp order. The library does not sort, deduplicate, merge overlapping history, or enforce OHLC relationships in this release — those are host responsibilities; strict validation is planned separately.
- Live updates must be chronological: `updateLastBar()` / `updateLastBarFast()` update the current candle when the timestamp matches the last bar and append when any different timestamp arrives. `setData()` expects a complete ordered dataset; `prependData()` expects ordered bars older than the current first bar; `appendBar()` expects a completed bar later than the last bar.
- Market closures, overnight breaks, holidays and data outages in supplied history are preserved (no synthetic candles are inserted). The time axis maps calendar boundaries through actual bar timestamps; long missing-data intervals skip fine-grained calendar enumeration and keep only meaningful day/month/year transitions with a 12px minimum grid spacing, avoiding dense vertical bands and unbounded calendar work in every active pane.
- At `data.maxBars` capacity: following charts preserve the latest candle at the right edge and the configured gap. Historical (non-following) views preserve visible timestamps while those bars remain retained; automatic displacement is clamped at the earliest supported navigation boundary and settles there stably (no contraction/reset cycle; zoom unchanged). Intentional empty-region positions are respected, non-following state is preserved, and `scrollToLatest()` returns to the live edge.

## Initial History Loading

Always load historical kline data before starting the tick stream:

```typescript
// 1. Load history
const response = await fetch('https://api.example.com/klines?symbol=BTCUSDT&interval=1m&limit=300');
const bars = await response.json();
chart.setData(bars);

// 2. Start streaming from the last historical candle
currentCandle = { ...bars[bars.length - 1] };
const ws = new WebSocket('wss://api.example.com/trades?symbol=BTCUSDT');
```

## API Reference

| Method | Purpose | `onCandleClose` | `onDataUpdate` |
|---|---|---|---|
| `chart.setData(bars)` | Replace all data (initial history load) | — | — |
| `chart.prependData(bars)` | Prepend older history without shifting the viewport | — | once with the prepended bars |
| `chart.appendBar(bar)` | Explicitly append an already-completed bar (later timestamp). Triggers auto-scroll. Do **not** use for a candle managed by `updateLastBar()` | — | once with the bar |
| `chart.updateLastBar(bar)` | Standard live update: updates the current candle or appends a new one when its timestamp advances | once per valid rollover | once per accepted update |
| `chart.updateLastBarFast(bar)` | Lightweight live update for high-frequency streams; full render on rollover | once per valid rollover | once per accepted update |
| `chart.render()` | Full re-render including axes, grid, price scale | — | — |
