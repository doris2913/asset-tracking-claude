// Display-only helpers for the asset growth chart. Nothing here changes stored
// snapshots: callers pass dates in, get back which indices to draw.

export type ChartRange = '1y' | '3y' | 'all';

export const CHART_RANGES: ChartRange[] = ['1y', '3y', 'all'];

// Above this many visible points the chart draws lines only (no dots);
// hovering still shows every value in the tooltip.
export const POINT_DOT_THRESHOLD = 24;

// Same parsing the dashboard uses for snapshot dates ("2024/01/15" or ISO).
export function parseChartDate(dateStr: string): Date {
  return dateStr.includes('/')
    ? new Date(dateStr.replace(/\//g, '-'))
    : new Date(dateStr);
}

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}`;
}

/**
 * Pick which points to draw for a range. `dates` must be sorted oldest → newest.
 * - 1y / 3y: points within that many years of the newest point.
 * - all: one point per calendar month, the last one of each month.
 * Returns indices into `dates`, in order, so every series can be filtered alike.
 */
export function selectChartIndices(dates: string[], range: ChartRange): number[] {
  if (dates.length === 0) return [];
  const times = dates.map((d) => parseChartDate(d));

  if (range === 'all') {
    const indices: number[] = [];
    for (let i = 0; i < times.length; i++) {
      const isLastOfMonth =
        i === times.length - 1 || monthKey(times[i]) !== monthKey(times[i + 1]);
      if (isLastOfMonth) indices.push(i);
    }
    return indices;
  }

  const years = range === '1y' ? 1 : 3;
  const cutoff = new Date(times[times.length - 1]);
  cutoff.setFullYear(cutoff.getFullYear() - years);
  const indices: number[] = [];
  for (let i = 0; i < times.length; i++) {
    if (times[i].getTime() >= cutoff.getTime()) indices.push(i);
  }
  return indices;
}

const STEP_MONTHS = [1, 2, 3, 6, 12, 24, 60, 120];
const MAX_TICKS = 8;
// Space kept between two neighbouring tick labels, in pixels.
export const TICK_LABEL_GAP = 12;

/** First-of-month timestamps within [min, max], every `stepMonths` months (Jan-aligned). */
export function monthTicksForStep(min: number, max: number, stepMonths: number): number[] {
  if (!(max > min)) return [];
  const start = new Date(min);
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  if (cursor.getTime() < min) cursor.setMonth(cursor.getMonth() + 1);
  while (cursor.getMonth() % Math.min(stepMonths, 12) !== 0) {
    cursor.setMonth(cursor.getMonth() + 1);
  }
  if (stepMonths > 12) {
    while (cursor.getFullYear() % (stepMonths / 12) !== 0) {
      cursor.setFullYear(cursor.getFullYear() + 1);
    }
  }
  const ticks: number[] = [];
  while (cursor.getTime() <= max) {
    ticks.push(cursor.getTime());
    cursor.setMonth(cursor.getMonth() + stepMonths);
  }
  return ticks;
}

/** True when no two neighbouring labels overlap on an axis `widthPx` wide. */
export function ticksFit(
  ticks: number[],
  labelWidths: number[],
  min: number,
  max: number,
  widthPx: number,
  gap: number = TICK_LABEL_GAP
): boolean {
  if (!(max > min) || !Number.isFinite(widthPx)) return true;
  const px = (v: number) => ((v - min) / (max - min)) * widthPx;
  for (let i = 0; i + 1 < ticks.length; i++) {
    const space = px(ticks[i + 1]) - px(ticks[i]);
    if (space < (labelWidths[i] + labelWidths[i + 1]) / 2 + gap) return false;
  }
  return true;
}

/**
 * Pick month ticks that fit the axis: the smallest step whose labels don't
 * overlap at `widthPx`, with at most eight labels. `measure` returns a
 * label's drawn width in pixels (the chart's own font in the browser).
 */
export function fitMonthTicks(
  min: number,
  max: number,
  widthPx: number,
  measure: (label: string) => number
): { ticks: number[]; stepMonths: number } {
  if (!(max > min)) return { ticks: [min], stepMonths: 0 };
  for (const step of STEP_MONTHS) {
    const ticks = monthTicksForStep(min, max, step);
    if (ticks.length < 2) continue;
    if (ticks.length > MAX_TICKS) continue;
    const widths = ticks.map((v) => measure(formatTick(v, step)));
    if (ticksFit(ticks, widths, min, max, widthPx)) return { ticks, stepMonths: step };
  }
  // Too short for two month labels (e.g. snapshots a few days apart):
  // label the two ends with full dates, or only the newest if both don't fit.
  const ends = [min, max];
  const widths = ends.map((v) => measure(formatTick(v, 0)));
  if (ticksFit(ends, widths, min, max, widthPx)) return { ticks: ends, stepMonths: 0 };
  return { ticks: [max], stepMonths: 0 };
}

/** Month ticks for a wide axis (about eight labels at most). */
export function monthTicks(min: number, max: number): { ticks: number[]; stepMonths: number } {
  return fitMonthTicks(min, max, Number.POSITIVE_INFINITY, () => 0);
}

export function formatTick(value: number, stepMonths: number): string {
  const d = new Date(value);
  const ym = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (stepMonths >= 12) return String(d.getFullYear());
  if (stepMonths === 0) return `${ym}/${String(d.getDate()).padStart(2, '0')}`;
  return ym;
}
