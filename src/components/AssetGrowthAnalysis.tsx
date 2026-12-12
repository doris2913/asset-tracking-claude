'use client';

import { useState, useMemo, useEffect } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { Snapshot, Currency, StockPrice, StockSplitEvent } from '@/types';
import { formatCurrency, localDateString } from '@/utils/calculations';
import {
  analyzeByYear,
  analyzeRange,
  buildGrowthTimeline,
  cumulativeSeries,
  RangeAnalysis,
} from '@/utils/growthAnalysis';
import { useI18n } from '@/i18n';
import { useChartTheme } from '@/contexts/ChartThemeContext';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler);

const NO_SPLITS: StockSplitEvent[] = [];
const NO_PRICES: Record<string, StockPrice> = {};

type Tab = 'years' | 'range' | 'cumulative';

interface AssetGrowthAnalysisProps {
  snapshots: Snapshot[];
  currency: Currency;
  stockSplitEvents?: StockSplitEvent[];
  stockPrices?: Record<string, StockPrice>;
}

const formatPercent = (rate: number | null) =>
  rate === null ? '—' : `${rate >= 0 ? '+' : ''}${(rate * 100).toFixed(1)}%`;

const signed = (value: number, currency: Currency) =>
  `${value >= 0 ? '+' : ''}${formatCurrency(value, currency)}`;

const shortDate = (date: string) => {
  const [y, m, d] = date.split('-');
  return `${y}/${Number(m)}/${Number(d)}`;
};

