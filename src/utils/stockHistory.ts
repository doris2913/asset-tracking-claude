import { StockPrice } from '@/types';

/**
 * Merge freshly fetched prices into the saved ones. Daily price history is
 * combined rather than replaced, so prices older than the fetched range stay
 * available for the growth analysis.
 */
export function mergeStockPrices(
  saved: Record<string, StockPrice>,
  fetched: Record<string, StockPrice>
): Record<string, StockPrice> {
  const merged: Record<string, StockPrice> = { ...saved };
  for (const [symbol, price] of Object.entries(fetched)) {
    const oldHistory = saved[symbol]?.historicalPrices;
    const newHistory = price.historicalPrices;
    merged[symbol] =
      oldHistory || newHistory
        ? { ...price, historicalPrices: { ...(oldHistory || {}), ...(newHistory || {}) } }
        : price;
  }
  return merged;
}
