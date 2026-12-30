import { describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { BarController, BarElement, Chart, Legend, LinearScale, Tooltip } from 'chart.js';
import { toFont } from 'chart.js/helpers';
import { AssetType, Snapshot } from '@/types';
import { ChartRange } from '@/utils/chartRange';
import { buildAllocationChartConfig } from '@/utils/allocationChartConfig';

Chart.register(BarController, BarElement, LinearScale, Tooltip, Legend);

const typeLabels: Record<AssetType, string> = {
  cash_twd: '台幣現金',
  cash_usd: '美元現金',
  stock_tw: '台股',
  stock_us: '美股',
  liability: '負債',
  us_tbills: '美國國庫券',
  fund: '基金',
};
const colors: Record<AssetType, string> = {
  cash_twd: '#22c55e',
  cash_usd: '#16a34a',
  stock_tw: '#3b82f6',
  stock_us: '#6366f1',
  liability: '#ef4444',
  us_tbills: '#8b5cf6',
  fund: '#f59e0b',
};

// Four years of monthly snapshots plus two manual ones in the last month.
function sampleSnapshots(): Snapshot[] {
  const dates: string[] = [];
  for (let i = 0; i < 48; i++) {
    const d = new Date(2023, i, 10);
    dates.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-10`);
  }
  dates.push('2026-12-29', '2026-12-30');
  return dates.map((date, i) => ({
    id: `s${i}`,
    date,
    exchangeRate: 32,
    totalValueTWD: 0,
    totalValueUSD: 0,
    assets: [
      { id: 'a', name: 'cash', type: 'cash_twd', currency: 'TWD', value: 100_000 + i * 10_000, lastUpdated: '' },
      { id: 'b', name: 'usd', type: 'cash_usd', currency: 'USD', value: 1_000, lastUpdated: '' },
      { id: 'c', name: '0050', type: 'stock_tw', currency: 'TWD', value: 200_000 + i * 5_000, lastUpdated: '' },
    ],
  }));
}

function render(range: ChartRange, width = 800, height = 400) {
  const { data, options, shown } = buildAllocationChartConfig(sampleSnapshots(), range, 'TWD', typeLabels, colors, '總計');
  const canvas = createCanvas(width, height);
  const chart = new Chart(canvas.getContext('2d') as any, {
    type: 'bar',
    data,
    options: { ...options, responsive: false, animation: false, devicePixelRatio: 1 } as any,
  });
  if (chart.width !== width) chart.resize(width, height);
  return { chart, shown };
}

function hover(chart: Chart, n: number) {
  const el = chart.getDatasetMeta(0).data[n];
  chart.tooltip!.setActiveElements(
    chart.data.datasets.map((_, datasetIndex) => ({ datasetIndex, index: n })),
    { x: el.x, y: el.y }
  );
  chart.update();
  const tip = chart.tooltip!;
  return { title: tip.title, lines: tip.body.flatMap((b) => b.lines), footer: tip.footer };
}

describe('allocation history chart rendered with Chart.js', () => {
  for (const range of ['1y', '3y', 'all'] as ChartRange[]) {
    it(`shows real values and shares in the tooltip (${range})`, () => {
      const { chart } = render(range);
      const last = chart.getDatasetMeta(0).data.length - 1;
      const tip = hover(chart, last);
      expect(tip.title).toEqual(['2026年12月30日']);
      expect(tip.lines).toHaveLength(3);
      for (const line of tip.lines) {
        expect(line).not.toMatch(/NaN|非數值/);
        expect(line).toMatch(/: \$[\d,]+ \(\d+\.\d%\)$/);
      }
      // 590,000 + 32,000 + 445,000
      expect(tip.footer).toEqual(['總計: $1,067,000']);
      chart.destroy();
    });
  }

  it('keeps one bar per month in the all view and the latest one', () => {
    const { shown, chart } = render('all');
    const months = shown.map((s) => s.date.slice(0, 7));
    expect(new Set(months).size).toBe(months.length);
    expect(shown[shown.length - 1].date).toBe('2026-12-30');
    chart.destroy();
  });

  it('places bars by date and keeps the first and last bars inside the chart', () => {
    const { chart } = render('1y');
    const bars = chart.getDatasetMeta(0).data as any[];
    const xs = bars.map((b) => b.x);
    const n = xs.length;
    expect(xs[n - 3] - xs[n - 4]).toBeGreaterThan((xs[n - 1] - xs[n - 2]) * 10);
    const area = chart.chartArea;
    expect(bars[0].x - bars[0].width / 2).toBeGreaterThanOrEqual(area.left - 0.5);
    expect(bars[n - 1].x + bars[n - 1].width / 2).toBeLessThanOrEqual(area.right + 0.5);
    chart.destroy();
  });

  for (const width of [340, 800]) {
    for (const range of ['1y', '3y', 'all'] as ChartRange[]) {
      it(`date labels never overlap at ${width}px (${range})`, () => {
        const { chart } = render(range, width, 320);
        const scale = chart.scales.x;
        const ctx = chart.ctx;
        ctx.save();
        ctx.font = toFont((scale.options as any).ticks.font).string;
        const boxes = scale.ticks.map((t) => {
          const c = scale.getPixelForValue(t.value);
          const w = ctx.measureText(String(t.label)).width;
          return { left: c - w / 2, right: c + w / 2 };
        });
        ctx.restore();
        expect(boxes.length).toBeGreaterThanOrEqual(2);
        for (let i = 0; i + 1 < boxes.length; i++) {
          expect(boxes[i + 1].left - boxes[i].right).toBeGreaterThanOrEqual(4);
        }
        chart.destroy();
      });
    }
  }
});