export default function AssetGrowthAnalysis({
  snapshots,
  currency,
  stockSplitEvents = NO_SPLITS,
  stockPrices = NO_PRICES,
}: AssetGrowthAnalysisProps) {
  const { language } = useI18n();
  const zh = language === 'zh-TW';
  const { theme } = useChartTheme();
  const [tab, setTab] = useState<Tab>('years');

  const L = {
    years: zh ? '年度' : 'By year',
    range: zh ? '自訂期間' : 'Custom range',
    cumulative: zh ? '累計' : 'Cumulative',
    saved: zh ? '實際存入' : 'Money put in',
    returns: zh ? '投資損益' : 'Investment gain',
    returnRate: zh ? '報酬率' : 'Return',
    annualized: zh ? '年化報酬率' : 'Annualized',
    startValue: zh ? '期初資產' : 'Start value',
    endValue: zh ? '期末資產' : 'End value',
    totalGrowth: zh ? '總成長' : 'Total change',
    yearEnd: zh ? '年底資產' : 'Year-end value',
    estimated: zh ? '含估算' : 'Estimated',
    from: zh ? '開始' : 'From',
    to: zh ? '結束' : 'To',
    thisYear: zh ? '今年' : 'This year',
    lastYear: zh ? '近一年' : 'Last 12 months',
    all: zh ? '全部' : 'All',
    lastPeriod: zh ? '最近一期' : 'Latest period',
    noData: zh ? '需要至少 2 個快照才能進行分析' : 'Need at least 2 snapshots for analysis',
    noRange: zh ? '這段期間沒有快照資料，請選快照涵蓋的日期。' : 'No snapshots cover this range.',
    principal: zh ? '本金（期初＋累計存入）' : 'Principal (start + money put in)',
    total: zh ? '總資產' : 'Total value',
    cumulativeReturns: zh ? '累計投資損益' : 'Total investment gain',
    cumulativeSaved: zh ? '累計存入' : 'Total money put in',
  };

  const timeline = useMemo(
    () => buildGrowthTimeline(snapshots, { currency, splitEvents: stockSplitEvents, stockPrices }),
    [snapshots, currency, stockSplitEvents, stockPrices]
  );
  const years = useMemo(() => analyzeByYear(timeline), [timeline]);
  const series = useMemo(() => cumulativeSeries(timeline), [timeline]);

  const firstDate = timeline.snapshots[0]?.date.split('T')[0] ?? '';
  const lastDate = timeline.snapshots[timeline.snapshots.length - 1]?.date.split('T')[0] ?? '';

  const [from, setFrom] = useState(firstDate);
  const [to, setTo] = useState(lastDate);
  useEffect(() => {
    setFrom(firstDate);
    setTo(lastDate);
  }, [firstDate, lastDate]);

  const range = useMemo(() => analyzeRange(timeline, from, to), [timeline, from, to]);
  const allTime = useMemo(() => analyzeRange(timeline, firstDate, lastDate), [timeline, firstDate, lastDate]);

  if (timeline.snapshots.length < 2) {
    return (
      <div className="text-center py-8 text-gray-500 dark:text-gray-400">
        <p className="text-4xl mb-4">📊</p>
        <p>{L.noData}</p>
      </div>
    );
  }

  const setQuickRange = (kind: 'thisYear' | 'lastYear' | 'all' | 'lastPeriod') => {
    const today = localDateString();
    if (kind === 'all') {
      setFrom(firstDate);
      setTo(lastDate);
    } else if (kind === 'thisYear') {
      setFrom(`${today.slice(0, 4)}-01-01`);
      setTo(lastDate);
    } else if (kind === 'lastYear') {
      const y = Number(lastDate.slice(0, 4)) - 1;
      setFrom(`${y}${lastDate.slice(4)}`);
      setTo(lastDate);
    } else {
      const n = timeline.snapshots.length;
      setFrom(timeline.snapshots[n - 2].date.split('T')[0]);
      setTo(lastDate);
    }
  };

  const tabButton = (value: Tab, label: string) => (
    <button
      key={value}
      onClick={() => setTab(value)}
      className={`flex-1 px-3 py-2 text-sm font-medium rounded-md transition-colors ${
        tab === value
          ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
          : 'text-gray-600 dark:text-gray-400'
      }`}
    >
      {label}
    </button>
  );

  const valueColor = (v: number | null, positive = 'text-green-600 dark:text-green-400') =>
    v === null ? 'text-gray-500' : v >= 0 ? positive : 'text-red-600 dark:text-red-400';

  const Stat = ({ label, value, className = '' }: { label: string; value: string; className?: string }) => (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-3">
      <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
      <p className={`text-lg font-bold ${className || 'text-gray-900 dark:text-white'}`}>{value}</p>
    </div>
  );

  const RangeSummary = ({ r }: { r: RangeAnalysis }) => (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Stat label={L.startValue} value={formatCurrency(r.startValue, currency)} />
        <Stat label={L.endValue} value={formatCurrency(r.endValue, currency)} />
        <Stat
          label={L.totalGrowth}
          value={signed(r.totalGrowth, currency)}
          className={valueColor(r.totalGrowth)}
        />
        <Stat
          label={`💰 ${L.saved}`}
          value={signed(r.newCapital, currency)}
          className={valueColor(r.newCapital, 'text-blue-600 dark:text-blue-400')}
        />
        <Stat
          label={`📈 ${L.returns}`}
          value={signed(r.investmentReturns, currency)}
          className={valueColor(r.investmentReturns)}
        />
        <Stat
          label={r.annualizedReturn !== null ? `${L.returnRate}（${L.annualized} ${formatPercent(r.annualizedReturn)}）` : L.returnRate}
          value={formatPercent(r.returnRate)}
          className={valueColor(r.returnRate)}
        />
      </div>
      {r.estimated && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {zh
            ? '* 開始或結束日落在兩次快照之間，該段依天數比例估算。'
            : '* The start or end falls between snapshots; that part is estimated by days.'}
        </p>
      )}
    </div>
  );

  return (
    <div>
      <div className="flex gap-1 p-1 mb-4 bg-gray-100 dark:bg-gray-800 rounded-lg">
        {tabButton('years', L.years)}
        {tabButton('range', L.range)}
        {tabButton('cumulative', L.cumulative)}
      </div>

      {tab === 'years' && (
        <div className="space-y-3">
          {years.map((y) => (
            <div key={y.year} className="border border-gray-200 dark:border-gray-700 rounded-lg p-3">
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="font-semibold text-gray-900 dark:text-white">
                  {y.year}
                  {y.partial && (
                    <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">
                      {shortDate(y.startDate)} – {shortDate(y.endDate)}
                    </span>
                  )}
                </h3>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {L.yearEnd} {formatCurrency(y.endValue, currency)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{L.saved}</p>
                  <p className={`font-bold ${valueColor(y.newCapital, 'text-blue-600 dark:text-blue-400')}`}>
                    {signed(y.newCapital, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{L.returns}</p>
                  <p className={`font-bold ${valueColor(y.investmentReturns)}`}>{signed(y.investmentReturns, currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">{L.returnRate}</p>
                  <p className={`font-bold ${valueColor(y.returnRate)}`}>{formatPercent(y.returnRate)}</p>
                </div>
              </div>
              {y.estimated && (
                <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
                  {zh ? '* 跨年的快照期間依天數拆分，屬估算。' : '* A snapshot period crossing the year is split by days (estimate).'}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'range' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['thisYear', L.thisYear],
                ['lastYear', L.lastYear],
                ['lastPeriod', L.lastPeriod],
                ['all', L.all],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                onClick={() => setQuickRange(kind)}
                className="px-3 py-1 text-sm rounded-full border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-md">
            <label className="text-sm text-gray-700 dark:text-gray-300">
              {L.from}
              <input
                type="date"
                className="input w-full mt-1"
                value={from}
                min={firstDate}
                max={lastDate}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="text-sm text-gray-700 dark:text-gray-300">
              {L.to}
              <input
                type="date"
                className="input w-full mt-1"
                value={to}
                min={firstDate}
                max={lastDate}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
          {range ? <RangeSummary r={range} /> : <p className="text-sm text-gray-500">{L.noRange}</p>}
        </div>
      )}

      {tab === 'cumulative' && (
        <div className="space-y-4">
          {allTime && (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Stat
                label={L.cumulativeSaved}
                value={signed(allTime.newCapital, currency)}
                className={valueColor(allTime.newCapital, 'text-blue-600 dark:text-blue-400')}
              />
              <Stat
                label={L.cumulativeReturns}
                value={signed(allTime.investmentReturns, currency)}
                className={valueColor(allTime.investmentReturns)}
              />
              <Stat
                label={allTime.annualizedReturn !== null ? L.annualized : L.returnRate}
                value={formatPercent(allTime.annualizedReturn ?? allTime.returnRate)}
                className={valueColor(allTime.annualizedReturn ?? allTime.returnRate)}
              />
            </div>
          )}
          <div className="h-64">
            <Line
              data={{
                labels: series.map((p) => shortDate(p.date)),
                datasets: [
                  {
                    label: L.total,
                    data: series.map((p) => p.value),
                    borderColor: theme.lineColors.currentValue,
                    backgroundColor: 'transparent',
                    tension: 0.3,
                    pointRadius: 2,
                  },
                  {
                    label: L.principal,
                    data: series.map((p) => series[0].value + p.newCapital),
                    borderColor: theme.lineColors.snapshotValue,
                    backgroundColor: theme.lineColors.snapshotValueBg,
                    fill: true,
                    tension: 0.3,
                    pointRadius: 2,
                  },
                ],
              }}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                  legend: { position: 'top', labels: { usePointStyle: true, padding: 12 } },
                  tooltip: {
                    callbacks: {
                      label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(Number(ctx.raw), currency)}`,
                      afterBody: (items) => {
                        const p = series[items[0].dataIndex];
                        return `${L.cumulativeReturns}: ${signed(p.investmentReturns, currency)}`;
                      },
                    },
                  },
                },
                scales: {
                  y: { ticks: { callback: (v) => formatCurrency(Number(v), currency) } },
                },
              }}
            />
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {zh ? '兩條線之間的差距就是累計投資損益。' : 'The gap between the lines is the total investment gain.'}
          </p>
        </div>
      )}

      <details className="mt-6 text-xs text-gray-500 dark:text-gray-400">
        <summary className="cursor-pointer">{zh ? '怎麼算的？' : 'How is this calculated?'}</summary>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          <li>
            {zh
              ? '實際存入：現金和國庫券的增減，加上買股票花的錢。新買的股數用那段期間的每日股價、以定期定額的方式估算成本。'
              : 'Money put in: changes in cash and T-bills, plus money spent on shares, estimated from daily prices in the period as fixed-amount buying.'}
          </li>
          <li>
            {zh
              ? '投資損益：股價漲跌、匯率變動和利息。現金或國庫券在資產裡填「預期報酬」當作利率，利息就會算成投資損益。'
              : 'Investment gain: price changes, exchange-rate changes and interest. Set an expected return on cash or T-bills as their interest rate to count interest as gain.'}
          </li>
          <li>
            {zh
              ? '每段相鄰快照分別計算再加總，所以期間中途買的股票，漲跌也會算進投資損益。'
              : 'Each period between consecutive snapshots is calculated and then added up.'}
          </li>
          <li>
            {zh
              ? '報酬率是時間加權報酬率，不受存入多少或何時存入影響，不同年份可以互相比較。'
              : 'The return is time-weighted, so the amount and timing of deposits do not affect it.'}
          </li>
          <li>
            {zh ? '每年年底拍一次快照，年度數字會最準。' : 'A snapshot at each year end makes yearly figures most accurate.'}
          </li>
        </ul>
      </details>
    </div>
  );
}
