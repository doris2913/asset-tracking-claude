import { describe, expect, it } from 'vitest';
import { Asset, Snapshot } from '@/types';
import { buildYearlyReviews } from '@/utils/yearlyReview';

function snap(date: string, cash: number, stock: number, loan = 0): Snapshot {
  const assets: Asset[] = [
    { id: 'c', name: 'cash', type: 'cash_twd', currency: 'TWD', value: cash, lastUpdated: '' },
    { id: 's', name: '0050', type: 'stock_tw', currency: 'TWD', symbol: '0050.TW', shares: 1000, value: stock, lastUpdated: '' },
  ];
  if (loan) assets.push({ id: 'l', name: 'loan', type: 'liability', currency: 'TWD', value: loan, lastUpdated: '' });
  const total = cash + stock - loan;
  return { id: date, date, assets, exchangeRate: 32, totalValueTWD: total, totalValueUSD: total / 32 };
}

describe('yearly review', () => {
  // Mid-2024 to end of 2025, saving 10,000 into cash every snapshot.
  const snapshots = [
    snap('2024-07-01', 100_000, 100_000),
    snap('2025-01-01', 110_000, 120_000),
    snap('2025-07-01', 120_000, 130_000, 20_000),
    snap('2026-01-01', 130_000, 170_000, 20_000),
  ];
  const reviews = buildYearlyReviews(snapshots, { currency: 'TWD' });

  it('has one review per year, newest first, and marks partial years', () => {
    expect(reviews.map((r) => r.year)).toEqual([2025, 2024]);
    expect(reviews[0].analysis.partial).toBe(false);
    expect(reviews[1].analysis.partial).toBe(true);
    expect(reviews[1].coveredFrom).toBe('2024-07-01');
  });

  it('splits the year into money saved and investment return', () => {
    const y = reviews[0].analysis;
    expect(y.startValue).toBe(230_000);
    expect(y.endValue).toBe(280_000);
    // Same 1,000 shares rising 120k → 170k is return. Cash +20,000 is saving,
    // and the new 20,000 loan counts against it.
    expect(y.investmentReturns).toBeCloseTo(50_000, 6);
    expect(y.newCapital).toBeCloseTo(0, 6);
  });

  it('reads type shares from the snapshots at the start and end of the year', () => {
    const r = reviews[0];
    expect(r.startSnapshotDate).toBe('2025-01-01');
    expect(r.endSnapshotDate).toBe('2026-01-01');
    const stock = r.categories.find((c) => c.type === 'stock_tw')!;
    expect(stock.startShare).toBeCloseTo(120 / 230, 6);
    expect(stock.endShare).toBeCloseTo(170 / 300, 6);
    const loan = r.categories.find((c) => c.type === 'liability')!;
    expect(loan).toMatchObject({ startValue: 0, endValue: 20_000, startShare: null, endShare: null });
  });

  it('uses the first snapshot in the year when none is on or before 1 Jan', () => {
    expect(reviews[1].startSnapshotDate).toBe('2024-07-01');
    expect(reviews[1].endSnapshotDate).toBe('2025-01-01');
  });
});
