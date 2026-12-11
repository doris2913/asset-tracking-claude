'use client';

// Backup helpers: local "undo" copy before an import or clear, share/download,
// backup reminders, and a private GitHub Gist as a free cloud backup.
//
// None of these keys are part of the exported app data, so the Gist token is
// never written into a backup file.

const LAST_BACKUP_KEY = 'asset-tracker-last-backup';
const PREVIOUS_DATA_KEY = 'asset-tracker-data-previous';
const GIST_CONFIG_KEY = 'asset-tracker-gist';
const GIST_FILENAME = 'asset-tracker-backup.json';

export const BACKUP_REMINDER_DAYS = 30;

// ---------- dates ----------

// Local calendar date (YYYY-MM-DD). toISOString() would give the UTC date,
// which is the previous day before 08:00 in Taiwan.
export function localDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function backupFilename(date: Date = new Date()): string {
  return `asset-tracker-backup-${localDateString(date)}.json`;
}

// ---------- last backup ----------

export function markBackedUp(date: Date = new Date()) {
  try {
    window.localStorage.setItem(LAST_BACKUP_KEY, date.toISOString());
    window.dispatchEvent(new CustomEvent('asset-tracker-backup-change'));
  } catch {
    // ignore
  }
}

export function getLastBackupDate(): Date | null {
  try {
    const value = window.localStorage.getItem(LAST_BACKUP_KEY);
    return value ? new Date(value) : null;
  } catch {
    return null;
  }
}

export function daysSince(date: Date, now: Date = new Date()): number {
  return Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
}

// ---------- download / share ----------

export function downloadJson(json: string, filename: string = backupFilename()) {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export type ShareResult = 'shared' | 'downloaded' | 'cancelled';

// Opens the system share sheet where supported (iPad/iPhone: save to Files,
// Google Drive, Dropbox, LINE...). Falls back to a normal download.
export async function shareOrDownloadJson(json: string, filename: string = backupFilename()): Promise<ShareResult> {
  const file = new File([json], filename, { type: 'application/json' });
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };

  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: filename });
      return 'shared';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to download on any other error.
    }
  }

  downloadJson(json, filename);
  return 'downloaded';
}

// ---------- previous copy (undo for import / clear) ----------

export interface PreviousCopy {
  savedAt: string;
  reason: 'import' | 'clear';
  data: string;
}

// Keeps one copy of the current data so an import or clear can be undone.
// If there is not enough storage for the copy, the copy is downloaded instead.
// Returns false only when neither worked.
export function savePreviousCopy(json: string, reason: PreviousCopy['reason']): boolean {
  const copy: PreviousCopy = { savedAt: new Date().toISOString(), reason, data: json };
  try {
    window.localStorage.setItem(PREVIOUS_DATA_KEY, JSON.stringify(copy));
    window.dispatchEvent(new CustomEvent('asset-tracker-backup-change'));
    return true;
  } catch {
    try {
      downloadJson(json, `asset-tracker-before-${reason}-${localDateString()}.json`);
      return true;
    } catch {
      return false;
    }
  }
}

export function getPreviousCopy(): PreviousCopy | null {
  try {
    const value = window.localStorage.getItem(PREVIOUS_DATA_KEY);
    return value ? (JSON.parse(value) as PreviousCopy) : null;
  } catch {
    return null;
  }
}

export function clearPreviousCopy() {
  try {
    window.localStorage.removeItem(PREVIOUS_DATA_KEY);
    window.dispatchEvent(new CustomEvent('asset-tracker-backup-change'));
  } catch {
    // ignore
  }
}

// ---------- persistent storage ----------

// Asks the browser not to clear this site's storage when space runs low.
// Safari may still decide on its own; adding the site to the Home Screen helps.
export async function requestPersistentStorage(): Promise<boolean | null> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // ignore
  }
  return null;
}

// ---------- GitHub Gist cloud backup ----------

export interface GistConfig {
  token: string;
  gistId?: string;
}

export function getGistConfig(): GistConfig | null {
  try {
    const value = window.localStorage.getItem(GIST_CONFIG_KEY);
    return value ? (JSON.parse(value) as GistConfig) : null;
  } catch {
    return null;
  }
}

export function setGistConfig(config: GistConfig | null) {
  if (config && config.token.trim()) {
    window.localStorage.setItem(
      GIST_CONFIG_KEY,
      JSON.stringify({ token: config.token.trim(), gistId: config.gistId?.trim() || undefined })
    );
  } else {
    window.localStorage.removeItem(GIST_CONFIG_KEY);
  }
}

function gistHeaders(token: string): HeadersInit {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function gistError(response: Response): Promise<Error> {
  if (response.status === 401) return new Error('GitHub token is invalid or expired');
  if (response.status === 403) return new Error('GitHub token has no Gist permission');
  if (response.status === 404) return new Error('Gist not found');
  return new Error(`GitHub error ${response.status}`);
}

// Creates a secret Gist the first time, then updates the same Gist.
// Returns the Gist id.
export async function uploadToGist(config: GistConfig, json: string): Promise<string> {
  const body = {
    description: 'Asset Tracker backup',
    files: { [GIST_FILENAME]: { content: json } },
  };

  const url = config.gistId ? `https://api.github.com/gists/${config.gistId}` : 'https://api.github.com/gists';
  const response = await fetch(url, {
    method: config.gistId ? 'PATCH' : 'POST',
    headers: { ...gistHeaders(config.token), 'Content-Type': 'application/json' },
    body: JSON.stringify(config.gistId ? body : { ...body, public: false }),
  });

  if (!response.ok) throw await gistError(response);
  const result = (await response.json()) as { id: string };
  return result.id;
}

export async function downloadFromGist(config: GistConfig): Promise<string> {
  if (!config.gistId) throw new Error('No Gist id yet. Upload a backup first.');

  const response = await fetch(`https://api.github.com/gists/${config.gistId}`, {
    headers: gistHeaders(config.token),
  });
  if (!response.ok) throw await gistError(response);

  const gist = (await response.json()) as {
    files: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
  };
  const file = gist.files[GIST_FILENAME];
  if (!file) throw new Error('Backup file not found in this Gist');

  // The API cuts off file content over about 1 MB; fetch the raw file then.
  if (file.truncated && file.raw_url) {
    const raw = await fetch(file.raw_url);
    if (!raw.ok) throw new Error(`GitHub error ${raw.status}`);
    return raw.text();
  }
  return file.content ?? '';
}
