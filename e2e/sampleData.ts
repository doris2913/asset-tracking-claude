// Sample data for the browser tests: about six years of snapshots with cash,
// stocks (one with a 4-for-1 split), a fund, US dollars and a liability.
// Built from fixed numbers so every run draws the same charts.

type AnyAsset = Record<string, unknown> & { value: number; currency: 'TWD' | 'USD'; type: string };

const RATE = 31.5;

function iso(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function assetsAt(step: number, date: Date): AnyAsset[] {
  // Monthly saving (定期定額) plus a gentle market wave so values move both ways.
  const wave = 1 + 0.08 * Math.sin(step / 5);
  const growth = Math.pow(1.006, step);
  const splitDone = date >= new Date('2024-06-10');
  const aaplSharesBefore = 20 + Math.floor(step / 4);
  const aaplShares = splitDone ? aaplSharesBefore * 4 : aaplSharesBefore;
  const aaplPrice = (splitDone ? 190 : 600) * growth * wave;
  const tw0050Shares = 1000 + step * 40;
  const tw0050Price = 120 * growth * wave;
  const fundUnits = 500 + step * 15;
  const fundNav = 18 * growth * wave;
  return [
    { id: 'cash-twd', name: '台幣活存', type: 'cash_twd', currency: 'TWD', value: 300000 + step * 12000, lastUpdated: date.toISOString() },
    { id: 'cash-usd', name: 'USD Savings', type: 'cash_usd', currency: 'USD', value: 5000 + step * 50, lastUpdated: date.toISOString() },
    { id: '0050', name: '元大台灣50', type: 'stock_tw', currency: 'TWD', symbol: '0050.TW', shares: tw0050Shares, value: Math.round(tw0050Shares * tw0050Price), lastUpdated: date.toISOString() },
    { id: 'aapl', name: 'Apple', type: 'stock_us', currency: 'USD', symbol: 'AAPL', shares: aaplShares, value: Math.round(aaplShares * aaplPrice), lastUpdated: date.toISOString() },
    { id: 'fund', name: '安聯台灣科技基金', type: 'fund', currency: 'TWD', fundSource: 'cnyes', fundCode: 'B09,005', shares: fundUnits, nav: fundNav, navCurrency: 'TWD', navFxRate: 1, value: Math.round(fundUnits * fundNav), lastUpdated: date.toISOString() },
    { id: 'loan', name: '房租押金', type: 'liability', currency: 'TWD', value: 60000, lastUpdated: date.toISOString() },
  ];
}

function totals(assets: AnyAsset[]) {
  let twd = 0;
  for (const a of assets) {
    const v = a.currency === 'USD' ? a.value * RATE : a.value;
    twd += a.type === 'liability' ? -Math.abs(v) : v;
  }
  return { totalValueTWD: Math.round(twd), totalValueUSD: Math.round(twd / RATE) };
}

export function buildSampleData() {
  const dates: Date[] = [];
  // Monthly from Jan 2021 to Nov 2025, then every two weeks for the last year
  // (so the 1-year view has more than 24 points and hides its dots).
  for (let y = 2021; y <= 2025; y++) {
    for (let m = 0; m < 12; m++) {
      if (y === 2025 && m === 11) break;
      dates.push(new Date(y, m, 15));
    }
  }
  for (let d = new Date(2025, 11, 1); d <= new Date(2026, 11, 28); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 14)) {
    dates.push(d);
  }

  const snapshots = dates.map((date, step) => {
    const assets = assetsAt(step, date);
    return { id: `snap-${step}`, date: iso(date), assets, exchangeRate: RATE, ...totals(assets) };
  });

  const last = snapshots[snapshots.length - 1];
  const priceOf = (id: string) => {
    const a = last.assets.find((x) => x.id === id)!;
    return a.value / (a.shares as number);
  };
  const stockPrice = (symbol: string, id: string, currency: 'TWD' | 'USD') => {
    const p = priceOf(id);
    return { symbol, currentPrice: p, movingAvg3M: p * 0.97, movingAvg1Y: p * 0.9, currency, lastUpdated: '2026-12-28T00:00:00.000Z' };
  };

  return {
    currentAssets: { assets: last.assets, lastModified: '2026-12-28T00:00:00.000Z', exchangeRate: RATE },
    snapshots,
    settings: { snapshotIntervalDays: 30, defaultCurrency: 'TWD', exchangeRate: RATE },
    stockPrices: {
      '0050.TW': stockPrice('0050.TW', '0050', 'TWD'),
      AAPL: stockPrice('AAPL', 'aapl', 'USD'),
    },
    stockSplitEvents: [
      {
        id: 'split-aapl',
        symbol: 'AAPL',
        assetName: 'Apple',
        date: '2024-06-10',
        ratio: 4,
        sharesBefore: 30,
        sharesAfter: 120,
      },
    ],
    version: '1.0.0',
  };
}
