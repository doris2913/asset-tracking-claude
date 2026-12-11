import { describe, expect, it, vi } from 'vitest';
import { Asset } from '@/types';
import {
  calculateTotalTWD,
  calculateTotalUSD,
  createSnapshot,
  getEffectiveShares,
  localDateString,
} from '@/utils/calculations';

const assets: Asset[] = [
  { id: 'a', name: 'Bank', type: 'cash_twd', value: 100_000, currency: 'TWD', lastUpdated: '' },
  { id: 'b', name: 'USD', type: 'cash_usd', value: 1_000, currency: 'USD', lastUpdated: '' },
  { id: 'c', name: 'Loan', type: 'liability', value: 50_000, currency: 'TWD', lastUpdated: '' },
];

describe('totals', () => {
  it('converts USD and subtracts liabilities', () => {
    expect(calculateTotalTWD(assets, 32)).toBe(100_000 + 32_000 - 50_000);
    expect(calculateTotalUSD(assets, 32)).toBeCloseTo(82_000 / 32);
  });
});

describe('dates', () => {
  // npm test runs with TZ=Asia/Taipei
  it('uses the local (Taiwan) date, not the UTC date', () => {
    const earlyMorning = new Date('2025-03-01T06:30:00+08:00'); // still Feb 28 in UTC
    expect(localDateString(earlyMorning)).toBe('2025-03-01');
  });

  it('dates a snapshot taken before 08:00 with the local day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-03-01T06:30:00+08:00'));
    try {
      expect(createSnapshot(assets, 32).date).toBe('2025-03-01');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('getEffectiveShares', () => {
  it('scales shares by splits after the snapshot date', () => {
    const splits = [{ id: 's', symbol: 'NVDA', assetName: 'NVDA', date: '2024-06-10', ratio: 10, sharesBefore: 1, sharesAfter: 10 }];
    expect(getEffectiveShares('NVDA', 5, '2024-01-01', splits)).toBe(50);
    expect(getEffectiveShares('NVDA', 50, '2024-07-01', splits)).toBe(50);
  });
});
