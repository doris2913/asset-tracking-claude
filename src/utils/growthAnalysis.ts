import { Asset, Currency, Snapshot, StockPrice, StockSplitEvent } from '@/types';
import { getEffectiveValue, toTWD, toUSD } from './calculations';

export interface GrowthBreakdown {
  period: string;
  startDate: string;
  endDate: string;
  startValue: number;
  endValue: number;
  totalGrowth: number;
  newCapital: number;
  investmentReturns: number;
  newCapitalPercentage: number;
  investmentReturnsPercentage: number;
}

const dayOf = (date: string) => date.split('T')[0];

/**
 * Cumulative split ratio for `symbol` for splits dated after `startDate`
 * and on or before `endDate`. Used to express start-of-period shares in
 * end-of-period (post-split) shares, so a split is not mistaken for buying.
 */
export function splitRatioBetween(
  symbol: string | undefined,
  startDate: string,
  endDate: string,
  splitEvents: StockSplitEvent[]
): number {
  if (!symbol) return 1;
  const start = dayOf(startDate);
  const end = dayOf(endDate);
  let ratio = 1;
  for (const event of splitEvents) {
    if (event.symbol !== symbol || !(event.ratio > 0)) continue;
    const d = dayOf(event.date);
    if (d > start && d <= end) ratio *= event.ratio;
  }
  return ratio;
}

/**
 * Pair assets of two snapshots. Snapshots copy the current assets, so the
 * same holding keeps its id; match by id first, then by symbol or name for
 * data whose ids differ between snapshots. Renaming an asset therefore no
 * longer looks like selling one asset and buying another.
 */
export function matchAssets(
  startAssets: Asset[],
  endAssets: Asset[]
): { pairs: [Asset, Asset][]; added: Asset[]; removed: Asset[] } {
  const unmatchedStart = new Map(startAssets.map((a) => [a, true]));
  const byId = new Map(startAssets.map((a) => [a.id, a]));
  const pairs: [Asset, Asset][] = [];
  const pending: Asset[] = [];

  for (const end of endAssets) {
    const start = byId.get(end.id);
    if (start && unmatchedStart.has(start)) {
      pairs.push([start, end]);
      unmatchedStart.delete(start);
    } else {
      pending.push(end);
    }
  }

  const added: Asset[] = [];
  for (const end of pending) {
    const key = end.symbol || end.name;
    let found: Asset | undefined;
    unmatchedStart.forEach((_, start) => {
      if (!found && (start.symbol || start.name) === key) found = start;
    });
    if (found) {
      pairs.push([found, end]);
      unmatchedStart.delete(found);
    } else {
      added.push(end);
    }
  }

  return { pairs, added, removed: Array.from(unmatchedStart.keys()) };
}

// Funds are tracked by units like shares, so they are valued the same way
const isStock = (asset: Asset) =>
  asset.type === 'stock_tw' || asset.type === 'stock_us' || asset.type === 'fund';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Whole days between two YYYY-MM-DD dates (calendar days, no time zone drift). */
export function daysBetween(start: string, end: string): number {
  const [y1, m1, d1] = dayOf(start).split('-').map(Number);
  const [y2, m2, d2] = dayOf(end).split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / MS_PER_DAY);
}

/**
 * Average price paid per share when buying with a fixed amount at each of
 * `prices` (regular fixed-amount investing, 定期定額). With a fixed amount
 * you buy more shares when the price is low, so the average cost per share
 * is the harmonic mean of the prices, slightly below their plain average.
 */
export function fixedAmountAveragePrice(prices: number[]): number | null {
  const valid = prices.filter((p) => Number.isFinite(p) && p > 0);
  if (valid.length === 0) return null;
  return valid.length / valid.reduce((sum, p) => sum + 1 / p, 0);
}

/**
 * Estimated price per share for shares bought or sold between two snapshots.
 *
 * Uses the stored daily prices inside the period when there are enough of
 * them and they agree with the prices implied by the two snapshots;
 * otherwise falls back to the two snapshot prices. Periods that contain a
 * stock split always use the snapshot prices, because stored prices are
 * adjusted for splits and would not match the shares recorded at the time.
 */
