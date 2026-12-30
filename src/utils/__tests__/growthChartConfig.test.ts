import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import {
  Chart,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import { ChartDataPoint } from '@/types';
import { ChartRange } from '@/utils/chartRange';
import { buildGrowthChartConfig } from '@/utils/growthChartConfig';

Chart.register(LineController, LineElement, PointElement, LinearScale, Tooltip, Legend, Filler);

// Four years of snapshots every 30 days, plus two extra manual ones in one month.
function sampleSeries() {
  const points: ChartDataPoint[] = [];
  const start = new Date('2023-01-05T00:00:00');
  for (let i = 0; i < 49; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i * 30);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    points.push({ date, value: 1_000_000 + i * 25_000, label: '' });
  }
  points.push({ date: '2026-12-29', value: 2_300_000, label: '' });
  points.push({ date: '2026-12-30', value: 2_310_000, label: '' });
  points.sort((a, b) => a.date.localeCompare(b.date));
  const scaled = (k: number) => points.map((p) => ({ ...p, value: Math.round(p.value * k) }));
  return {
    snapshotValues: points,
    currentValues: scaled(1.05),
    movingAverage3M: scaled(1.02),
    movingAverage1Y: scaled(0.98),
  };
}

const labels = {
  snapshotValue: '快照價值',
  currentValue: '目前價值',
  movingAverage3M: '3個月移動平均',
  movingAverage1Y: '1年移動平均',
};
const colors = {
  snapshotValue: '#3b82f6',
  snapshotValueBg: 'rgba(59,130,246,0.1)',
  currentValue: '#10b981',
  movingAverage3M: '#f59e0b',
  movingAverage1Y: '#ef4444',
};

function renderChart(range: ChartRange) {
  const { data, options, indices, showDots } = buildGrowthChartConfig(
    sampleSeries(),
    range,
    'TWD',
    labels,
    colors
  );
  const canvas = createCanvas(800, 400);
  const chart = new Chart(canvas.getContext('2d') as any, {
    type: 'line',
    data,
    options: { ...options, responsive: false, animation: false, devicePixelRatio: 1 } as any,
  });
  return { chart, canvas, indices, showDots };
}

// Hover the n-th visible point the way a pointer would (index mode, all lines).
function hover(chart: Chart, n: number) {
  const meta = chart.getDatasetMeta(0);
  const el = meta.data[n];
  chart.tooltip!.setActiveElements(
    chart.data.datasets.map((_, datasetIndex) => ({ datasetIndex, index: n })),
    { x: el.x, y: el.y }
  );
  chart.update();
  const tip = chart.tooltip!;
  return {
    title: tip.title,
    lines: tip.body.flatMap((b) => b.lines),
  };
}

describe('asset growth chart rendered with Chart.js', () => {
  for (const range of ['1y', '3y', 'all'] as ChartRange[]) {
    it(`shows real values in the tooltip (${range})`, () => {
      const { chart, canvas } = renderChart(range);
      const last = chart.getDatasetMeta(0).data.length - 1;
      const tip = hover(chart, last);
      expect(tip.title).toEqual(['2026年12月30日']);
      expect(tip.lines).toHaveLength(4);
      for (const line of tip.lines) {
        expect(line).not.toMatch(/NaN|非數值/);
        expect(line).toMatch(/\$[\d,]+/);
      }
      expect(tip.lines[0]).toBe('快照價值: $2,310,000');
      if (process.env.CHART_PNG_DIR) {
        writeFileSync(`${process.env.CHART_PNG_DIR}/chart-${range}.png`, canvas.toBuffer('image/png'));
      }
      chart.destroy();
    });
  }

  it('draws month or year labels on the date axis', () => {
    const oneYear = renderChart('1y');
    const yearTicks = oneYear.chart.scales.x.ticks.map((t) => t.label);
    expect(yearTicks.length).toBeGreaterThan(2);
    for (const label of yearTicks) expect(label).toMatch(/^\d{4}\/\d{2}$/);
    oneYear.chart.destroy();

    const all = renderChart('all');
    const allTicks = all.chart.scales.x.ticks.map((t) => t.label);
    expect(allTicks).toEqual(['2023/07', '2024/01', '2024/07', '2025/01', '2025/07', '2026/01', '2026/07']);
    all.chart.destroy();
  });

  it('places points by date, so uneven gaps keep their real spacing', () => {
    const { chart } = renderChart('1y');
    const xs = chart.getDatasetMeta(0).data.map((p) => p.x);
    const n = xs.length;
    // 30-day gap vs the 1-day gap between the two manual December snapshots.
    expect(xs[n - 3] - xs[n - 4]).toBeGreaterThan((xs[n - 1] - xs[n - 2]) * 20);
    chart.destroy();
  });

  it('hides dots only when many points are visible', () => {
    expect(renderChart('1y').showDots).toBe(true);
    expect(renderChart('3y').showDots).toBe(false);
    expect(renderChart('all').showDots).toBe(false);
  });

  it('keeps one point per month in the all view', () => {
    const { indices } = renderChart('all');
    const series = sampleSeries().snapshotValues;
    const months = indices.map((i) => series[i].date.slice(0, 7));
    expect(new Set(months).size).toBe(months.length);
    expect(series[indices[indices.length - 1]].date).toBe('2026-12-30');
  });
});
