'use client';

import { useRef, useState } from 'react';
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
import { useI18n } from '@/i18n';
import { useChartTheme } from '@/contexts/ChartThemeContext';
import { ChartRange } from '@/utils/chartRange';
import ChartRangeButtons from '@/components/ChartRangeButtons';
import { buildGrowthChartConfig } from '@/utils/growthChartConfig';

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

  const { data, options } = buildGrowthChartConfig(
    { snapshotValues, currentValues, movingAverage3M, movingAverage1Y },
    range,
    currency,
    {
      snapshotValue: t.chart.snapshotValue,
      currentValue: t.chart.currentValue,
      movingAverage3M: t.chart.movingAverage3M,
      movingAverage1Y: t.chart.movingAverage1Y,
    },
    lineColors
  );

  return (
    <div>
      <ChartRangeButtons range={range} onChange={setRange} />
      <div className="h-80">
        <Line ref={chartRef} data={data} options={options} />
      </div>
    </div>
  );
}
