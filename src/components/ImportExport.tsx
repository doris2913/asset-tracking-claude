'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n';
import {
  backupFilename,
  downloadFromGist,
  downloadJson,
  getGistConfig,
  getLastBackupDate,
  getPreviousCopy,
  markBackedUp,
  PreviousCopy,
  setGistConfig,
  shareOrDownloadJson,
  uploadToGist,
} from '@/lib/backup';

interface ImportExportProps {
  onExport: () => string;
  onImport: (data: string) => boolean;
  onClear: () => boolean;
  onRestorePrevious: () => boolean;
}

// Convert sharing URLs to direct download URLs for supported services
function convertToDirectUrl(url: string): string {
  // Dropbox: change www.dropbox.com to dl.dropboxusercontent.com and ensure dl=1
  if (url.includes('dropbox.com')) {
    let directUrl = url.replace('www.dropbox.com', 'dl.dropboxusercontent.com');
    // Remove dl=0 if present and ensure dl=1
    directUrl = directUrl.replace(/[?&]dl=0/, '');
    if (!directUrl.includes('dl=1')) {
      directUrl += (directUrl.includes('?') ? '&' : '?') + 'dl=1';
    }
    return directUrl;
  }

  // GitHub Gist: convert to raw URL if needed
  if (url.includes('gist.github.com') && !url.includes('gist.githubusercontent.com')) {
    // Convert gist.github.com/user/id to raw format
    const gistMatch = url.match(/gist\.github\.com\/([^/]+)\/([^/]+)/);
    if (gistMatch) {
      return `https://gist.githubusercontent.com/${gistMatch[1]}/${gistMatch[2]}/raw`;
    }
  }

  return url;
}