export function estimatePurchasePrice(
  startPrice: number,
  endPrice: number,
  startDate: string,
  endDate: string,
  history?: Record<string, number>,
  hasSplit = false
): number {
  const fallback = fixedAmountAveragePrice([startPrice, endPrice]) ?? (startPrice + endPrice) / 2;
  if (!history || hasSplit) return fallback;

  const start = dayOf(startDate);
  const end = dayOf(endDate);
  const inPeriod: number[] = [];
  for (const [date, price] of Object.entries(history)) {
    if (date > start && date <= end) inPeriod.push(price);
  }
  // Need prices spread over the period, not just one or two days
  if (inPeriod.length < 3) return fallback;

  const estimate = fixedAmountAveragePrice(inPeriod);
  if (estimate === null) return fallback;

  // Guard against stored prices in another unit or currency than the
  // snapshot values: they must fall between half and twice the snapshot prices.
  const low = Math.min(startPrice, endPrice) / 2;
  const high = Math.max(startPrice, endPrice) * 2;
  return estimate >= low && estimate <= high ? estimate : fallback;
}

/**
 * Split the change between two snapshots into new capital (money put in or
 * taken out) and investment returns (price, interest and exchange-rate gains).
 *
 * - Liabilities count with a negative sign, so borrowing or repaying a loan
 *   offsets the matching change in cash instead of looking like income.
 * - For assets in the other currency, a change in the exchange rate on the
 *   starting balance is a return, not new capital.
 * - Stock splits recorded in the split log are applied to the starting
 *   shares, so a split is not counted as buying shares.
 * - Bought or sold shares are valued at the fixed-amount average of the
 *   stored daily prices in the period when available (see estimatePurchasePrice).
 * - Cash and T-bills with an expected return (interest rate) set: the interest
 *   expected for the period counts as a return, up to the actual rise in value.
 */
export function analyzeGrowthBetweenSnapshots(
  startSnapshot: Snapshot,
  endSnapshot: Snapshot,
  currency: Currency,
  splitEvents: StockSplitEvent[] = [],
  locale = 'zh-TW',
  stockPrices: Record<string, StockPrice> = {}
): GrowthBreakdown {
  const startValue = currency === 'TWD' ? startSnapshot.totalValueTWD : startSnapshot.totalValueUSD;
  const endValue = currency === 'TWD' ? endSnapshot.totalValueTWD : endSnapshot.totalValueUSD;
  const totalGrowth = endValue - startValue;
  const rs = startSnapshot.exchangeRate;
  const re = endSnapshot.exchangeRate;
  const periodDays = Math.max(daysBetween(startSnapshot.date, endSnapshot.date), 0);

  const conv = (value: number, from: Currency, rate: number) =>
    currency === 'TWD' ? toTWD(value, from, rate) : toUSD(value, from, rate);

  let newCapital = 0;
  let investmentReturns = 0;

  const { pairs, added, removed } = matchAssets(startSnapshot.assets, endSnapshot.assets);

  for (const [start, end] of pairs) {
    const startOrig = getEffectiveValue(start);
    const endOrig = getEffectiveValue(end);
    const startConv = conv(startOrig, start.currency, rs);
    const endConv = conv(endOrig, end.currency, re);
    const valueDiff = endConv - startConv;

    if (isStock(end) && (start.shares || end.shares)) {
      const symbol = end.symbol || start.symbol;
      const ratio = splitRatioBetween(symbol, startSnapshot.date, endSnapshot.date, splitEvents);
      const startShares = (start.shares || 0) * ratio;
      const endShares = end.shares || 0;
      const sharesDiff = endShares - startShares;

      if (Math.abs(sharesDiff) < 1e-9) {
        investmentReturns += valueDiff;
      } else if (startShares > 0 && endShares > 0) {
        const price = estimatePurchasePrice(
          startOrig / startShares,
          endOrig / endShares,
          startSnapshot.date,
          endSnapshot.date,
          symbol ? stockPrices[symbol]?.historicalPrices : undefined,
          ratio !== 1
        );
        const capital = conv(sharesDiff * price, end.currency, (rs + re) / 2);
        newCapital += capital;
        investmentReturns += valueDiff - capital;
      } else {
        // Opened from zero shares or sold everything
        newCapital += valueDiff;
      }
      continue;
    }

    if (start.currency !== end.currency) {
      // Currency of the asset itself was changed: no way to split it, count as capital
      newCapital += valueDiff;
      continue;
    }

    // Cash, T-bills, liabilities and other balances: the change in the
    // asset's own currency is new capital; revaluing the starting balance
    // at the new exchange rate is a return.
    let balanceChange = endOrig - startOrig;
    if (end.type !== 'liability' && (end.expectedReturn ?? 0) > 0 && startOrig > 0 && balanceChange > 0) {
      // Interest earned: expected rate on the starting balance for the
      // period, but never more than the balance actually grew.
      const interest = Math.min(startOrig * ((end.expectedReturn as number) / 100) * (periodDays / 365), balanceChange);
      investmentReturns += conv(interest, end.currency, re);
      balanceChange -= interest;
    }
    newCapital += conv(balanceChange, end.currency, re);
    investmentReturns += conv(startOrig, start.currency, re) - startConv;
  }

  for (const asset of added) newCapital += conv(getEffectiveValue(asset), asset.currency, re);
  for (const asset of removed) newCapital -= conv(getEffectiveValue(asset), asset.currency, rs);

  // Snapshot totals are authoritative; put any rounding or unexplained
  // difference into returns so the two parts add up to the total.
  if (Math.abs(newCapital + investmentReturns - totalGrowth) > 1) {
    investmentReturns = totalGrowth - newCapital;
  }

  // Percentages of the net change (can exceed 100% when one part is negative)
  const absTotalGrowth = Math.abs(totalGrowth);
  let newCapitalPercentage: number;
  let investmentReturnsPercentage: number;
  if (absTotalGrowth > 0) {
    newCapitalPercentage = (newCapital / absTotalGrowth) * 100;
    investmentReturnsPercentage = (investmentReturns / absTotalGrowth) * 100;
    if (totalGrowth < 0) {
      newCapitalPercentage = -newCapitalPercentage;
      investmentReturnsPercentage = -investmentReturnsPercentage;
    }
  } else {
    const absTotal = Math.abs(newCapital) + Math.abs(investmentReturns);
    newCapitalPercentage = absTotal > 0 ? (newCapital / absTotal) * 100 : 0;
    investmentReturnsPercentage = absTotal > 0 ? (investmentReturns / absTotal) * 100 : 0;
  }

  const fmt = (d: string) => new Date(d).toLocaleDateString(locale, { year: 'numeric', month: 'short' });

  return {
    period: `${fmt(startSnapshot.date)} - ${fmt(endSnapshot.date)}`,
    startDate: startSnapshot.date,
    endDate: endSnapshot.date,
    startValue,
    endValue,
    totalGrowth,
    newCapital,
    investmentReturns,
    newCapitalPercentage,
    investmentReturnsPercentage,
  };
}

