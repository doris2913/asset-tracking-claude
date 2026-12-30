'use client';

import { useState, useCallback, useEffect } from 'react';
import { useLocalStorage } from './useLocalStorage';
import {
  AppData,
  Asset,
  Snapshot,
  DEFAULT_APP_DATA,
  CurrentAssets,
  AppSettings,
  StockPrice,
  StockSplitEvent,
} from '@/types';
import {
  generateId,
  calculateTotalTWD,
  calculateTotalUSD,
  isSnapshotNeeded,
  getLatestSnapshotDate,
  createSnapshot,
} from '@/utils/calculations';
import { savePreviousCopy, getPreviousCopy, clearPreviousCopy } from '@/lib/backup';
import { mergeStockPrices } from '@/utils/stockHistory';
import { ASSET_DATA_STORAGE_KEY } from '@/lib/storageKeys';
import { deleteSplit, editSplit } from '@/utils/stockSplits';

// Settings that hold personal API keys; never written into exported backups.
const SECRET_SETTING_KEYS = ['alphaVantageApiKey', 'finnhubApiKey', 'fmpApiKey'] as const;

const STORAGE_KEY = ASSET_DATA_STORAGE_KEY;

export function useAssetData() {
  const [data, setData] = useLocalStorage<AppData>(STORAGE_KEY, DEFAULT_APP_DATA);
  const [isLoaded, setIsLoaded] = useState(false);

  // Check if we're in the browser
  useEffect(() => {
    setIsLoaded(true);
  }, []);

  // Add a new asset
  const addAsset = useCallback(
    (asset: Omit<Asset, 'id' | 'lastUpdated'>) => {
      const newAsset: Asset = {
        ...asset,
        id: generateId(),
        lastUpdated: new Date().toISOString(),
      };

      setData((prev) => ({
        ...prev,
        currentAssets: {
          ...prev.currentAssets,
          assets: [...prev.currentAssets.assets, newAsset],
          lastModified: new Date().toISOString(),
        },
      }));

      return newAsset;
    },
    [setData]
  );

  // Update an existing asset
  const updateAsset = useCallback(
    (id: string, updates: Partial<Omit<Asset, 'id'>>) => {
      setData((prev) => {
        const assetIndex = prev.currentAssets.assets.findIndex((a) => a.id === id);
        if (assetIndex === -1) return prev;

        const updatedAssets = [...prev.currentAssets.assets];
        updatedAssets[assetIndex] = {
          ...updatedAssets[assetIndex],
          ...updates,
          lastUpdated: new Date().toISOString(),
        };

        // Check if we need to create a snapshot
        const latestSnapshotDate = getLatestSnapshotDate(prev.snapshots);
        const needsSnapshot = isSnapshotNeeded(
          latestSnapshotDate,
          prev.settings.snapshotIntervalDays
        );

        let newSnapshots = prev.snapshots;
        if (needsSnapshot && prev.currentAssets.assets.length > 0) {
          // Create snapshot from PREVIOUS state (before update)
          const snapshot = createSnapshot(
            prev.currentAssets.assets,
            prev.currentAssets.exchangeRate,
            'Auto-created snapshot'
          );
          newSnapshots = [...prev.snapshots, snapshot];
        }

        return {
          ...prev,
          currentAssets: {
            ...prev.currentAssets,
            assets: updatedAssets,
            lastModified: new Date().toISOString(),
          },
          snapshots: newSnapshots,
        };
      });
    },
    [setData]
  );

  // Delete an asset
  const deleteAsset = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        currentAssets: {
          ...prev.currentAssets,
          assets: prev.currentAssets.assets.filter((a) => a.id !== id),
          lastModified: new Date().toISOString(),
        },
      }));
    },
    [setData]
  );

  // Update stock prices (batch update for stocks)
  const updateStockPrices = useCallback(
    (prices: Record<string, { price: number; currency: 'TWD' | 'USD' }>) => {
      setData((prev) => {
        const updatedAssets = prev.currentAssets.assets.map((asset) => {
          if (asset.symbol && prices[asset.symbol]) {
            const { price } = prices[asset.symbol];
            const newValue = asset.shares ? price * asset.shares : price;
            return {
              ...asset,
              value: newValue,
              lastUpdated: new Date().toISOString(),
            };
          }
          return asset;
        });

        return {
          ...prev,
          currentAssets: {
            ...prev.currentAssets,
            assets: updatedAssets,
            lastModified: new Date().toISOString(),
          },
        };
      });
    },
    [setData]
  );

  // Update stock prices with moving averages
  const updateStockPricesWithMA = useCallback(
    (prices: Record<string, StockPrice>) => {
      setData((prev) => {
        // Update asset values based on current prices
        const updatedAssets = prev.currentAssets.assets.map((asset) => {
          if (asset.symbol && prices[asset.symbol]) {
            const { currentPrice } = prices[asset.symbol];
            const newValue = asset.shares ? currentPrice * asset.shares : currentPrice;
            return {
              ...asset,
              value: newValue,
              lastUpdated: new Date().toISOString(),
            };
          }
          return asset;
        });

        // Keep snapshots unchanged - they should be immutable point-in-time captures
        return {
          ...prev,
          currentAssets: {
            ...prev.currentAssets,
            assets: updatedAssets,
            lastModified: new Date().toISOString(),
          },
          snapshots: prev.snapshots,
          stockPrices: mergeStockPrices(prev.stockPrices, prices),
        };
      });
    },
    [setData]
  );

  // Apply new fund NAVs (values, NAV and date) without creating a snapshot
  const updateFundNavs = useCallback(
    (updates: Record<string, Partial<Asset>>) => {
      if (Object.keys(updates).length === 0) return;
      setData((prev) => ({
        ...prev,
        currentAssets: {
          ...prev.currentAssets,
          assets: prev.currentAssets.assets.map((asset) =>
            updates[asset.id]
              ? { ...asset, ...updates[asset.id], lastUpdated: new Date().toISOString() }
              : asset
          ),
          lastModified: new Date().toISOString(),
        },
      }));
    },
    [setData]
  );

  // Apply a stock split: update current shares and record the event with split date.
  // Snapshots and cached prices are NOT modified — the dashboard uses split events
  // to compute effective shares at chart calculation time.
  const applyStockSplit = useCallback(
    (assetId: string, ratio: number, splitDate: string) => {
      setData((prev) => {
        const asset = prev.currentAssets.assets.find((a) => a.id === assetId);
        if (!asset || !asset.shares || !asset.symbol) return prev;

        const sharesBefore = asset.shares;
        const sharesAfter = sharesBefore * ratio;

        // Only update current asset shares
        const updatedAssets = prev.currentAssets.assets.map((a) => {
          if (a.id === assetId) {
            return {
              ...a,
              shares: sharesAfter,
              lastUpdated: new Date().toISOString(),
            };
          }
          return a;
        });

        // Record the split event (date = actual stock split date, not today)
        const splitEvent: StockSplitEvent = {
          id: generateId(),
          symbol: asset.symbol,
          assetName: asset.name,
          date: splitDate,
          ratio,
          sharesBefore,
          sharesAfter,
        };

        return {
          ...prev,
          currentAssets: {
            ...prev.currentAssets,
            assets: updatedAssets,
            lastModified: new Date().toISOString(),
          },
          stockSplitEvents: [...(prev.stockSplitEvents || []), splitEvent],
        };
      });
    },
    [setData]
  );

  // Fix a recorded split's date or ratio. Current shares change only when
  // adjustShares is true (the form shows the exact before/after numbers).
  const updateStockSplit = useCallback(
    (id: string, changes: { date: string; ratio: number }, adjustShares: boolean) => {
      setData((prev) => {
        const out = editSplit(
          { assets: prev.currentAssets.assets, stockSplitEvents: prev.stockSplitEvents || [] },
          id,
          changes,
          adjustShares
        );
        const assetsChanged = out.assets !== prev.currentAssets.assets;
        return {
          ...prev,
          currentAssets: assetsChanged
            ? { ...prev.currentAssets, assets: out.assets, lastModified: new Date().toISOString() }
            : prev.currentAssets,
          stockSplitEvents: out.stockSplitEvents,
        };
      });
    },
    [setData]
  );

  // Delete a recorded split. Current shares go back only when revertShares is true.
  const deleteStockSplit = useCallback(
    (id: string, revertShares: boolean) => {
      setData((prev) => {
        const out = deleteSplit(
          { assets: prev.currentAssets.assets, stockSplitEvents: prev.stockSplitEvents || [] },
          id,
          revertShares
        );
        const assetsChanged = out.assets !== prev.currentAssets.assets;
        return {
          ...prev,
          currentAssets: assetsChanged
            ? { ...prev.currentAssets, assets: out.assets, lastModified: new Date().toISOString() }
            : prev.currentAssets,
          stockSplitEvents: out.stockSplitEvents,
        };
      });
    },
    [setData]
  );

  // Create a manual snapshot
  const createManualSnapshot = useCallback(
    (notes?: string) => {
      setData((prev) => {
        const snapshot = createSnapshot(
          prev.currentAssets.assets,
          prev.currentAssets.exchangeRate,
          notes
        );
        return {
          ...prev,
          snapshots: [...prev.snapshots, snapshot],
        };
      });
    },
    [setData]
  );

  // Delete a snapshot
  const deleteSnapshot = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        snapshots: prev.snapshots.filter((s) => s.id !== id),
      }));
    },
    [setData]
  );

  // Update settings
  const updateSettings = useCallback(
    (settings: Partial<AppSettings>) => {
      setData((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...settings },
      }));
    },
    [setData]
  );

  // Update exchange rate
  const updateExchangeRate = useCallback(
    (rate: number) => {
      setData((prev) => ({
        ...prev,
        currentAssets: {
          ...prev.currentAssets,
          exchangeRate: rate,
        },
        settings: {
          ...prev.settings,
          exchangeRate: rate,
        },
      }));
    },
    [setData]
  );

  // Export data as JSON
  // Export data as JSON. API keys stay on this device: they are left out of
  // backup files (which may be shared or uploaded) and kept on import.
  const exportData = useCallback((): string => {
    const settings = { ...data.settings };
    for (const key of SECRET_SETTING_KEYS) delete settings[key];
    return JSON.stringify({ ...data, settings }, null, 2);
  }, [data]);

  // True when there is anything worth keeping before it gets replaced
  const hasData = data.currentAssets.assets.length > 0 || data.snapshots.length > 0;

  // Import data from JSON. Keeps a copy of the current data first so the
  // import can be undone; if no copy can be kept, nothing is changed.
  const importData = useCallback(
    (jsonString: string): boolean => {
      try {
        const imported = JSON.parse(jsonString) as AppData;
        // Basic validation
        if (!imported.currentAssets || !imported.snapshots || !imported.settings) {
          throw new Error('Invalid data format');
        }
        if (!Array.isArray(imported.currentAssets.assets) || !Array.isArray(imported.snapshots)) {
          throw new Error('Invalid data format');
        }
        if (hasData && !savePreviousCopy(JSON.stringify(data), 'import')) {
          throw new Error('Could not keep a copy of the current data');
        }
        const settings = { ...imported.settings };
        for (const key of SECRET_SETTING_KEYS) {
          if (!settings[key] && data.settings[key]) settings[key] = data.settings[key];
        }
        setData({ ...imported, settings });
        return true;
      } catch (error) {
        console.error('Failed to import data:', error);
        return false;
      }
    },
    [setData, data, hasData]
  );

  // Clear all data (a copy is kept so it can be undone)
  const clearAllData = useCallback((): boolean => {
    if (hasData && !savePreviousCopy(JSON.stringify(data), 'clear')) {
      return false;
    }
    setData(DEFAULT_APP_DATA);
    return true;
  }, [setData, data, hasData]);

  // Restore the copy kept before the last import / clear
  const restorePreviousData = useCallback((): boolean => {
    const copy = getPreviousCopy();
    if (!copy) return false;
    try {
      const restored = JSON.parse(copy.data) as AppData;
      setData(restored);
      clearPreviousCopy();
      return true;
    } catch (error) {
      console.error('Failed to restore previous data:', error);
      return false;
    }
  }, [setData]);

  // Calculate totals
  const totalTWD = calculateTotalTWD(
    data.currentAssets.assets,
    data.currentAssets.exchangeRate
  );
  const totalUSD = calculateTotalUSD(
    data.currentAssets.assets,
    data.currentAssets.exchangeRate
  );

  return {
    // Data
    currentAssets: data.currentAssets,
    snapshots: data.snapshots,
    settings: data.settings,
    stockPrices: data.stockPrices || {},
    isLoaded,

    // Calculated values
    totalTWD,
    totalUSD,

    // Stock split
    stockSplitEvents: data.stockSplitEvents || [],
    applyStockSplit,
    updateStockSplit,
    deleteStockSplit,

    // Asset operations
    addAsset,
    updateAsset,
    deleteAsset,
    updateStockPrices,
    updateStockPricesWithMA,
    updateFundNavs,

    // Snapshot operations
    createManualSnapshot,
    deleteSnapshot,

    // Settings operations
    updateSettings,
    updateExchangeRate,

    // Import/Export
    exportData,
    importData,
    clearAllData,
    restorePreviousData,
  };
}
