import { PriceFormat } from '../types/index.js';

/**
 * Handles price formatting logic with auto-precision detection
 */
export class PriceFormatter {
  private format: PriceFormat;
  private lastMeasurement: { min: number; max: number; width: number } | null = null;

  constructor(format?: PriceFormat) {
    this.format = format || { type: 'price' };
  }

  /**
   * Format a price value to a string
   */
  public formatPrice(price: number): string {
    if (isNaN(price) || !isFinite(price)) return '0.00';

    if (this.format.type === 'custom' && this.format.formatter) {
      return this.format.formatter(price);
    }

    if (this.format.type === 'volume') {
      return this.formatVolume(price);
    }

    if (this.format.type === 'percent') {
      return price.toFixed(2) + '%';
    }

    // Default 'price' format
    const precision = this.getPrecision();
    return price.toFixed(precision);
  }

  /**
   * Determine decimal precision based on options or auto-detection
   */
  public getPrecision(): number {
    // 1. Manual precision takes priority
    if (this.format.precision !== undefined) {
      return this.format.precision;
    }

    // 2. Derive from minMove (e.g. 0.001 -> 3)
    if (this.format.minMove !== undefined) {
      return this.getPrecisionFromMinMove(this.format.minMove);
    }

    // 3. Fallback: No settings provided, use dynamic auto-detection
    return 2; // Standard default
  }

  /**
   * Auto-detect required width for the price axis
   * Measures a 'worst case' price string using the current font
   */
  public measureRequiredWidth(ctx: CanvasRenderingContext2D, minPrice: number, maxPrice: number): number {
    if (isNaN(minPrice) || isNaN(maxPrice)) return 60;

    // Check Cache: Only recalculate if price range changed significantly (>5%)
    if (this.lastMeasurement) {
      const rangeChanged = Math.abs(minPrice - this.lastMeasurement.min) > (minPrice * 0.05) ||
                          Math.abs(maxPrice - this.lastMeasurement.max) > (maxPrice * 0.05);
      if (!rangeChanged) {
        return this.lastMeasurement.width;
      }
    }
    
    // Create 'worst case' strings (longest possible)
    const longPrice = Math.max(Math.abs(minPrice), Math.abs(maxPrice));
    const testString = this.formatPrice(longPrice);

    // Measure and add padding
    const metrics = ctx.measureText(testString);
    const padding = 20;

    // Snap to 5px increments to avoid jitter
    const width = Math.ceil((metrics.width + padding) / 5) * 5;

    // Cache result
    this.lastMeasurement = { min: minPrice, max: maxPrice, width };
    return width;
  }

  /**
   * Invalidate the measurement cache.
   * Call when data is replaced (symbol switch) so re-measurement uses fresh prices.
   */
  public resetMeasurement(): void {
    this.lastMeasurement = null;
  }

  private getPrecisionFromMinMove(minMove: number): number {
    const s = minMove.toString();
    if (s.indexOf('.') === -1) return 0;
    return s.split('.')[1].length;
  }

  /**
   * Format a date for display with timezone and pattern support.
   * @param ts - Timestamp in milliseconds
   * @param timezone - IANA timezone (undefined = browser local)
   * @param dateFormat - Pattern string with tokens (yyyy, yy, MMM, MM, dd)
   * @param showDayOfWeek - Whether to prefix with weekday abbreviation
   */
  /**
   * Check if a timezone string is valid for use with Intl.DateTimeFormat.
   * Returns false for invalid IANA names without throwing.
   */
  private static validTimezoneCache = new Map<string, boolean>();