// ---------------------------------------------------------------------------
// Ranges, years and cumulative totals
// ---------------------------------------------------------------------------

export interface GrowthOptions {
  currency: Currency;
  splitEvents?: StockSplitEvent[];
  stockPrices?: Record<string, StockPrice>;
}

export interface RangeAnalysis {
  startDate: string;          // YYYY-MM-DD, clipped to the snapshots
  endDate: string;
  startValue: number;
  endValue: number;
  totalGrowth: number;
  newCapital: number;         // money put in (negative: taken out)
  investmentReturns: number;  // price, interest and exchange-rate gains
  /** Time-weighted return for the range (0.05 = 5%); null when it can't be measured. */
  returnRate: number | null;
  /** returnRate per year, only for ranges of at least a year. */
  annualizedReturn: number | null;
  /** True when the start or end falls between snapshots and is estimated. */
  estimated: boolean;
  days: number;
}

export interface CumulativePoint {
  date: string;
  value: number;
  newCapital: number;         // cumulative since the first snapshot
  investmentReturns: number;  // cumulative since the first snapshot
}

export interface GrowthTimeline {
  snapshots: Snapshot[];      // sorted by date
  periods: GrowthBreakdown[]; // periods[i] is snapshots[i] -> snapshots[i + 1]
  values: number[];           // snapshot totals in the chosen currency
}

/** Sort snapshots and analyze each pair of consecutive snapshots once. */
export function buildGrowthTimeline(snapshots: Snapshot[], options: GrowthOptions): GrowthTimeline {
  const sorted = [...snapshots].sort((a, b) => dayOf(a.date).localeCompare(dayOf(b.date)));
  const periods: GrowthBreakdown[] = [];
  for (let i = 1; i < sorted.length; i++) {
    periods.push(
      analyzeGrowthBetweenSnapshots(
        sorted[i - 1],
        sorted[i],
        options.currency,
        options.splitEvents || [],
        'zh-TW',
        options.stockPrices || {}
      )
    );
  }
  const values = sorted.map((s) => (options.currency === 'TWD' ? s.totalValueTWD : s.totalValueUSD));
  return { snapshots: sorted, periods, values };
}

/**
 * Money-in vs. returns for any date range, built by adding up the periods
 * between consecutive snapshots (so a holding bought midway keeps its gains,
 * and shares bought each month are valued period by period).
 *
 * A period that only partly overlaps the range is counted in proportion to
 * the days that fall inside it, and the value at the range edge is estimated
 * on a straight line between the two snapshots.
 *
 * The return rate links each period's Modified Dietz return (returns divided
 * by the starting value plus half the money put in), which is a time-weighted
 * return: how much the money grew, whatever the size or timing of deposits.
 */
