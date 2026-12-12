import { describe, expect, it } from 'vitest';
import { Asset, Snapshot, StockPrice, StockSplitEvent } from '@/types';
import { calculateTotalTWD, calculateTotalUSD } from '@/utils/calculations';
import {
  analyzeByYear,
  analyzeGrowthBetweenSnapshots,
  analyzeRange,
  buildGrowthTimeline,
  cumulativeSeries,
  daysBetween,
  estimatePurchasePrice,
  fixedAmountAveragePrice,
  matchAssets,
  splitRatioBetween,
} from '@/utils/growthAnalysis';
import { mergeStockPrices } from '@/utils/stockHistory';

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
  it('treats fund units like shares: a fixed-amount purchase is capital, the NAV rise is return', () => {
    // NAV 20 -> 22, units 1000 -> 1100; units bought valued at 2·20·22/42
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'f', type: 'fund', fundCode: 'AL15', shares: 1000, nav: 20, value: 20_000 })]),
      snap('2025-02-01', [asset({ id: 'f', type: 'fund', fundCode: 'AL15', shares: 1100, nav: 22, value: 24_200 })])
    );
    const price = (2 * 20 * 22) / 42;
    expect(r.totalGrowth).toBe(4_200);
    expect(r.newCapital).toBeCloseTo(100 * price, 6);
    expect(r.investmentReturns).toBeCloseTo(4_200 - 100 * price, 6);
  });

  it('counts a fund NAV rise with no new units as a return', () => {
    const r = analyze(
      snap('2025-01-01', [asset({ id: 'f', type: 'fund', shares: 500, value: 10_000 })]),
      snap('2025-02-01', [asset({ id: 'f', type: 'fund', shares: 500, value: 10_500 })])
    );
    expect(r.newCapital).toBe(0);
    expect(r.investmentReturns).toBe(500);
  });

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

  it('values bought shares at the fixed-amount average of the two prices', () => {
    // 100 -> 110 per share, 1000 -> 1100 shares; fixed-amount average 2·100·110/210
    const r = analyze(
      snap('2025-01-01', [asset({ id: 's', type: 'stock_tw', symbol: '2330.TW', shares: 1000, value: 100_000 })]),
      snap('2025-02-01', [asset({ id: 's', type: 'stock_tw', symbol: '2330.TW', shares: 1100, value: 121_000 })])
    );
    const price = (2 * 100 * 110) / 210;
    expect(r.newCapital).toBeCloseTo(100 * price);
    expect(r.newCapital + r.investmentReturns).toBeCloseTo(21_000);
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

// A fund bought with NT$10,000 every month whose price rises 100 -> 120 -> 150
const dca = (date: string, shares: number, price: number, cash = 50_000) =>
  snap(date, [
    asset({ id: 'bank', type: 'cash_twd', value: cash }),
    asset({ id: 'etf', type: 'stock_tw', symbol: '0050.TW', shares, value: shares * price }),
  ]);

describe('stored daily prices', () => {
  it('uses the harmonic mean for fixed-amount buying', () => {
    expect(fixedAmountAveragePrice([100, 200])).toBeCloseTo(133.333, 2);
    expect(fixedAmountAveragePrice([])).toBeNull();
  });

  it('uses daily prices inside the period when they agree with the snapshots', () => {
    const history = { '2025-01-01': 50, '2025-01-10': 100, '2025-01-20': 100, '2025-01-31': 100, '2025-02-05': 300 };
    expect(estimatePurchasePrice(90, 110, '2025-01-01', '2025-01-31', history)).toBeCloseTo(100);
  });

  it('falls back to the snapshot prices when daily prices look wrong or a split happened', () => {
    const history = { '2025-01-10': 1000, '2025-01-20': 1000, '2025-01-30': 1000 };
    const fallback = (2 * 90 * 110) / 200;
    expect(estimatePurchasePrice(90, 110, '2025-01-01', '2025-01-31', history)).toBeCloseTo(fallback);
    const ok = { '2025-01-10': 100, '2025-01-20': 100, '2025-01-30': 100 };
    expect(estimatePurchasePrice(90, 110, '2025-01-01', '2025-01-31', ok, true)).toBeCloseTo(fallback);
    expect(estimatePurchasePrice(90, 110, '2025-01-01', '2025-01-31', { '2025-01-10': 100 })).toBeCloseTo(fallback);
  });

  it('values bought shares with stored prices in the snapshot analysis', () => {
    const history: Record<string, number> = {};
    for (let d = 2; d <= 31; d++) history[`2025-01-${String(d).padStart(2, '0')}`] = 100;
    const prices: Record<string, StockPrice> = {
      '0050.TW': { symbol: '0050.TW', currentPrice: 120, movingAvg3M: 0, movingAvg1Y: 0, currency: 'TWD', lastUpdated: '', historicalPrices: history },
    };
    const r = analyzeGrowthBetweenSnapshots(dca('2025-01-01', 100, 100), dca('2025-01-31', 200, 120), 'TWD', [], 'zh-TW', prices);
    expect(r.newCapital).toBeCloseTo(10_000); // 100 shares at 100
    expect(r.investmentReturns).toBeCloseTo(4_000);
  });

  it('keeps older daily prices when new prices are fetched', () => {
    const base = { symbol: 'X', currentPrice: 1, movingAvg3M: 1, movingAvg1Y: 1, currency: 'TWD' as const, lastUpdated: '' };
    const merged = mergeStockPrices(
      { X: { ...base, historicalPrices: { '2020-01-01': 5, '2025-01-01': 9 } } },
      { X: { ...base, currentPrice: 2, historicalPrices: { '2025-01-01': 10, '2025-01-02': 11 } } }
    );
    expect(merged.X.currentPrice).toBe(2);
    expect(merged.X.historicalPrices).toEqual({ '2020-01-01': 5, '2025-01-01': 10, '2025-01-02': 11 });
  });
});

describe('interest on cash and T-bills', () => {
  it('counts expected interest as a return, up to the actual rise', () => {
    const tb = (value: number) => asset({ id: 't', type: 'us_tbills', value, expectedReturn: 4 });
    // 365 days at 4% on 10,000 USD = 400 USD interest; the balance rose 1,400
    const r = analyzeGrowthBetweenSnapshots(snap('2025-01-01', [tb(10_000)]), snap('2026-01-01', [tb(11_400)]), 'USD');
    expect(r.investmentReturns).toBeCloseTo(400);
    expect(r.newCapital).toBeCloseTo(1_000);
  });

  it('adds no interest when the balance did not grow', () => {
    const tb = (value: number) => asset({ id: 't', type: 'us_tbills', value, expectedReturn: 4 });
    const r = analyzeGrowthBetweenSnapshots(snap('2025-01-01', [tb(10_000)]), snap('2026-01-01', [tb(10_000)]), 'USD');
    expect(r.investmentReturns).toBe(0);
    expect(r.newCapital).toBe(0);
  });
});

describe('analyzeRange', () => {
  const snaps = [
    dca('2025-01-01', 100, 100),
    dca('2025-02-01', 200, 120),
    dca('2025-03-01', 280, 150),
  ];
  const timeline = buildGrowthTimeline(snaps, { currency: 'TWD' });

  it('adds up consecutive periods instead of comparing the first and last snapshot', () => {
    const r = analyzeRange(timeline, '2025-01-01', '2025-03-01')!;
    const sum = timeline.periods.reduce((acc, p) => acc + p.newCapital, 0);
    expect(r.newCapital).toBeCloseTo(sum);
    expect(r.newCapital + r.investmentReturns).toBeCloseTo(r.totalGrowth);
    expect(r.estimated).toBe(false);
  });

  it('keeps the gains of a holding bought after the first snapshot', () => {
    const later = buildGrowthTimeline(
      [
        snap('2025-01-01', [asset({ id: 'bank', type: 'cash_twd', value: 100_000 })]),
        snap('2025-02-01', [
          asset({ id: 'bank', type: 'cash_twd', value: 50_000 }),
          asset({ id: 's', type: 'stock_tw', symbol: 'A', shares: 500, value: 50_000 }),
        ]),
        snap('2025-03-01', [
          asset({ id: 'bank', type: 'cash_twd', value: 50_000 }),
          asset({ id: 's', type: 'stock_tw', symbol: 'A', shares: 500, value: 60_000 }),
        ]),
      ],
      { currency: 'TWD' }
    );
    const r = analyzeRange(later, '2025-01-01', '2025-03-01')!;
    expect(r.newCapital).toBeCloseTo(0);
    expect(r.investmentReturns).toBeCloseTo(10_000);
    // Comparing only the first and last snapshot would call it all savings
    const direct = analyzeGrowthBetweenSnapshots(later.snapshots[0], later.snapshots[2], 'TWD');
    expect(direct.newCapital).toBeCloseTo(10_000);
  });

  it('counts a partly covered period by days and marks it estimated', () => {
    const r = analyzeRange(timeline, '2025-01-01', '2025-01-16')!;
    const f = 15 / 31;
    expect(r.newCapital).toBeCloseTo(f * timeline.periods[0].newCapital);
    expect(r.endValue).toBeCloseTo(timeline.values[0] + f * timeline.periods[0].totalGrowth);
    expect(r.estimated).toBe(true);
  });

  it('measures a time-weighted return that ignores deposits', () => {
    // Price doubles in period 1 with no buying, then flat while a big deposit lands
    const t = buildGrowthTimeline(
      [
        snap('2025-01-01', [asset({ id: 's', type: 'stock_tw', symbol: 'A', shares: 100, value: 10_000 })]),
        snap('2025-07-01', [asset({ id: 's', type: 'stock_tw', symbol: 'A', shares: 100, value: 20_000 })]),
        snap('2026-01-01', [
          asset({ id: 's', type: 'stock_tw', symbol: 'A', shares: 100, value: 20_000 }),
          asset({ id: 'bank', type: 'cash_twd', value: 1_000_000 }),
        ]),
      ],
      { currency: 'TWD' }
    );
    const r = analyzeRange(t, '2025-01-01', '2026-01-01')!;
    expect(r.returnRate).toBeCloseTo(1);
    expect(r.annualizedReturn).toBeCloseTo(1);
    expect(r.newCapital).toBeCloseTo(1_000_000);
  });

  it('returns null for a range with no snapshots', () => {
    expect(analyzeRange(timeline, '2030-01-01', '2030-12-31')).toBeNull();
  });
});

describe('analyzeByYear and cumulativeSeries', () => {
  const t = buildGrowthTimeline(
    [
      snap('2024-07-01', [asset({ id: 'bank', type: 'cash_twd', value: 100_000 })]),
      snap('2025-01-01', [asset({ id: 'bank', type: 'cash_twd', value: 160_000 })]),
      snap('2025-07-01', [asset({ id: 'bank', type: 'cash_twd', value: 200_000 })]),
    ],
    { currency: 'TWD' }
  );

  it('gives one row per year, newest first, with partial years marked', () => {
    const rows = analyzeByYear(t);
    expect(rows.map((r) => r.year)).toEqual([2025, 2024]);
    expect(rows[1].newCapital).toBeCloseTo(60_000);
    expect(rows[0].newCapital).toBeCloseTo(40_000);
    expect(rows[1].partial).toBe(true);
    expect(rows[0].partial).toBe(true);
  });

  it('splits a period that crosses the new year by days', () => {
    const crossing = buildGrowthTimeline(
      [
        snap('2024-12-01', [asset({ id: 'bank', type: 'cash_twd', value: 0 })]),
        snap('2025-01-31', [asset({ id: 'bank', type: 'cash_twd', value: 61_000 })]),
      ],
      { currency: 'TWD' }
    );
    const [y2025, y2024] = analyzeByYear(crossing);
    expect(daysBetween('2024-12-01', '2025-01-31')).toBe(61);
    expect(y2024.newCapital).toBeCloseTo(31_000);
    expect(y2025.newCapital).toBeCloseTo(30_000);
    expect(y2024.estimated).toBe(true);
  });

  it('keeps running totals since the first snapshot', () => {
    const s = cumulativeSeries(t);
    expect(s.map((p) => p.newCapital)).toEqual([0, 60_000, 100_000]);
    expect(s[2].value).toBe(200_000);
  });
});
