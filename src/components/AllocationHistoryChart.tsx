'use client';

import { useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { Snapshot, Currency } from '@/types';
import { useI18n } from '@/i18n';
import { useChartTheme } from '@/contexts/ChartThemeContext';
import { ChartRange } from '@/utils/chartRange';
import { buildAllocationChartConfig } from '@/utils/allocationChartConfig';
import ChartRangeButtons from '@/components/ChartRangeButtons';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

interface AllocationHistoryChartProps {
  snapshots: Snapshot[];
  currency: Currency;
}

export default function AllocationHistoryChart({ snapshots, currency }: AllocationHistoryChartProps) {
  const { t } = useI18n();
  const { theme } = useChartTheme();
  const [range, setRange] = useState<ChartRange>('1y');

  if (snapshots.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500 dark:text-gray-400">
        <div className="text-center">
          <p className="text-4xl mb-4">📊</p>
          <p>{t.dashboard.noChartData}</p>
        </div>
      </div>
    );
  }

  const { data, options } = buildAllocationChartConfig(
    snapshots,
    range,
    currency,
    t.assetTypes,
    theme.assetColors,
    t.chart.total
  );

  return (
    <div>
      <ChartRangeButtons range={range} onChange={setRange} />
      <div className="h-80">
        <Bar data={data} options={options as any} />
      </div>
    </div>
  );
}
