// Builds the Chart.js data and options for the allocation history chart
// (stacked bars per snapshot). Kept free of React so it can be tested with a
// real Chart.js instance.
import { AssetType, Currency, Snapshot } from '@/types';
import { formatCurrency } from '@/utils/calculations';
import { ChartRange, POINT_DOT_THRESHOLD, parseChartDate, selectChartIndices } from '@/utils/chartRange';
import { buildDateAxis, tooltipDate } from '@/utils/dateAxis';

export const ALLOCATION_TYPES: AssetType[] = [
  'cash_twd',
  'cash_usd',
  'stock_tw',
  'stock_us',
  'fund',
  'us_tbills',
  'liability',
];

/** Value of each asset type in one snapshot, in the display currency. */
export function snapshotAllocation(snapshot: Snapshot, currency: Currency): Record<AssetType, number> {
  const allocation: Record<AssetType, number> = {
    cash_twd: 0,
    cash_usd: 0,
    stock_tw: 0,
    stock_us: 0,
    liability: 0,
    us_tbills: 0,
    fund: 0,
  };
  for (const asset of snapshot.assets) {
    let value = asset.value;
    if (currency === 'TWD') {
      if (asset.currency === 'USD') value = value * snapshot.exchangeRate;
    } else if (asset.currency === 'TWD') {
      value = value / snapshot.exchangeRate;
    }
    allocation[asset.type] = (allocation[asset.type] || 0) + value;
  }
  return allocation;
}

export function buildAllocationChartConfig(
  snapshots: Snapshot[],
  range: ChartRange,
  currency: Currency,
  typeLabels: Record<AssetType, string>,
  colors: Record<AssetType, string>,
  totalLabel: string
) {
  const sorted = [...snapshots].sort(
    (a, b) => parseChartDate(a.date).getTime() - parseChartDate(b.date).getTime()
  );
  // Display-only filtering: stored snapshots are never changed.
  const indices = selectChartIndices(sorted.map((s) => s.date), range);
  const shown = indices.map((i) => sorted[i]);
  const xs = shown.map((s) => parseChartDate(s.date).getTime());
  const allocations = shown.map((s) => snapshotAllocation(s, currency));

  // Keep half a gap of room at both ends so the first and last bars aren't cut.
  let minGap = Number.POSITIVE_INFINITY;
  for (let i = 1; i < xs.length; i++) minGap = Math.min(minGap, xs[i] - xs[i - 1]);
  if (!Number.isFinite(minGap) || minGap <= 0) minGap = 30 * 24 * 3600 * 1000;
  const xMin = xs.length > 0 ? xs[0] - minGap / 2 : 0;
  const xMax = xs.length > 0 ? xs[xs.length - 1] + minGap / 2 : 0;

  // Many bars: drop the white separators, which would hide thin bars.
  const many = shown.length > POINT_DOT_THRESHOLD;

  const datasets = ALLOCATION_TYPES.map((type) => ({
    label: typeLabels[type],
    data: allocations.map((a, i) => ({ x: xs[i], y: a[type] || 0 })),
    backgroundColor: colors[type],
    borderWidth: many ? 0 : 1,
    borderColor: 'white',
    barPercentage: many ? 1 : 0.9,
    categoryPercentage: many ? 1 : 0.8,
  })).filter((dataset) => dataset.data.some((p) => p.y !== 0)); // Only types with data

  const columnTotal = (chart: any, index: number) =>
    chart.data.datasets.reduce((sum: number, dataset: any) => sum + (dataset.data[index]?.y || 0), 0);

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index' as const,
      axis: 'x' as const,
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top' as const,
        labels: {
          usePointStyle: true,
          padding: 15,
        },
      },
      tooltip: {
        callbacks: {
          title: function (context: any) {
            return tooltipDate(shown[context[0].dataIndex]?.date, context[0].parsed.x, parseChartDate);
          },
          label: function (context: any) {
            // Bars are {x, y} objects, so the value is parsed.y, not raw.
            const value = context.parsed.y as number;
            const total = columnTotal(context.chart, context.dataIndex);
            const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : '0.0';
            return `${context.dataset.label}: ${formatCurrency(value, currency)} (${percentage}%)`;
          },
          footer: function (tooltipItems: any[]) {
            if (tooltipItems.length === 0) return '';
            const total = columnTotal(tooltipItems[0].chart, tooltipItems[0].dataIndex);
            return `${totalLabel}: ${formatCurrency(total, currency)}`;
          },
        },
      },
    },
    scales: {
      // offset off: the half-gap padding above already makes room for the end bars,
      // and the label fitting assumes the axis spans exactly min..max.
      x: { ...buildDateAxis(xMin, xMax), stacked: true, offset: false },
      y: {
        stacked: true,
        beginAtZero: true,
        ticks: {
          callback: function (value: any) {
            return formatCurrency(Number(value), currency);
          },
        },
        grid: {
          color: 'rgba(0, 0, 0, 0.05)',
        },
      },
    },
  };

  return { data: { datasets }, options, indices, shown };
}