export function analyzeRange(timeline: GrowthTimeline, from: string, to: string): RangeAnalysis | null {
  const { snapshots, periods, values } = timeline;
  if (snapshots.length < 2) return null;

  const first = dayOf(snapshots[0].date);
  const last = dayOf(snapshots[snapshots.length - 1].date);
  const start = dayOf(from) < first ? first : dayOf(from);
  const end = dayOf(to) > last ? last : dayOf(to);
  if (start >= end) return null;

  let newCapital = 0;
  let investmentReturns = 0;
  let growthFactor = 1;
  let rateKnown = true;
  let startValue: number | null = null;
  let endValue = 0;
  let estimated = false;

  for (let i = 0; i < periods.length; i++) {
    const a = dayOf(snapshots[i].date);
    const b = dayOf(snapshots[i + 1].date);
    const p = periods[i];
    const span = daysBetween(a, b);

    let fStart: number;
    let fEnd: number;
    if (span <= 0) {
      // Two snapshots on the same day: count it when that day is inside the range
      if (!(a > start && a <= end)) continue;
      fStart = 0;
      fEnd = 1;
    } else {
      const s = a > start ? a : start;
      const e = b < end ? b : end;
      if (s >= e) continue;
      fStart = daysBetween(a, s) / span;
      fEnd = daysBetween(a, e) / span;
    }
    const f = fEnd - fStart;
    if (fStart > 0 || fEnd < 1) estimated = true;

    const pieceStart = values[i] + fStart * p.totalGrowth;
    const pieceCapital = f * p.newCapital;
    const pieceReturns = f * p.investmentReturns;
    if (startValue === null) startValue = pieceStart;
    endValue = values[i] + fEnd * p.totalGrowth;

    newCapital += pieceCapital;
    investmentReturns += pieceReturns;

    const base = pieceStart + pieceCapital / 2;
    if (base > 0) {
      growthFactor *= 1 + pieceReturns / base;
    } else if (Math.abs(pieceReturns) > 0.5) {
      rateKnown = false;
    }
  }

  if (startValue === null) return null;

  const days = daysBetween(start, end);
  const returnRate = rateKnown && growthFactor > 0 ? growthFactor - 1 : null;
  const annualizedReturn =
    returnRate !== null && days >= 365 ? Math.pow(1 + returnRate, 365 / days) - 1 : null;

  return {
    startDate: start,
    endDate: end,
    startValue,
    endValue,
    totalGrowth: endValue - startValue,
    newCapital,
    investmentReturns,
    returnRate,
    annualizedReturn,
    estimated,
    days,
  };
}

export interface YearAnalysis extends RangeAnalysis {
  year: number;
  /** True when the snapshots don't cover the whole calendar year. */
  partial: boolean;
}

/** One row per calendar year that the snapshots cover, newest first. */
export function analyzeByYear(timeline: GrowthTimeline): YearAnalysis[] {
  const { snapshots } = timeline;
  if (snapshots.length < 2) return [];
  const firstYear = Number(dayOf(snapshots[0].date).slice(0, 4));
  const lastYear = Number(dayOf(snapshots[snapshots.length - 1].date).slice(0, 4));
  const first = dayOf(snapshots[0].date);
  const last = dayOf(snapshots[snapshots.length - 1].date);

  const rows: YearAnalysis[] = [];
  for (let year = lastYear; year >= firstYear; year--) {
    // Range is from 1 Jan of this year to 1 Jan of the next, so a snapshot
    // taken on 1 Jan closes the previous year.
    const from = `${year}-01-01`;
    const to = `${year + 1}-01-01`;
    const r = analyzeRange(timeline, from, to);
    if (!r) continue;
    rows.push({ ...r, year, partial: first > from || last < to });
  }
  return rows;
}

/** Running totals of money put in and returns since the first snapshot. */
export function cumulativeSeries(timeline: GrowthTimeline): CumulativePoint[] {
  const { snapshots, periods, values } = timeline;
  if (snapshots.length === 0) return [];
  const points: CumulativePoint[] = [
    { date: dayOf(snapshots[0].date), value: values[0], newCapital: 0, investmentReturns: 0 },
  ];
  let capital = 0;
  let returns = 0;
  for (let i = 0; i < periods.length; i++) {
    capital += periods[i].newCapital;
    returns += periods[i].investmentReturns;
    points.push({
      date: dayOf(snapshots[i + 1].date),
      value: values[i + 1],
      newCapital: capital,
      investmentReturns: returns,
    });
  }
  return points;
}
