// One review per calendar year: money saved vs investment return (from the
// growth analysis) and how each asset type's share of the portfolio changed.
import { AssetType, Currency, Snapshot, StockPrice, StockSplitEvent } from '@/types';
import { ALLOCATION_TYPES, snapshotAllocation } from '@/utils/allocationChartConfig';
import { YearAnalysis, analyzeByYear, buildGrowthTimeline } from '@/utils/growthAnalysis';

export interface CategoryShare {
  type: AssetType;
  startValue: number;
  endValue: number;
  /** Share of all assets (liabilities excluded), 0–1; null for liabilities. */
  startShare: number | null;
  endShare: number | null;
}

export interface YearReview {
  year: number;
  analysis: YearAnalysis;
  /** Snapshots the type shares are read from (the actual dates, not estimates). */
  startSnapshotDate: string;
  endSnapshotDate: string;
  categories: CategoryShare[];
  /** First and last snapshot dates inside the snapshots' coverage of the year. */
  coveredFrom: string;
  coveredTo: string;
}

const day = (d: string) => d.split('T')[0];

function shares(snapshot: Snapshot, currency: Currency) {
  const a = snapshotAllocation(snapshot, currency);
  const assetsTotal = ALLOCATION_TYPES.filter((t) => t !== 'liability').reduce((s, t) => s + Math.max(0, a[t]), 0);
  return { values: a, assetsTotal };
}

export function buildYearlyReviews(
  snapshots: Snapshot[],
  options: { currency: Currency; splitEvents?: StockSplitEvent[]; stockPrices?: Record<string, StockPrice> }
): YearReview[] {
  const timeline = buildGrowthTimeline(snapshots, options);
  const sorted = timeline.snapshots;
  return analyzeByYear(timeline).map((analysis) => {
    const yearStart = `${analysis.year}-01-01`;
    const nextStart = `${analysis.year + 1}-01-01`;
    // Start: the last snapshot on or before 1 Jan, else the first one in the year.
    const before = sorted.filter((s) => day(s.date) <= yearStart);
    const start = before.length > 0 ? before[before.length - 1] : sorted.find((s) => day(s.date) > yearStart)!;
    // End: the last snapshot on or before 1 Jan of the next year.
    const upTo = sorted.filter((s) => day(s.date) <= nextStart);
    const end = upTo[upTo.length - 1];

    const s = shares(start, options.currency);
    const e = shares(end, options.currency);
    const categories: CategoryShare[] = ALLOCATION_TYPES.map((type) => ({
      type,
      startValue: s.values[type],
      endValue: e.values[type],
      startShare: type === 'liability' || s.assetsTotal <= 0 ? null : s.values[type] / s.assetsTotal,
      endShare: type === 'liability' || e.assetsTotal <= 0 ? null : e.values[type] / e.assetsTotal,
    })).filter((c) => c.startValue !== 0 || c.endValue !== 0);

    return {
      year: analysis.year,
      analysis,
      startSnapshotDate: day(start.date),
      endSnapshotDate: day(end.date),
      categories,
      coveredFrom: analysis.startDate,
      coveredTo: analysis.endDate,
    };
  });
}
