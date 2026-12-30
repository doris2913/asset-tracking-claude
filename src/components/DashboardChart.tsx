'use client';

import { useMemo, useRef, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { ChartDataPoint, Currency } from '@/types';
import { formatCurrency } from '@/utils/calculations';
import { useI18n } from '@/i18n';
import { useChartTheme } from '@/contexts/ChartThemeContext';
import {
  CHART_RANGES,
  ChartRange,
  POINT_DOT_THRESHOLD,
  formatTick,
  monthTicks,
  parseChartDate,
  selectChartIndices,
} from '@/utils/chartRange';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface DashboardChartProps {
  snapshotValues: ChartDataPoint[];
  currentValues: ChartDataPoint[];
  movingAverage3M: ChartDataPoint[];
  movingAverage1Y: ChartDataPoint[];
  currency: Currency;
}

export default function DashboardChart({
  snapshotValues,
  currentValues,
  movingAverage3M,
  movingAverage1Y,
  currency,
}: DashboardChartProps) {
  const chartRef = useRef<ChartJS<'line'>>(null);
  const { t } = useI18n();
  const { theme } = useChartTheme();
  const lineColors = theme.lineColors;
  const [range, setRange] = useState<ChartRange>('1y');

  // Display-only filtering: stored snapshots are never changed.
  const indices = useMemo(
    () => selectChartIndices(snapshotValues.map((p) => p.date), range),
    [snapshotValues, range]
  );

  if (snapshotValues.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500 dark:text-gray-400">
        <div className="text-center">
          <p className="text-4xl mb-4">📊</p>
          <p>{t.dashboard.noChartData}</p>
        </div>
      </div>
    );
  }

  const pick = (series: ChartDataPoint[]) =>
    indices
      .filter((i) => series[i] !== undefined)
      .map((i) => ({ x: parseChartDate(series[i].date).getTime(), y: series[i].value }));

  // Store full dates for tooltip display
  const fullDates = indices.map((i) => snapshotValues[i].date);
  const xs = indices.map((i) => parseChartDate(snapshotValues[i].date).getTime());
  const xMin = xs.length > 0 ? xs[0] : 0;
  const xMax = xs.length > 0 ? xs[xs.length - 1] : 0;
  const { ticks: tickValues, stepMonths } = monthTicks(xMin, xMax);

  // Many points: lines only, values still shown on hover.
  const showDots = indices.length <= POINT_DOT_THRESHOLD;
  const radius = (r: number) => (showDots ? r : 0);

  const rangeLabels: Record<ChartRange, string> = {
    '1y': t.chart.range1Y,
    '3y': t.chart.range3Y,
    all: t.chart.rangeAll,
  };

  const data = {
    datasets: [
      {
        label: t.chart.snapshotValue,
        data: pick(snapshotValues),
        borderColor: lineColors.snapshotValue,
        backgroundColor: lineColors.snapshotValueBg,
        fill: true,
        tension: 0.4,
        pointRadius: radius(4),
        pointHoverRadius: 6,
      },
      {
        label: t.chart.currentValue,
        data: pick(currentValues),
        borderColor: lineColors.currentValue,
        backgroundColor: 'transparent',
        tension: 0.4,
        pointRadius: radius(3),
        pointHoverRadius: 5,
        borderWidth: 2,
      },
      {
        label: t.chart.movingAverage3M,
        data: pick(movingAverage3M),
        borderColor: lineColors.movingAverage3M,
        backgroundColor: 'transparent',
        borderDash: [5, 5],
        tension: 0.4,
        pointRadius: radius(2),
        pointHoverRadius: 4,
      },
      {
        label: t.chart.movingAverage1Y,
        data: pick(movingAverage1Y),
        borderColor: lineColors.movingAverage1Y,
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
            const index = context[0].dataIndex;
            const date = fullDates[index];
            if (date) {
              const d = new Date(date);
              return d.toLocaleDateString('zh-TW', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              });
            }
            return formatTick(context[0].parsed.x, 0);
          },
          label: function (context: any) {
            const value = context.raw as number;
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
            return formatCurrency(value, currency);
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
          axis.ticks = tickValues.map((value) => ({ value }));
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

  return (
    <div>
      <div className="flex justify-end gap-1 mb-2" role="group" aria-label={t.chart.rangeLabel}>
        {CHART_RANGES.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRange(r)}
            aria-pressed={range === r}
            className={`px-3 py-1 text-sm rounded-md transition-colors ${
              range === r
                ? 'bg-blue-600 text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'
            }`}
          >
            {rangeLabels[r]}
          </button>
        ))}
      </div>
      <div className="h-80">
        <Line ref={chartRef} data={data} options={options} />
      </div>
    </div>
  );
}
