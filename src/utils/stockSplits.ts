// Editing and deleting recorded stock splits. A split changed the asset's
// current shares when it was applied (shares × ratio), so fixing or removing
// one can also undo that change, but only when the caller asks for it.
import { Asset, StockSplitEvent } from '@/types';

/** The current stock asset a split belongs to, by symbol. */
export function assetForSplit(assets: Asset[], event: StockSplitEvent): Asset | undefined {
  return assets.find(
    (a) => a.symbol === event.symbol && (a.type === 'stock_tw' || a.type === 'stock_us') && a.shares !== undefined
  );
}

/** Shares the asset would have if this split had used `newRatio` instead. */
export function sharesWithRatio(currentShares: number, oldRatio: number, newRatio: number): number {
  return roundShares((currentShares / oldRatio) * newRatio);
}

/** Shares the asset would have if this split had never been applied. */
export function sharesWithoutSplit(currentShares: number, ratio: number): number {
  return roundShares(currentShares / ratio);
}

// Avoid 119.99999999 after dividing and multiplying back.
function roundShares(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export interface SplitData {
  assets: Asset[];
  stockSplitEvents: StockSplitEvent[];
}

export function editSplit(
  data: SplitData,
  id: string,
  changes: { date: string; ratio: number },
  adjustShares: boolean
): SplitData {
  const event = data.stockSplitEvents.find((e) => e.id === id);
  if (!event || !(changes.ratio > 0) || !Number.isFinite(changes.ratio) || !changes.date) return data;
  const asset = adjustShares && changes.ratio !== event.ratio ? assetForSplit(data.assets, event) : undefined;
  const assets = asset
    ? data.assets.map((a) =>
        a.id === asset.id
          ? { ...a, shares: sharesWithRatio(a.shares!, event.ratio, changes.ratio), lastUpdated: new Date().toISOString() }
          : a
      )
    : data.assets;
  const stockSplitEvents = data.stockSplitEvents.map((e) =>
    e.id === id
      ? { ...e, date: changes.date, ratio: changes.ratio, sharesAfter: roundShares(e.sharesBefore * changes.ratio) }
      : e
  );
  return { assets, stockSplitEvents };
}

export function deleteSplit(data: SplitData, id: string, revertShares: boolean): SplitData {
  const event = data.stockSplitEvents.find((e) => e.id === id);
  if (!event) return data;
  const asset = revertShares ? assetForSplit(data.assets, event) : undefined;
  const assets = asset
    ? data.assets.map((a) =>
        a.id === asset.id
          ? { ...a, shares: sharesWithoutSplit(a.shares!, event.ratio), lastUpdated: new Date().toISOString() }
          : a
      )
    : data.assets;
  return { assets, stockSplitEvents: data.stockSplitEvents.filter((e) => e.id !== id) };
}

/** "1 → 4" for a 4-for-1 split, "2 → 1" for a 1-for-2 reverse split. */
export function ratioLabel(ratio: number): string {
  if (ratio >= 1) return `1 → ${trim(ratio)}`;
  return `${trim(1 / ratio)} → 1`;
}

function trim(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}
