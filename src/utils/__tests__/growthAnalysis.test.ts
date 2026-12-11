import { describe, expect, it } from 'vitest';
import { Asset, Snapshot, StockSplitEvent } from '@/types';
import { calculateTotalTWD, calculateTotalUSD } from '@/utils/calculations';
import { analyzeGrowthBetweenSnapshots, matchAssets, splitRatioBetween } from '@/utils/growthAnalysis';

const asset = (a: Partial<Asset> & Pick<Asset, 'id' | 'type' | 'value'>): Asset => ({
  name: a.id,
  currency: a.type === 'cash_usd' || a.type === 'stock_us' || a.type === 'us_tbills' ? 'USD' : 'TWD',
  lastUpdated: '2025-01-01',
  ...a,
});

const snap = (date: string, assets: Asset[], exchangeRate = 30): Snapshot => ({
  id: date,
  date,
  assets,
  exchangeRate,
  totalValueTWD: calculateTotalTWD(assets, exchangeRate),
  totalValueUSD: calculateTotalUSD(assets, exchangeRate),
});

const analyze = (a: Snapshot, b: Snapshot, splits: StockSplitEvent[] = []) =>
  analyzeGrowthBetweenSnapshots(a, b, 'TWD', splits);

describe('analyzeGrowthBetweenSnapshots', () => {
  it('counts a cash deposit as new capital', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'bank', type: 'cash_twd', value: 100_000 })]),
      snap('2025-02-01', [asset({ id: 'bank', type: 'cash_twd', value: 130_000 })])
    );
    expect(r.totalGrowth).toBe(30_000);
    expect(r.newCapital).toBe(30_000);
    expect(r.investmentReturns).toBe(0);
  });

  it('counts a stock price rise as a return', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 's', type: 'stock_tw', symbol: '0050.TW', shares: 1000, value: 150_000 })]),
      snap('2025-02-01', [asset({ id: 's', type: 'stock_tw', symbol: '0050.TW', shares: 1000, value: 165_000 })])
    );
    expect(r.newCapital).toBe(0);
    expect(r.investmentReturns).toBe(15_000);
  });

  it('values bought shares at the average price as new capital', () => {
    // 100 -> 110 per share, 1000 -> 1100 shares; avg price 105
    const r = analyze(
      snap('2025-01-01', [asset({ id: 's', type: 'stock_tw', symbol: '2330.TW', shares: 1000, value: 100_000 })]),
      snap('2025-02-01', [asset({ id: 's', type: 'stock_tw', symbol: '2330.TW', shares: 1100, value: 121_000 })])
    );
    expect(r.newCapital).toBeCloseTo(10_500);
    expect(r.investmentReturns).toBeCloseTo(10_500);
  });

  it('does not treat a recorded stock split as buying shares', () => {
    const splits: StockSplitEvent[] = [
      { id: 'x', symbol: 'NVDA', assetName: 'NVDA', date: '2025-01-15', ratio: 10, sharesBefore: 10, sharesAfter: 100 },
    ];
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'n', type: 'stock_us', symbol: 'NVDA', shares: 10, value: 1000 })]),
      snap('2025-02-01', [asset({ id: 'n', type: 'stock_us', symbol: 'NVDA', shares: 100, value: 1100 })]),
      splits
    );
    expect(r.newCapital).toBe(0);
    expect(r.investmentReturns).toBeCloseTo(3000); // (1100 - 1000) USD × 30
  });

  it('ignores splits outside the period', () => {
    const splits: StockSplitEvent[] = [
      { id: 'x', symbol: 'NVDA', assetName: 'NVDA', date: '2024-06-10', ratio: 10, sharesBefore: 1, sharesAfter: 10 },
    ];
    expect(splitRatioBetween('NVDA', '2025-01-01', '2025-02-01', splits)).toBe(1);
    expect(splitRatioBetween('NVDA', '2024-06-01', '2025-02-01', splits)).toBe(10);
    expect(splitRatioBetween('NVDA', '2024-06-10', '2025-02-01', splits)).toBe(1);
  });

  it('treats a new loan and the cash it brings in as no net new capital', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'bank', type: 'cash_twd', value: 100_000 })]),
      snap('2025-02-01', [
        asset({ id: 'bank', type: 'cash_twd', value: 600_000 }),
        asset({ id: 'loan', type: 'liability', value: 500_000 }),
      ])
    );
    expect(r.totalGrowth).toBe(0);
    expect(r.newCapital).toBe(0);
    expect(r.investmentReturns).toBe(0);
  });

  it('treats paying off a loan in full as no net new capital', () => {
    const r = analyze(
      snap('2025-01-01', [
        asset({ id: 'bank', type: 'cash_twd', value: 600_000 }),
        asset({ id: 'loan', type: 'liability', value: 500_000 }),
      ]),
      snap('2025-02-01', [asset({ id: 'bank', type: 'cash_twd', value: 100_000 })])
    );
    expect(r.totalGrowth).toBe(0);
    expect(r.newCapital).toBe(0);
  });

  it('counts the exchange-rate change on USD cash as a return, not new capital', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'usd', type: 'cash_usd', value: 10_000 })], 30),
      snap('2025-02-01', [asset({ id: 'usd', type: 'cash_usd', value: 10_000 })], 32)
    );
    expect(r.totalGrowth).toBe(20_000);
    expect(r.newCapital).toBe(0);
    expect(r.investmentReturns).toBe(20_000);
  });

  it('splits a USD deposit from the exchange-rate gain', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'usd', type: 'cash_usd', value: 10_000 })], 30),
      snap('2025-02-01', [asset({ id: 'usd', type: 'cash_usd', value: 11_000 })], 32)
    );
    expect(r.newCapital).toBe(32_000); // 1000 USD deposited, at the new rate
    expect(r.investmentReturns).toBe(20_000); // 10000 USD × (32 - 30)
    expect(r.newCapital + r.investmentReturns).toBe(r.totalGrowth);
  });

  it('keeps a renamed asset as the same holding', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 's', name: 'Old name', type: 'stock_tw', shares: 1000, value: 100_000 })]),
      snap('2025-02-01', [asset({ id: 's', name: 'New name', type: 'stock_tw', shares: 1000, value: 105_000 })])
    );
    expect(r.newCapital).toBe(0);
    expect(r.investmentReturns).toBe(5000);
  });

  it('always adds up to the total change', () => {
    const r = analyze(
      snap('2025-01-01', [
        asset({ id: 'a', type: 'stock_us', symbol: 'VOO', shares: 10, value: 5000 }),
        asset({ id: 'b', type: 'cash_usd', value: 2000 }),
        asset({ id: 'c', type: 'liability', value: 50_000 }),
      ], 31),
      snap('2025-03-01', [
        asset({ id: 'a', type: 'stock_us', symbol: 'VOO', shares: 12, value: 6300 }),
        asset({ id: 'b', type: 'cash_usd', value: 900 }),
        asset({ id: 'c', type: 'liability', value: 40_000 }),
        asset({ id: 'd', type: 'cash_twd', value: 20_000 }),
      ], 32.5)
    );
    expect(r.newCapital + r.investmentReturns).toBeCloseTo(r.totalGrowth, 6);
  });
});

describe('matchAssets', () => {
  it('matches by id first, then by symbol or name', () => {
    const start = [
      asset({ id: '1', type: 'cash_twd', value: 1, name: 'Bank' }),
      asset({ id: '2', type: 'stock_tw', value: 1, symbol: '0050.TW' }),
      asset({ id: '3', type: 'cash_twd', value: 1, name: 'Gone' }),
    ];
    const end = [
      asset({ id: '1', type: 'cash_twd', value: 1, name: 'Bank (renamed)' }),
      asset({ id: '9', type: 'stock_tw', value: 1, symbol: '0050.TW' }),
      asset({ id: '10', type: 'cash_twd', value: 1, name: 'New' }),
    ];
    const { pairs, added, removed } = matchAssets(start, end);
    expect(pairs.map(([s, e]) => [s.id, e.id])).toEqual([['1', '1'], ['2', '9']]);
    expect(added.map((a) => a.id)).toEqual(['10']);
    expect(removed.map((a) => a.id)).toEqual(['3']);
  });
});
