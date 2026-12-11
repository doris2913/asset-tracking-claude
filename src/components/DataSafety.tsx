'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/i18n';
import { STORAGE_ERROR_EVENT } from '@/hooks/useLocalStorage';
import {
  BACKUP_REMINDER_DAYS,
  daysSince,
  downloadJson,
  getLastBackupDate,
  localDateString,
  requestPersistentStorage,
} from '@/lib/backup';

// Shown on every page. Asks the browser to keep storage, and warns loudly when
// a save fails so the unsaved data can be downloaded before it is lost.
export function StorageGuard() {
  const { t } = useI18n();
  const [failed, setFailed] = useState<{ key: string; value?: string } | null>(null);

  useEffect(() => {
    requestPersistentStorage();

    const onError = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string; value?: string }>).detail;
      setFailed({ key: detail?.key ?? '', value: detail?.value });
    };
    window.addEventListener(STORAGE_ERROR_EVENT, onError);
    return () => window.removeEventListener(STORAGE_ERROR_EVENT, onError);
  }, []);

  if (!failed) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-xl rounded-lg border border-red-300 bg-red-50 p-4 shadow-lg dark:border-red-700 dark:bg-red-900/80">
      <p className="font-semibold text-red-800 dark:text-red-100">{t.backup.storageErrorTitle}</p>
      <p className="mt-1 text-sm text-red-700 dark:text-red-200">{t.backup.storageErrorBody}</p>
      <div className="mt-3 flex gap-2">
        {failed.value && (
          <button
            className="btn btn-danger"
            onClick={() => downloadJson(failed.value!, `${failed.key}-unsaved-${localDateString()}.json`)}
          >
            {t.backup.downloadUnsaved}
          </button>
        )}
        <button className="btn btn-secondary" onClick={() => setFailed(null)}>
          {t.backup.dismiss}
        </button>
      </div>
    </div>
  );
}

const REMINDER_DISMISS_KEY = 'asset-tracker-backup-reminder-dismissed';

// Dashboard reminder when there is data and no backup in the last 30 days.
export function BackupReminder({ hasData }: { hasData: boolean }) {
  const { t } = useI18n();
  const [days, setDays] = useState<number | null | undefined>(undefined); // undefined = not loaded, null = never
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    const load = () => {
      const last = getLastBackupDate();
      setDays(last ? daysSince(last) : null);
    };
    load();
    try {
      setDismissed(window.sessionStorage.getItem(REMINDER_DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
    window.addEventListener('asset-tracker-backup-change', load);
    return () => window.removeEventListener('asset-tracker-backup-change', load);
  }, []);

  if (!hasData || dismissed || days === undefined) return null;
  if (days !== null && days < BACKUP_REMINDER_DAYS) return null;

  const message = days === null ? t.backup.reminderNever : t.backup.reminderDays.replace('{days}', String(days));

  return (
    <div className="mb-6 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-amber-700 dark:bg-amber-900/30">
      <p className="text-sm text-amber-800 dark:text-amber-200">{message}</p>
      <div className="flex gap-2">
        <Link href="/settings/" className="btn btn-primary whitespace-nowrap">
          {t.backup.reminderAction}
        </Link>
        <button
          className="btn btn-secondary"
          onClick={() => {
            try {
              window.sessionStorage.setItem(REMINDER_DISMISS_KEY, '1');
            } catch {
              // ignore
            }
            setDismissed(true);
          }}
        >
          {t.backup.dismiss}
        </button>
      </div>
    </div>
  );
}