export default function ImportExport({ onExport, onImport, onClear, onRestorePrevious }: ImportExportProps) {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importStatus, setImportStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [isLoadingUrl, setIsLoadingUrl] = useState(false);
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [lastBackup, setLastBackup] = useState<Date | null>(null);
  const [previousCopy, setPreviousCopy] = useState<PreviousCopy | null>(null);
  const [gistToken, setGistToken] = useState('');
  const [gistId, setGistId] = useState('');
  const [gistBusy, setGistBusy] = useState<'idle' | 'uploading' | 'downloading'>('idle');

  useEffect(() => {
    const load = () => {
      setLastBackup(getLastBackupDate());
      setPreviousCopy(getPreviousCopy());
    };
    load();
    const gist = getGistConfig();
    if (gist) {
      setGistToken(gist.token);
      setGistId(gist.gistId || '');
    }
    window.addEventListener('asset-tracker-backup-change', load);
    return () => window.removeEventListener('asset-tracker-backup-change', load);
  }, []);

  const showStatus = (status: 'success' | 'error', message: string, ms = 3000) => {
    setImportStatus(status);
    setStatusMessage(message);
    setTimeout(() => setImportStatus('idle'), ms);
  };

  // Every path that replaces data asks first; the hook keeps an undo copy.
  const confirmReplace = (message: string = t.backup.importConfirm) => confirm(message);

  const handleExport = () => {
    downloadJson(onExport(), backupFilename());
    markBackedUp();
    showStatus('success', t.settings.dataExported);
  };

  const handleShare = async () => {
    setIsSharing(true);
    try {
      const result = await shareOrDownloadJson(onExport(), backupFilename());
      if (result === 'cancelled') {
        showStatus('error', t.backup.backupCancelled);
      } else {
        markBackedUp();
        showStatus('success', result === 'shared' ? t.backup.backupShared : t.settings.dataExported);
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handleRestorePrevious = () => {
    if (!confirm(t.backup.restorePreviousConfirm)) return;
    if (onRestorePrevious()) {
      showStatus('success', t.backup.previousRestored);
    } else {
      showStatus('error', t.settings.importFailed);
    }
  };

  const saveGistSettings = (id: string = gistId) => {
    setGistConfig(gistToken ? { token: gistToken, gistId: id } : null);
  };

  const handleGistUpload = async () => {
    if (!gistToken.trim()) {
      showStatus('error', t.backup.gistNeedsToken);
      return;
    }
    setGistBusy('uploading');
    try {
      const id = await uploadToGist({ token: gistToken.trim(), gistId: gistId.trim() || undefined }, onExport());
      setGistId(id);
      saveGistSettings(id);
      markBackedUp();
      showStatus('success', t.backup.gistUploaded);
    } catch (error) {
      showStatus('error', t.backup.gistFailed.replace('{error}', error instanceof Error ? error.message : String(error)), 6000);
    } finally {
      setGistBusy('idle');
    }
  };

  const handleGistDownload = async () => {
    if (!gistToken.trim()) {
      showStatus('error', t.backup.gistNeedsToken);
      return;
    }
    if (!confirmReplace(t.backup.gistRestoreConfirm)) return;
    setGistBusy('downloading');
    try {
      const text = await downloadFromGist({ token: gistToken.trim(), gistId: gistId.trim() || undefined });
      if (onImport(text)) {
        showStatus('success', t.backup.gistRestored);
      } else {
        showStatus('error', t.settings.importFailed);
      }
    } catch (error) {
      showStatus('error', t.backup.gistFailed.replace('{error}', error instanceof Error ? error.message : String(error)), 6000);
    } finally {
      setGistBusy('idle');
    }
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirmReplace()) {
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    try {
      const text = await file.text();
      const success = onImport(text);

      if (success) {
        setImportStatus('success');
        setStatusMessage(t.settings.dataImported);
      } else {
        setImportStatus('error');
        setStatusMessage(t.settings.importFailed);
      }
    } catch (error) {
      setImportStatus('error');
      setStatusMessage(t.settings.readFileFailed);
    }

    // Reset file input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setTimeout(() => setImportStatus('idle'), 3000);
  };

  const handleClear = () => {
    if (confirm(t.settings.clearDataConfirm)) {
      if (onClear()) {
        showStatus('success', t.settings.dataCleared);
      } else {
        showStatus('error', t.backup.previousCopyFailed, 6000);
      }
    }
  };

  const handleLoadFromUrl = async () => {
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl) {
      setImportStatus('error');
      setStatusMessage(t.settings.invalidUrl);
      setTimeout(() => setImportStatus('idle'), 3000);
      return;
    }

    // Basic URL validation
    try {
      new URL(trimmedUrl);
    } catch {
      setImportStatus('error');
      setStatusMessage(t.settings.invalidUrl);
      setTimeout(() => setImportStatus('idle'), 3000);
      return;
    }

    if (!confirmReplace()) return;
    setIsLoadingUrl(true);

    try {
      // Convert sharing URLs to direct download format
      const downloadUrl = convertToDirectUrl(trimmedUrl);

      const response = await fetch(downloadUrl);
      if (!response.ok) {
        throw new Error(`HTTP error: ${response.status}`);
      }

      const text = await response.text();
      const success = onImport(text);

      if (success) {
        setImportStatus('success');
        setStatusMessage(t.settings.dataImported);
        setUrlInput('');
      } else {
        setImportStatus('error');
        setStatusMessage(t.settings.importFailed);
      }
    } catch (error) {
      console.error('Failed to load from URL:', error);
      setImportStatus('error');
      setStatusMessage(t.settings.urlLoadFailed);
    } finally {
      setIsLoadingUrl(false);
      setTimeout(() => setImportStatus('idle'), 3000);
    }
  };

  const handleLoadDemoData = async () => {
    if (!confirmReplace()) return;
    setIsLoadingDemo(true);

    try {
      // Construct URL with basePath for GitHub Pages
      const basePath = process.env.NODE_ENV === 'production'
        ? '/asset-tracking-claude'
        : '';
      const demoUrl = `${basePath}/mock.json`;

      const response = await fetch(demoUrl);
      if (!response.ok) {
        throw new Error(`HTTP error: ${response.status}`);
      }

      const text = await response.text();
      const success = onImport(text);

      if (success) {
        setImportStatus('success');
        setStatusMessage(t.settings.demoDataLoaded);
      } else {
        setImportStatus('error');
        setStatusMessage(t.settings.importFailed);
      }
    } catch (error) {
      console.error('Failed to load demo data:', error);
      setImportStatus('error');
      setStatusMessage(t.settings.demoLoadFailed);
    } finally {
      setIsLoadingDemo(false);
      setTimeout(() => setImportStatus('idle'), 3000);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <button onClick={handleExport} className="btn btn-primary">
          {t.settings.exportData}
        </button>
        <button onClick={handleImportClick} className="btn btn-secondary">
          {t.settings.importData}
        </button>
        <button
          onClick={handleShare}
          disabled={isSharing}
          className="btn btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
          title={t.backup.shareHint}
        >
          {t.backup.shareBackup}
        </button>
        <button onClick={handleClear} className="btn btn-danger">
          {t.settings.clearAllData}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400">
        {lastBackup
          ? t.backup.lastBackup.replace('{date}', lastBackup.toLocaleString())
          : t.backup.lastBackupNever}
        {' · '}
        {t.backup.shareHint}
      </p>

      {previousCopy && (
        <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-blue-800 dark:bg-blue-900/20">
          <div>
            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">{t.backup.previousCopyTitle}</h3>
            <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
              {t.backup.previousCopyBody
                .replace('{date}', new Date(previousCopy.savedAt).toLocaleString())
                .replace(
                  '{reason}',
                  previousCopy.reason === 'import' ? t.backup.previousCopyReasonImport : t.backup.previousCopyReasonClear
                )}
            </p>
          </div>
          <button onClick={handleRestorePrevious} className="btn btn-secondary whitespace-nowrap">
            {t.backup.restorePrevious}
          </button>
        </div>
      )}

      {/* GitHub Gist cloud backup */}
      <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-2">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">{t.backup.gistTitle}</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">{t.backup.gistHint}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className="label text-sm">{t.backup.gistToken}</label>
            <input
              type="password"
              autoComplete="off"
              value={gistToken}
              onChange={(e) => setGistToken(e.target.value)}
              onBlur={() => saveGistSettings()}
              className="input"
            />
          </div>
          <div>
            <label className="label text-sm">{t.backup.gistId}</label>
            <input
              type="text"
              value={gistId}
              onChange={(e) => setGistId(e.target.value)}
              onBlur={() => saveGistSettings()}
              className="input"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleGistUpload}
            disabled={gistBusy !== 'idle'}
            className="btn btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {gistBusy === 'uploading' ? t.backup.gistUploading : t.backup.gistUpload}
          </button>
          <button
            onClick={handleGistDownload}
            disabled={gistBusy !== 'idle' || !gistId.trim()}
            className="btn btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {gistBusy === 'downloading' ? t.backup.gistDownloading : t.backup.gistDownload}
          </button>
        </div>
      </div>

      {/* Demo Data Section */}
      <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
        <div className="flex items-start sm:items-center justify-between gap-4 flex-col sm:flex-row">
          <div className="flex-1">
            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {t.settings.tryDemoData}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {t.settings.demoDataDesc}
            </p>
          </div>
          <button
            onClick={handleLoadDemoData}
            disabled={isLoadingDemo}
            className="btn btn-secondary whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoadingDemo ? t.settings.loadingDemo : t.settings.loadDemoData}
          </button>
        </div>
      </div>

      {/* URL Import Section */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder={t.settings.urlPlaceholder}
          className="flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          disabled={isLoadingUrl}
        />
        <button
          onClick={handleLoadFromUrl}
          disabled={isLoadingUrl || !urlInput.trim()}
          className="btn btn-secondary whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isLoadingUrl ? t.settings.loadingFromUrl : t.settings.loadFromUrl}
        </button>
      </div>

      {importStatus !== 'idle' && (
        <div
          className={`p-3 rounded-lg ${
            importStatus === 'success'
              ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
              : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
          }`}
        >
          {statusMessage}
        </div>
      )}

      <p className="text-sm text-gray-500 dark:text-gray-400">
        {t.settings.dataNote}
      </p>
    </div>
  );
}
