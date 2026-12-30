// Builds the Chart.js data and options for the asset growth chart.
// Kept free of React so it can be tested with a real Chart.js instance.
import { toFont } from 'chart.js/helpers';
import { ChartDataPoint, Currency } from '@/types';
import { formatCurrency } from '@/utils/calculations';
import {
  ChartRange,
  POINT_DOT_THRESHOLD,
  fitMonthTicks,
  formatTick,
  parseChartDate,
  selectChartIndices,
} from '@/utils/chartRange';

export interface GrowthChartSeries {
  snapshotValues: ChartDataPoint[];
  currentValues: ChartDataPoint[];
  movingAverage3M: ChartDataPoint[];
  movingAverage1Y: ChartDataPoint[];
}

export interface GrowthChartLabels {
  snapshotValue: string;
  currentValue: string;
  movingAverage3M: string;
  movingAverage1Y: string;
}

export interface GrowthChartColors {
  snapshotValue: string;
  snapshotValueBg: string;
  currentValue: string;
  movingAverage3M: string;
  movingAverage1Y: string;
}

export function buildGrowthChartConfig(
  series: GrowthChartSeries,
  range: ChartRange,
  currency: Currency,
  labels: GrowthChartLabels,
  colors: GrowthChartColors
) {
  // Display-only filtering: stored snapshots are never changed.
  const indices = selectChartIndices(series.snapshotValues.map((p) => p.date), range);

  const pick = (points: ChartDataPoint[]) =>
    indices
      .filter((i) => points[i] !== undefined)
      .map((i) => ({ x: parseChartDate(points[i].date).getTime(), y: points[i].value }));

  // Full dates for the tooltip title, same order as the plotted points.
  const fullDates = indices.map((i) => series.snapshotValues[i].date);
  const xs = indices.map((i) => parseChartDate(series.snapshotValues[i].date).getTime());
  const xMin = xs.length > 0 ? xs[0] : 0;
  const xMax = xs.length > 0 ? xs[xs.length - 1] : 0;
  // Chosen when the axis knows its pixel width (see afterBuildTicks), so
  // labels never overlap on a narrow phone screen.
  let stepMonths = 1;

  // Many points: lines only, values still shown on hover.
  const showDots = indices.length <= POINT_DOT_THRESHOLD;
  const radius = (r: number) => (showDots ? r : 0);

  const data = {
    datasets: [
      {
        label: labels.snapshotValue,
        data: pick(series.snapshotValues),
        borderColor: colors.snapshotValue,
        backgroundColor: colors.snapshotValueBg,
        fill: true,
        tension: 0.4,
        pointRadius: radius(4),
        pointHoverRadius: 6,
      },
      {
        label: labels.currentValue,
        data: pick(series.currentValues),
        borderColor: colors.currentValue,
        backgroundColor: 'transparent',
        tension: 0.4,
        pointRadius: radius(3),
        pointHoverRadius: 5,
        borderWidth: 2,
      },
      {
        label: labels.movingAverage3M,
        data: pick(series.movingAverage3M),
        borderColor: colors.movingAverage3M,
        backgroundColor: 'transparent',
        borderDash: [5, 5],
        tension: 0.4,
        pointRadius: radius(2),
        pointHoverRadius: 4,
      },
      {
        label: labels.movingAverage1Y,
        data: pick(series.movingAverage1Y),
        borderColor: colors.movingAverage1Y,
        backgroundColor: 'transparent',
        borderDash: [10, 5],
        tension: 0.4,
        pointRadius: radius(2),
        pointHoverRadius: 4,
      },
    ],
  };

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
          padding: 20,
        },
      },
      tooltip: {
        callbacks: {
          title: function (context: any) {
            const date = fullDates[context[0].dataIndex];
            if (date) {
              return parseChartDate(date).toLocaleDateString('zh-TW', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              });
            }
            return formatTick(context[0].parsed.x, 0);
          },
          label: function (context: any) {
            // Points are {x, y} objects, so the value is parsed.y, not raw.
            const value = context.parsed.y as number;
            return `${context.dataset.label}: ${formatCurrency(value, currency)}`;
          },
        },
      },
    },
    scales: {
      y: {
        beginAtZero: false,
        ticks: {
          callback: function (value: any) {
            return formatCurrency(Number(value), currency);
          },
        },
        grid: {
          color: 'rgba(0, 0, 0, 0.05)',
        },
      },
      x: {
        type: 'linear' as const,
        min: xMin,
        max: xMax,
        afterBuildTicks: (axis: any) => {
          const ctx = axis.ctx as CanvasRenderingContext2D | undefined;
          const font = toFont(axis.options?.ticks?.font);
          const measure = (label: string) => {
            if (!ctx) return label.length * font.size * 0.6;
            ctx.save();
            ctx.font = font.string;
            const w = ctx.measureText(label).width;
            ctx.restore();
            return w;
          };
          const fitted = fitMonthTicks(xMin, xMax, axis.width, measure);
          stepMonths = fitted.stepMonths;
          axis.ticks = fitted.ticks.map((value) => ({ value }));
        },
        ticks: {
          callback: function (value: any) {
            return formatTick(Number(value), stepMonths);
          },
          maxRotation: 0,
        },
        grid: {
          display: false,
        },
      },
    },
  };

  return { data, options, indices, showDots };
}
