'use client';

import { useState } from 'react';
import { Asset, StockSplitEvent } from '@/types';
import { useI18n } from '@/i18n';
import { assetForSplit, ratioLabel, sharesWithRatio, sharesWithoutSplit } from '@/utils/stockSplits';

interface StockSplitLogProps {
  events: StockSplitEvent[];
  assets: Asset[];
  onUpdate: (id: string, changes: { date: string; ratio: number }, adjustShares: boolean) => void;
  onDelete: (id: string, revertShares: boolean) => void;
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '');
}

const shares = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 4 });

const inputClass =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';

function EditForm({
  event,
  asset,
  onSave,
  onCancel,
}: {
  event: StockSplitEvent;
  asset: Asset | undefined;
  onSave: (changes: { date: string; ratio: number }, adjustShares: boolean) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [date, setDate] = useState(event.date);
  // Same old : new form as when the split was applied.
  const [oldShares, setOldShares] = useState(event.ratio >= 1 ? 1 : Math.round(1 / event.ratio));
  const [newShares, setNewShares] = useState(event.ratio >= 1 ? event.ratio : 1);
  const [adjust, setAdjust] = useState(true);
  const ratio = newShares / oldShares;
  const valid = ratio > 0 && Number.isFinite(ratio) && !!date;
  const ratioChanged = valid && Math.abs(ratio - event.ratio) > 1e-9;

  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave({ date, ratio }, ratioChanged && !!asset && adjust);
      }}
    >
      <label className="block">
        <span className="block text-sm text-gray-700 dark:text-gray-300 mb-1">{t.stockSplit.splitDate}</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
      </label>
      <div>
        <span className="block text-sm text-gray-700 dark:text-gray-300 mb-1">{t.stockSplit.ratio}</span>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            step="any"
            aria-label={`${t.stockSplit.ratio} old`}
            value={oldShares}
            onChange={(e) => setOldShares(Number(e.target.value))}
            className={inputClass}
          />
          <span className="text-gray-500">→</span>
          <input
            type="number"
            min="0"
            step="any"
            aria-label={`${t.stockSplit.ratio} new`}
            value={newShares}
            onChange={(e) => setNewShares(Number(e.target.value))}
            className={inputClass}
          />
        </div>
      </div>
      {ratioChanged &&
        (asset ? (
          <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" className="mt-1" checked={adjust} onChange={(e) => setAdjust(e.target.checked)} />
            <span>
              {fill(t.stockSplit.adjustShares, {
                name: asset.name,
                from: shares(asset.shares!),
                to: shares(sharesWithRatio(asset.shares!, event.ratio, ratio)),
              })}
            </span>
          </label>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">{fill(t.stockSplit.notHeld, { symbol: event.symbol })}</p>
        ))}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={!valid}>
          {t.common.save}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {t.common.cancel}
        </button>
      </div>
    </form>
  );
}

function DeleteConfirm({
  event,
  asset,
  onConfirm,
  onCancel,
}: {
  event: StockSplitEvent;
  asset: Asset | undefined;
  onConfirm: (revertShares: boolean) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [revert, setRevert] = useState(true);
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-red-200 dark:border-red-800 p-3">
      <p className="font-medium text-gray-900 dark:text-white">{t.stockSplit.deleteTitle}</p>
      <p className="text-sm text-gray-600 dark:text-gray-400">{fill(t.stockSplit.deleteHint, { date: event.date })}</p>
      {asset ? (
        <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
          <input type="checkbox" className="mt-1" checked={revert} onChange={(e) => setRevert(e.target.checked)} />
          <span>
            {fill(t.stockSplit.revertShares, {
              name: asset.name,
              from: shares(asset.shares!),
              to: shares(sharesWithoutSplit(asset.shares!, event.ratio)),
            })}
          </span>
        </label>
      ) : (
        <p className="text-sm text-gray-500 dark:text-gray-400">{fill(t.stockSplit.notHeld, { symbol: event.symbol })}</p>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn btn-danger" onClick={() => onConfirm(!!asset && revert)}>
          {t.common.delete}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {t.common.cancel}
        </button>
      </div>
    </div>
  );
}

export default function StockSplitLog({ events, assets, onUpdate, onDelete }: StockSplitLogProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState<{ id: string; mode: 'edit' | 'delete' } | null>(null);
  const sorted = [...events].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{t.stockSplit.logHint}</p>
      <ul className="divide-y divide-gray-100 dark:divide-gray-800" aria-label={t.stockSplit.logTitle}>
        {sorted.map((event) => {
          const asset = assetForSplit(assets, event);
          const isOpen = open?.id === event.id;
          return (
            <li key={event.id} className="py-3" data-testid="split-row">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-gray-900 dark:text-white">
                    {event.assetName} <span className="text-gray-500 dark:text-gray-400">({event.symbol})</span>
                  </div>
                  <div className="text-sm text-gray-600 dark:text-gray-400">
                    {event.date} · {ratioLabel(event.ratio)} · {t.stockSplit.sharesBeforeAfter}{' '}
                    {shares(event.sharesBefore)} → {shares(event.sharesAfter)}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary text-sm"
                    onClick={() => setOpen(isOpen && open?.mode === 'edit' ? null : { id: event.id, mode: 'edit' })}
                  >
                    {t.common.edit}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary text-sm"
                    onClick={() => setOpen(isOpen && open?.mode === 'delete' ? null : { id: event.id, mode: 'delete' })}
                  >
                    {t.common.delete}
                  </button>
                </div>
              </div>
              {isOpen && open?.mode === 'edit' && (
                <EditForm
                  event={event}
                  asset={asset}
                  onCancel={() => setOpen(null)}
                  onSave={(changes, adjust) => {
                    onUpdate(event.id, changes, adjust);
                    setOpen(null);
                  }}
                />
              )}
              {isOpen && open?.mode === 'delete' && (
                <DeleteConfirm
                  event={event}
                  asset={asset}
                  onCancel={() => setOpen(null)}
                  onConfirm={(revert) => {
                    onDelete(event.id, revert);
                    setOpen(null);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
