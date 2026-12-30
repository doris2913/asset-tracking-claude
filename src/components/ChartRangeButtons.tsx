'use client';

import { useI18n } from '@/i18n';
import { CHART_RANGES, ChartRange } from '@/utils/chartRange';

// 1 年 / 3 年 / 全部 buttons shared by the dashboard charts.
export default function ChartRangeButtons({
  range,
  onChange,
}: {
  range: ChartRange;
  onChange: (range: ChartRange) => void;
}) {
  const { t } = useI18n();
  const labels: Record<ChartRange, string> = {
    '1y': t.chart.range1Y,
    '3y': t.chart.range3Y,
    all: t.chart.rangeAll,
  };
  return (
    <div className="flex justify-end gap-1 mb-2" role="group" aria-label={t.chart.rangeLabel}>
      {CHART_RANGES.map((r) => (
        <button
          key={r}
          type="button"
          onClick={() => onChange(r)}
          aria-pressed={range === r}
          className={`px-3 py-1 text-sm rounded-md transition-colors ${
            range === r
              ? 'bg-blue-600 text-white'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'
          }`}
        >
          {labels[r]}
        </button>
      ))}
    </div>
  );
}
