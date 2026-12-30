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

/**
 * Tick positions at the first day of a month, spaced so the axis shows about
 * eight labels at most. Returns timestamps within [min, max].
 */
export function monthTicks(min: number, max: number): { ticks: number[]; stepMonths: number } {
  if (!(max > min)) return { ticks: [min], stepMonths: 1 };
  const start = new Date(min);
  const end = new Date(max);
  const spanMonths =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  const steps = [1, 2, 3, 6, 12, 24, 60];
  const stepMonths = steps.find((s) => spanMonths / s <= 8) ?? 120;

  const ticks: number[] = [];
  // First month start on or after min, aligned to the step (Jan-based).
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
  while (cursor.getTime() <= max) {
    ticks.push(cursor.getTime());
    cursor.setMonth(cursor.getMonth() + stepMonths);
  }
  // Too short for month labels (e.g. two snapshots a few days apart):
  // label the two ends with full dates instead.
  if (ticks.length < 2) return { ticks: [min, max], stepMonths: 0 };
  return { ticks, stepMonths };
}

export function formatTick(value: number, stepMonths: number): string {
  const d = new Date(value);
  const ym = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (stepMonths >= 12) return String(d.getFullYear());
  if (stepMonths === 0) return `${ym}/${String(d.getDate()).padStart(2, '0')}`;
  return ym;
}
