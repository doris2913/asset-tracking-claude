import { Asset, Currency, Snapshot, StockSplitEvent } from '@/types';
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

const isStock = (asset: Asset) => asset.type === 'stock_tw' || asset.type === 'stock_us';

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
 */
export function analyzeGrowthBetweenSnapshots(
  startSnapshot: Snapshot,
  endSnapshot: Snapshot,
  currency: Currency,
  splitEvents: StockSplitEvent[] = [],
  locale = 'zh-TW'
): GrowthBreakdown {
  const startValue = currency === 'TWD' ? startSnapshot.totalValueTWD : startSnapshot.totalValueUSD;
  const endValue = currency === 'TWD' ? endSnapshot.totalValueTWD : endSnapshot.totalValueUSD;
  const totalGrowth = endValue - startValue;
  const rs = startSnapshot.exchangeRate;
  const re = endSnapshot.exchangeRate;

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
      const ratio = splitRatioBetween(end.symbol || start.symbol, startSnapshot.date, endSnapshot.date, splitEvents);
      const startShares = (start.shares || 0) * ratio;
      const endShares = end.shares || 0;
      const sharesDiff = endShares - startShares;

      if (Math.abs(sharesDiff) < 1e-9) {
        investmentReturns += valueDiff;
      } else if (startShares > 0 && endShares > 0) {
        // Value the bought/sold shares at the average of the start and end
        // price per share (a fair estimate for regular monthly buying).
        const avgPrice = (startOrig / startShares + endOrig / endShares) / 2;
        const capital = conv(sharesDiff * avgPrice, end.currency, (rs + re) / 2);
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
    newCapital += conv(endOrig - startOrig, end.currency, re);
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
