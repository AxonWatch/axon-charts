import type { Bar } from '../types/index.js';

/**
 * Piecewise-linear mapping between candle array indexes and timestamps.
 *
 * Candle rendering positions bars by array index, while calendar/time-axis
 * boundaries are timestamps. For regular datasets the mapping is linear with
 * the estimated interval. For irregular datasets (missing weekends/holidays,
 * variable-length months, data gaps) mapping through the ACTUAL supplied
 * timestamps keeps calendar grid lines and axis dates aligned with the
 * candles below them and prevents date drift from accumulating.
 *
 * Outside the supplied dataset (virtual history/future regions), the
 * estimated interval is used as the logical spacing.
 */

/** Index → timestamp using actual bar timestamps inside the dataset. */
export function indexToTime(data: Bar[], index: number, interval: number): number {
  const n = data.length;
  if (n === 0) return 0;
  if (index <= 0) return data[0].time + index * interval;
  if (index >= n - 1) return data[n - 1].time + (index - (n - 1)) * interval;
  const i = Math.floor(index);
  const frac = index - i;
  const t0 = data[i].time;
  const t1 = data[i + 1].time;
  const dt = t1 - t0;
  if (!(dt > 0)) return t0;
  return t0 + frac * dt;
}

/** Timestamp → index using binary search on actual bar timestamps. */
export function timeToIndex(data: Bar[], time: number, interval: number): number {
  const n = data.length;
  if (n === 0) return 0;
  if (time <= data[0].time) return (time - data[0].time) / interval;
  if (time >= data[n - 1].time) return (n - 1) + (time - data[n - 1].time) / interval;
  // Largest i with data[i].time <= time; (0 <= i < n-1)
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (data[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = data[lo].time;
  const t1 = data[lo + 1].time;
  const dt = t1 - t0;
  if (!(dt > 0)) return lo;
  return lo + (time - t0) / dt;
}
