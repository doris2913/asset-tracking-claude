'use client';

import { useMemo, useState } from 'react';
import Navigation from '@/components/Navigation';
import { useAssetData } from '@/hooks/useAssetData';
import { useI18n } from '@/i18n';
import { Currency } from '@/types';
import { formatCurrency } from '@/utils/calculations';
import { buildYearlyReviews, YearReview } from '@/utils/yearlyReview';

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));
}

const shortDate = (date: string) => {
  const [y, m, d] = date.split('-');
  return `${y}/${Number(m)}/${Number(d)}`;
};

const signed = (value: number, currency: Currency) =>
  `${value >= 0 ? '+' : ''}${formatCurrency(value, currency)}`;

const pct = (share: number | null) => (share === null ? '—' : `${(share * 100).toFixed(1)}%`);

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'up' | 'down' }) {
  const color =
    tone === 'up' ? 'text-green-600 dark:text-green-400' : tone === 'down' ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white';
  return (
    <div className="rounded-lg bg-gray-50 dark:bg-gray-700/50 p-3" data-testid="review-tile">
      <div className="text-sm text-gray-600 dark:text-gray-400">{label}</div>
      <div className={`text-lg sm:text-xl font-semibold ${color}`}>{value}</div>
      {hint && <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">{hint}</div>}
    </div>
  );
}

function YearSection({ review, currency }: { review: YearReview; currency: Currency }) {
  const { t } = useI18n();
  const r = t.review;
  const a = review.analysis;
  const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : undefined);
  const bothPositive = a.newCapital >= 0 && a.investmentReturns >= 0 && a.newCapital + a.investmentReturns > 0;
  const savedShare = bothPositive ? a.newCapital / (a.newCapital + a.investmentReturns) : 0;

  return (
    <section className="space-y-6" aria-label={fill(r.yearTitle, { year: review.year })}>
      {a.partial && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
          {fill(r.partial, { from: shortDate(review.coveredFrom), to: shortDate(review.coveredTo) })}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Tile label={r.startNetWorth} value={formatCurrency(a.startValue, currency)} hint={shortDate(a.startDate)} />
        <Tile label={r.endNetWorth} value={formatCurrency(a.endValue, currency)} hint={shortDate(a.endDate)} />
        <Tile label={r.change} value={signed(a.totalGrowth, currency)} tone={tone(a.totalGrowth)} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Tile label={r.saved} value={signed(a.newCapital, currency)} hint={r.savedHint} tone={tone(a.newCapital)} />
        <Tile label={r.returns} value={signed(a.investmentReturns, currency)} hint={r.returnsHint} tone={tone(a.investmentReturns)} />
        <Tile
          label={r.returnRate}
          value={a.returnRate === null ? '—' : `${a.returnRate >= 0 ? '+' : ''}${(a.returnRate * 100).toFixed(1)}%`}
          hint={a.returnRate === null ? r.noRate : r.returnRateHint}
          tone={a.returnRate === null ? undefined : tone(a.returnRate)}
        />
      </div>
      {a.estimated && <p className="text-xs text-gray-500 dark:text-gray-400">{r.estimated}</p>}

      {bothPositive && (
        <div>
          <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{r.splitTitle}</h3>
          <div className="flex h-4 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" aria-hidden="true">
            <div className="bg-blue-500" style={{ width: `${savedShare * 100}%` }} />
            <div className="bg-green-500" style={{ width: `${(1 - savedShare) * 100}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-xs text-gray-600 dark:text-gray-400">
            <span>
              {r.splitSaved} {(savedShare * 100).toFixed(0)}%
            </span>
            <span>
              {r.splitReturns} {((1 - savedShare) * 100).toFixed(0)}%
            </span>
          </div>
        </div>
      )}

      <div>
        <h3 className="text-base font-semibold text-gray-900 dark:text-white">{r.allocationTitle}</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
          {fill(r.allocationFrom, { start: shortDate(review.startSnapshotDate), end: shortDate(review.endSnapshotDate) })}
        </p>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400">
              <th className="py-2 pr-2 font-medium">{r.type}</th>
              <th className="py-2 px-2 font-medium text-right">{r.start}</th>
              <th className="py-2 px-2 font-medium text-right">{r.end}</th>
              <th className="py-2 pl-2 font-medium text-right">{r.diff}</th>
            </tr>
          </thead>
          <tbody>
            {review.categories.map((c) => {
              const isLiability = c.type === 'liability';
              const diff =
                c.startShare !== null && c.endShare !== null ? (c.endShare - c.startShare) * 100 : null;
              return (
                <tr key={c.type} className="border-b border-gray-100 dark:border-gray-800" data-testid="review-row">
                  <td className="py-2 pr-2 text-gray-900 dark:text-white">{t.assetTypes[c.type]}</td>
                  <td className="py-2 px-2 text-right text-gray-700 dark:text-gray-300">
                    {isLiability ? formatCurrency(c.startValue, currency) : pct(c.startShare)}
                  </td>
                  <td className="py-2 px-2 text-right text-gray-700 dark:text-gray-300">
                    {isLiability ? formatCurrency(c.endValue, currency) : pct(c.endShare)}
                  </td>
                  <td className="py-2 pl-2 text-right text-gray-700 dark:text-gray-300">
                    {isLiability
                      ? signed(c.endValue - c.startValue, currency)
                      : diff === null
                      ? '—'
                      : `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {review.categories.some((c) => c.type === 'liability') && (
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{r.liabilityNote}</p>
        )}
      </div>
    </section>
  );
}

export default function ReviewPage() {
  const { snapshots, stockSplitEvents, stockPrices, isLoaded } = useAssetData();
  const { t } = useI18n();
  const [currency, setCurrency] = useState<Currency>('TWD');
  const reviews = useMemo(
    () => buildYearlyReviews(snapshots, { currency, splitEvents: stockSplitEvents, stockPrices }),
    [snapshots, currency, stockSplitEvents, stockPrices]
  );
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  const selected = reviews.find((r) => r.year === pickedYear) ?? reviews[0];

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <Navigation />
      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">{t.review.title}</h1>
            <p className="text-gray-600 dark:text-gray-400 mt-1 text-sm sm:text-base">{t.review.subtitle}</p>
          </div>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
            className="select w-24 text-sm"
            aria-label={t.common.currency}
          >
            <option value="TWD">TWD</option>
            <option value="USD">USD</option>
          </select>
        </div>

        {!isLoaded ? (
          <div className="text-gray-500">{t.common.loading}</div>
        ) : reviews.length === 0 || !selected ? (
          <div className="card text-gray-600 dark:text-gray-400">{t.review.needTwo}</div>
        ) : (
          <div className="card">
            <div className="flex flex-wrap gap-2 mb-6" role="group" aria-label={t.review.title}>
              {reviews.map((r) => (
                <button
                  key={r.year}
                  type="button"
                  onClick={() => setPickedYear(r.year)}
                  aria-pressed={r.year === selected.year}
                  className={`px-3 py-1 text-sm rounded-md transition-colors ${
                    r.year === selected.year
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600'
                  }`}
                >
                  {r.year}
                </button>
              ))}
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
              {fill(t.review.yearTitle, { year: selected.year })}
            </h2>
            <YearSection review={selected} currency={currency} />
          </div>
        )}
      </main>
    </div>
  );
}