  static isValidTimezone(tz?: string): boolean {
    if (!tz) return false;
    const cached = PriceFormatter.validTimezoneCache.get(tz);
    if (cached !== undefined) return cached;
    let valid = true;
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
    } catch {
      valid = false;
    }
    if (PriceFormatter.validTimezoneCache.size > 64) PriceFormatter.validTimezoneCache.clear();
    PriceFormatter.validTimezoneCache.set(tz, valid);
    return valid;
  }

  private static dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
  private static monthFormatterCache = new Map<string, Intl.DateTimeFormat>();

  static formatDate(ts: number, timezone?: string, dateFormat?: string, showDayOfWeek?: boolean): string {
    const date = new Date(ts);
    let year: string, monthShort: string, monthNum: string = '', day: string, weekday: string;

    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    if (tz) {
      // Cache formatters per timezone — avoids creating Intl objects on every label draw
      const dateKey = `date-${timezone}`;
      let dateFormatter = PriceFormatter.dateFormatterCache.get(dateKey);
      if (!dateFormatter) {
        dateFormatter = new Intl.DateTimeFormat('en', {
          timeZone: tz, year: 'numeric', month: 'short', day: 'numeric', weekday: 'short'
        });
        PriceFormatter.dateFormatterCache.set(dateKey, dateFormatter);
      }
      const parts = dateFormatter.formatToParts(date);
      const map: Record<string, string> = {};
      for (const p of parts) map[p.type] = p.value;
      year = map.year;
      monthShort = map.month;
      day = map.day;
      weekday = map.weekday;
      // Get numeric month as well (for MM token)
      const monthKey = `month-${timezone}`;
      let monthFormatter = PriceFormatter.monthFormatterCache.get(monthKey);
      if (!monthFormatter) {
        monthFormatter = new Intl.DateTimeFormat('en', { timeZone: tz, month: '2-digit' });
        PriceFormatter.monthFormatterCache.set(monthKey, monthFormatter);
      }
      const numParts = monthFormatter.formatToParts(date);
      for (const p of numParts) if (p.type === 'month') monthNum = p.value;
    } else {
      year = date.getFullYear().toString();
      monthShort = date.toLocaleDateString('en', { month: 'short' });
      monthNum = (date.getMonth() + 1).toString();
      day = date.getDate().toString();
      weekday = date.toLocaleDateString('en', { weekday: 'short' });
    }

    let prefix = '';
    if (showDayOfWeek !== false) {
      prefix = weekday + ' ';
    }

    const fmt = dateFormat || 'MMM dd, yyyy';
    let result = prefix + fmt;
    result = result.replace('yyyy', year);
    result = result.replace('yy', year.slice(-2));
    result = result.replace('MMM', monthShort);
    result = result.replace('MM', monthNum.padStart(2, '0'));
    result = result.replace('dd', day.padStart(2, '0'));
    return result;
  }

  /**
   * Smart percentage formatting with adaptive display.
   *
   * - < 10,000% : standard percentage with Intl.NumberFormat commas
   *   - < 10% : 2 decimal places (±2.45%, +8.2%)
   *   - ≥ 10% : 0 decimal places (±8,450%)
   * - ≥ 10,000% : multiplier format for extreme moves (±805.0×, -305.2×)
   */
  static formatPercentage(value: number): string {
    if (!isFinite(value)) return '—';
    const abs = Math.abs(value);

    if (abs >= 10000) {
      // Extreme moves → × multiplier (e.g. +805.0×, -305.2×)
      // value/100 carries the negative sign — prefix is cosmetic for positive (non-zero) only
      return (value > 0 ? '+' : '') + (value / 100).toFixed(1) + '×';
    }

    // Standard: Intl.NumberFormat with commas (e.g. +2.45%, -9.09%, +8,450%)
    // Math.abs strips the sign — must re-add explicitly; 0.00% has no prefix
    const prefix = value > 0 ? '+' : (value < 0 ? '-' : '');
    const formatted = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: abs < 10 ? 2 : 0,
      maximumFractionDigits: abs < 10 ? 2 : 0
    }).format(abs);
    return prefix + formatted + '%';
  }

  private static dateFormatCache = new Map<string, Intl.DateTimeFormat>();

  private static wallPartsCache = new Map<string, Intl.DateTimeFormat>();
  private static monthShortCache = new Map<string, Intl.DateTimeFormat>();
  private static dayNumCache = new Map<string, Intl.DateTimeFormat>();

  /**
   * Wall-clock parts (local to `timezone`, browser-local when undefined)
   * for an instant. Cached formatter per timezone.
   */
  static getWallParts(ts: number, timezone?: string): {
    year: number; month: number; day: number; hour: number; minute: number; second: number;
  } {
    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    if (!tz) {
      const d = new Date(ts);
      return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() };
    }
    let fmt = PriceFormatter.wallPartsCache.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
      });
      PriceFormatter.wallPartsCache.set(tz, fmt);
    }
    const map: Record<string, string> = {};
    for (const p of fmt.formatToParts(new Date(ts))) map[p.type] = p.value;
    return {
      year: +map.year, month: +map.month, day: +map.day,
      hour: +map.hour, minute: +map.minute, second: +map.second
    };
  }

  /**
   * Epoch-ms of local 00:00 (midnight) of a calendar date in `timezone`.
   *
   * Uses structured calendar components and resolves the timezone offset at
   * the boundary itself (iterative, DST-safe) instead of assuming UTC
   * midnight equals local midnight or that offsets are constant during a day.
   * If local midnight is skipped by a DST transition, returns the first valid
   * instant of that local calendar date.
   */
  static zonedDateStartMs(year: number, month: number, day: number, timezone?: string): number {
    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    if (!tz) return new Date(year, month - 1, day).getTime();
    const targetWall = Date.UTC(year, month - 1, day, 0, 0, 0);
    // Iterate offset estimate: at most a couple of passes for DST boundaries.
    let probe = Date.UTC(year, month - 1, day, 12, 0, 0);
    for (let i = 0; i < 4; i++) {
      const p = PriceFormatter.getWallParts(probe, tz);
      const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - probe;
      const candidate = targetWall - offset;
      const q = PriceFormatter.getWallParts(candidate, tz);
      const qWall = Date.UTC(q.year, q.month - 1, q.day, q.hour, q.minute, q.second);
      const delta = targetWall - qWall;
      if (delta === 0) return candidate;
      probe = candidate + delta;
    }
    // Fallback for unusual zones where midnight is skipped/ambiguous:
    // find the first instant whose local calendar date is the target date.
    const start = targetWall - 18 * 3600000;
    const end = targetWall + 18 * 3600000;
    let firstHour = null;
    for (let t = start; t <= end; t += 3600000) {
      const p = PriceFormatter.getWallParts(t, tz);
      if (p.year === year && p.month === month && p.day === day) { firstHour = t; break; }
    }
    if (firstHour !== null) {
      for (let t = firstHour - 3600000; t <= firstHour; t += 60000) {
        const p = PriceFormatter.getWallParts(t, tz);
        if (p.year === year && p.month === month && p.day === day) return t;
      }
      return firstHour;
    }
    return targetWall;
  }

  /**
   * Epoch-ms of local 00:00 (midnight) of the calendar day containing `ts`,
   * in `timezone` (browser-local when undefined). Used to snap time-axis
   * boundaries to calendar days.
   */
  static zonedDayStartMs(ts: number, timezone?: string): number {
    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    if (!tz) {
      const d = new Date(ts);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    }
    const p = PriceFormatter.getWallParts(ts, tz);
    return PriceFormatter.zonedDateStartMs(p.year, p.month, p.day, tz);
  }

  /**
   * Canonical calendar month identity ('yyyy-mm', 1-based month, zero-padded)
   * of an instant in `timezone`. Locale-independent: never derived from a
   * locale-formatted date string.
   */
  static getZonedMonthKey(ts: number, timezone?: string): string {
    const p = PriceFormatter.getWallParts(ts, timezone);
    return `${p.year}-${String(p.month).padStart(2, '0')}`;
  }

  /** Calendar year of an instant in `timezone`, as a string. */
  static getZonedYear(ts: number, timezone?: string): string {
    const p = PriceFormatter.getWallParts(ts, timezone);
    return `${p.year}`;
  }

  /** Short month name ('Jan'..'Dec') of an instant in `timezone`. */
  static formatMonthShort(ts: number, timezone?: string): string {
    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    const d = new Date(ts);
    if (!tz) return d.toLocaleDateString('en', { month: 'short' });
    let fmt = PriceFormatter.monthShortCache.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en', { timeZone: tz, month: 'short' });
      PriceFormatter.monthShortCache.set(tz, fmt);
    }
    return fmt.format(d);
  }

  /** Day-of-month number ('05') of an instant in `timezone`. */
  static formatDayNumber(ts: number, timezone?: string): string {
    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    const d = new Date(ts);
    if (!tz) return String(d.getDate()).padStart(2, '0');
    let fmt = PriceFormatter.dayNumCache.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en', { timeZone: tz, day: '2-digit' });
      PriceFormatter.dayNumCache.set(tz, fmt);
    }
    return fmt.format(d);
  }

  static isDifferentDay(ts1: number, ts2: number, timezone?: string): boolean {
    const d1 = new Date(ts1);
    const d2 = new Date(ts2);
    const tz = PriceFormatter.isValidTimezone(timezone) ? timezone : undefined;
    if (tz) {
      // Cache the formatter per timezone — avoids creating Intl objects on every call
      const cacheKey = `diff-${timezone}`;
      let formatter = PriceFormatter.dateFormatCache.get(cacheKey);
      if (!formatter) {
        const opts: Intl.DateTimeFormatOptions = { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' };
        formatter = new Intl.DateTimeFormat('en', opts);
        PriceFormatter.dateFormatCache.set(cacheKey, formatter);
      }
      const f1 = formatter.format(d1);
      const f2 = formatter.format(d2);
      return f1 !== f2;
    }
    return d1.getDate() !== d2.getDate() || d1.getMonth() !== d2.getMonth() || d1.getFullYear() !== d2.getFullYear();
  }

  private formatVolume(price: number): string {
    if (price >= 1000000) return (price / 1000000).toFixed(2) + 'M';
    if (price >= 1000) return (price / 1000).toFixed(2) + 'K';
    return price.toFixed(0);
  }
}
