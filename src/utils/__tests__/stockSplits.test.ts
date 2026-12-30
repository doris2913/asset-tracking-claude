import { describe, expect, it } from 'vitest';
import { Asset, StockSplitEvent } from '@/types';
import { deleteSplit, editSplit, ratioLabel } from '@/utils/stockSplits';

const aapl: Asset = { id: 'a', name: 'Apple', type: 'stock_us', currency: 'USD', symbol: 'AAPL', shares: 120, value: 24000, lastUpdated: '' };
const cash: Asset = { id: 'c', name: 'cash', type: 'cash_twd', currency: 'TWD', value: 1000, lastUpdated: '' };
const split: StockSplitEvent = { id: 's', symbol: 'AAPL', assetName: 'Apple', date: '2024-06-10', ratio: 4, sharesBefore: 30, sharesAfter: 120 };
const data = { assets: [aapl, cash], stockSplitEvents: [split] };

describe('editing a recorded split', () => {
  it('changes only the date when the ratio is the same', () => {
    const out = editSplit(data, 's', { date: '2024-06-07', ratio: 4 }, true);
    expect(out.stockSplitEvents[0].date).toBe('2024-06-07');
    expect(out.assets[0].shares).toBe(120);
  });

  it('fixes the current shares for a corrected ratio when asked', () => {
    const out = editSplit(data, 's', { date: '2024-06-10', ratio: 10 }, true);
    expect(out.assets[0].shares).toBe(300);
    expect(out.stockSplitEvents[0]).toMatchObject({ ratio: 10, sharesBefore: 30, sharesAfter: 300 });
  });

  it('leaves the current shares alone when not asked', () => {
    const out = editSplit(data, 's', { date: '2024-06-10', ratio: 10 }, false);
    expect(out.assets[0].shares).toBe(120);
    expect(out.stockSplitEvents[0].ratio).toBe(10);
  });

  it('refuses a ratio that is not a positive number', () => {
    expect(editSplit(data, 's', { date: '2024-06-10', ratio: 0 }, true)).toBe(data);
    expect(editSplit(data, 's', { date: '', ratio: 2 }, true)).toBe(data);
  });
});

describe('deleting a recorded split', () => {
  it('undoes the share change when asked', () => {
    const out = deleteSplit(data, 's', true);
    expect(out.stockSplitEvents).toEqual([]);
    expect(out.assets[0].shares).toBe(30);
    expect(out.assets[1]).toBe(cash);
  });

  it('keeps the shares when not asked', () => {
    const out = deleteSplit(data, 's', false);
    expect(out.stockSplitEvents).toEqual([]);
    expect(out.assets[0].shares).toBe(120);
  });

  it('still deletes the record when the stock is no longer held', () => {
    const out = deleteSplit({ assets: [cash], stockSplitEvents: [split] }, 's', true);
    expect(out.stockSplitEvents).toEqual([]);
    expect(out.assets).toEqual([cash]);
  });

  it('handles reverse splits without rounding noise', () => {
    const rev = { ...split, ratio: 1 / 3, sharesBefore: 90, sharesAfter: 30 };
    const out = deleteSplit({ assets: [{ ...aapl, shares: 30 }], stockSplitEvents: [rev] }, 's', true);
    expect(out.assets[0].shares).toBe(90);
  });
});

it('describes ratios as old → new shares', () => {
  expect(ratioLabel(4)).toBe('1 → 4');
  expect(ratioLabel(0.5)).toBe('2 → 1');
  expect(ratioLabel(1.5)).toBe('1 → 1.5');
});
