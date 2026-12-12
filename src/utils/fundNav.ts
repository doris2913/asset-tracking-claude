import { Asset, Currency, FundSource } from '@/types';

/**
 * Fund NAV (net asset value) parsing:
 * - All funds sold in Taiwan: Anue (鉅亨網, fund.api.cnyes.com) JSON, no key needed
 * - Domestic funds: SITCA (投信投顧公會) daily NAV file (full list on weekdays only)
 * - Offshore funds: TDCC (集保結算所) offshore fund NAV file
 *
 * Columns are found by their header names, not by position, so a reordered
 * or extended file still works.
 */

export interface FundNavRecord {
  source: FundSource;
  code: string;
  name: string;
  nav: number;
  date: string;      // YYYY-MM-DD
  currency: string;  // ISO code, e.g. TWD, USD, EUR
  isin?: string;
}

/** Decode file bytes: UTF-8 (BOM stripped) when valid, otherwise Big5. */
export function decodeCsvBytes(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      text = new TextDecoder('big5').decode(bytes);
    } catch {
      text = new TextDecoder('utf-8').decode(bytes);
    }
  }
  return text.replace(/^﻿/, '');
}

/** Parse CSV text into rows. Handles quoted fields, "" escapes and CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Normalize a date to YYYY-MM-DD. Accepts 20261207, 2026/12/07, 2026-12-07,
 * and ROC (民國) years such as 1151207 or 115/12/07.
 */
export function normalizeNavDate(raw: string): string | null {
  const value = raw.normalize('NFKC').trim();
  let year: number;
  let month: number;
  let day: number;

  let m = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = value.match(/^(\d{3})(\d{2})(\d{2})$/))) {
    [year, month, day] = [Number(m[1]) + 1911, Number(m[2]), Number(m[3])];
  } else if ((m = value.match(/^(\d{2,4})[/\-.](\d{1,2})[/\-.](\d{1,2})/))) {
    year = Number(m[1]);
    if (year < 1000) year += 1911;
    month = Number(m[2]);
    day = Number(m[3]);
  } else {
    return null;
  }

  if (year < 1950 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const CURRENCY_NAMES: Record<string, string> = {
  新臺幣: 'TWD',
  新台幣: 'TWD',
  臺幣: 'TWD',
  台幣: 'TWD',
  NTD: 'TWD',
  NT$: 'TWD',
  美元: 'USD',
  美金: 'USD',
  歐元: 'EUR',
  日圓: 'JPY',
  日幣: 'JPY',
  日元: 'JPY',
  人民幣: 'CNY',
  CNH: 'CNY',
  澳幣: 'AUD',
  澳元: 'AUD',
  紐幣: 'NZD',
  紐元: 'NZD',
  南非幣: 'ZAR',
  英鎊: 'GBP',
  港幣: 'HKD',
  加幣: 'CAD',
  加元: 'CAD',
  新加坡幣: 'SGD',
  瑞士法郎: 'CHF',
};

/** Normalize a currency name or code to an ISO code (default TWD when empty). */
export function normalizeCurrency(raw: string | undefined, fallback = 'TWD'): string {
  const value = (raw || '').normalize('NFKC').trim().toUpperCase();
  if (!value) return fallback;
  if (CURRENCY_NAMES[value]) return CURRENCY_NAMES[value];
  for (const [name, code] of Object.entries(CURRENCY_NAMES)) {
    if (value.includes(name)) return code;
  }
  const code = value.match(/[A-Z]{3}/);
  return code ? (code[0] === 'CNH' ? 'CNY' : code[0]) : fallback;
}

const COLUMN_ALIASES = {
  code: ['基金代號', '基金代碼', 'FUNDCODE', 'FUNDID'],
  name: ['基金名稱', '基金中文名稱', 'FUNDNAME'],
  nav: ['基金淨值(金額)', '基金淨值', '淨值', 'NAV'],
  date: ['日期', '淨值日期', '資料日期', 'DATE'],
  currency: ['計價幣別', '幣別', 'CURRENCY'],
  isin: ['ISINCODE', 'ISIN', '受益憑證代號'],
} as const;

type Column = keyof typeof COLUMN_ALIASES;

function normalizeHeader(cell: string): string {
  return cell.normalize('NFKC').replace(/^﻿/, '').replace(/["'\s]/g, '').toUpperCase();
}

function findColumns(header: string[]): Partial<Record<Column, number>> {
  const cells = header.map(normalizeHeader);
  const found: Partial<Record<Column, number>> = {};
  const used = new Set<number>();
  (Object.keys(COLUMN_ALIASES) as Column[]).forEach((column) => {
    const aliases = COLUMN_ALIASES[column].map(normalizeHeader);
    // Exact match first, in alias order, then a header containing the alias
    for (const alias of aliases) {
      const index = cells.findIndex((cell, i) => !used.has(i) && cell === alias);
      if (index >= 0) {
        found[column] = index;
        used.add(index);
        return;
      }
    }
    for (const alias of aliases) {
      const index = cells.findIndex((cell, i) => !used.has(i) && cell.includes(alias));
      if (index >= 0) {
        found[column] = index;
        used.add(index);
        return;
      }
    }
  });
  return found;
}

/**
 * Parse a NAV file into one record per fund code, keeping the latest date
 * when a file holds several days for the same fund.
 */
export function parseNavTable(text: string, source: FundSource): FundNavRecord[] {
  const rows = parseCsv(text);
  let headerIndex = -1;
  let columns: Partial<Record<Column, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const found = findColumns(rows[i]);
    if (found.code !== undefined && found.nav !== undefined && found.name !== undefined) {
      headerIndex = i;
      columns = found;
      break;
    }
  }
  if (headerIndex < 0) return [];

  const cell = (row: string[], column: Column) => {
    const index = columns[column];
    return index === undefined ? '' : (row[index] ?? '').trim();
  };

  // SITCA reuses one 基金代號 for funds of different companies, so the
  // 受益憑證代號 (ISIN) is the key when the file has one.
  const latest = new Map<string, FundNavRecord>();
  for (const row of rows.slice(headerIndex + 1)) {
    const code = cell(row, 'code');
    const name = cell(row, 'name');
    const nav = Number(cell(row, 'nav').replace(/,/g, ''));
    if (!code || !name || !Number.isFinite(nav) || nav <= 0) continue;
    const date = normalizeNavDate(cell(row, 'date')) || '';
    const isin = cell(row, 'isin') || undefined;
    const record: FundNavRecord = {
      source,
      code,
      name,
      nav,
      date,
      currency: normalizeCurrency(cell(row, 'currency')),
      ...(isin ? { isin } : {}),
    };
    const key = isin || code;
    const previous = latest.get(key);
    if (!previous || record.date >= previous.date) latest.set(key, record);
  }
  return Array.from(latest.values());
}

function normalizeQuery(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/**
 * Search by fund code, ISIN or name. Words separated by spaces must all
 * appear in the name. Exact code matches come first.
 */
export function searchFunds(records: FundNavRecord[], query: string, limit = 20): FundNavRecord[] {
  const words = query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const whole = normalizeQuery(query);

  const scored: Array<{ record: FundNavRecord; score: number }> = [];
  for (const record of records) {
    const code = normalizeQuery(record.code);
    const isin = normalizeQuery(record.isin || '');
    const name = normalizeQuery(record.name);
    let score = -1;
    if (code === whole || (isin && isin === whole)) score = 0;
    else if (code.startsWith(whole)) score = 1;
    else if (words.every((word) => name.includes(word))) score = 2;
    if (score >= 0) scored.push({ record, score });
  }
  scored.sort((a, b) => a.score - b.score || a.record.name.length - b.record.name.length);
  return scored.slice(0, limit).map((s) => s.record);
}

/** Find a fund by its ISIN (preferred, unique) or its code. */
export function findFundByCode(records: FundNavRecord[], code: string): FundNavRecord | undefined {
  const target = normalizeQuery(code);
  if (!target) return undefined;
  return (
    records.find((r) => r.isin && normalizeQuery(r.isin) === target) ||
    records.find((r) => normalizeQuery(r.code) === target)
  );
}

/** The code to save with a fund asset: the ISIN for SITCA (codes repeat there), else the code. */
export function fundCodeToSave(record: FundNavRecord): string {
  return record.source === 'sitca' && record.isin ? record.isin : record.code;
}

// ---------- Anue (鉅亨網) JSON ----------

/** A Unix time in seconds as a YYYY-MM-DD date in Taipei time. */
export function taipeiDateFromUnix(seconds: unknown): string {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return '';
  return new Date(value * 1000 + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function plainText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : '';
}

function positiveNumber(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace(/,/g, '')) : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parse Anue's fund search (GET /fund/api/v2/search/fund?fundName=…&page=1).
 * Names carry <mark> tags around the matched words, which are removed.
 */
export function parseCnyesSearch(json: unknown): FundNavRecord[] {
  const rows = (json as { items?: { data?: unknown } } | null)?.items?.data;
  if (!Array.isArray(rows)) return [];
  const records: FundNavRecord[] = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const code = plainText(row?.cnyesId);
    const name = plainText(row?.displayNameLocal);
    const nav = positiveNumber(row?.nav);
    if (!code || !name || nav === null) continue;
    records.push({
      source: 'cnyes',
      code,
      name,
      nav,
      date: taipeiDateFromUnix(row.priceDate),
      currency: normalizeCurrency(plainText(row.classCurrency) || plainText(row.classCurrencyLocal)),
    });
  }
  return records;
}

/** Parse one fund's NAV from Anue (GET /fund/api/v1/funds/{cnyesId}/nav). */
export function parseCnyesNav(json: unknown): FundNavRecord | null {
  const item = (json as { items?: Record<string, unknown> } | null)?.items;
  if (!item || typeof item !== 'object') return null;
  const code = plainText(item.cnyesId);
  const navList = Array.isArray(item.nav) ? item.nav : [];
  const nav = positiveNumber(item.dayPrice) ?? positiveNumber(navList[0]);
  if (!code || nav === null) return null;
  const isin = plainText(item.isin);
  return {
    source: 'cnyes',
    code,
    name: plainText(item.displayNameLocal) || code,
    nav,
    date: taipeiDateFromUnix(item.priceDate),
    currency: normalizeCurrency(plainText(item.classCurrency) || plainText(item.classCurrencyName)),
    ...(isin ? { isin } : {}),
  };
}

/** The longest word of a query, sent to Anue's name search (it matches one phrase). */
export function cnyesSearchTerm(query: string): string {
  const words = query.normalize('NFKC').trim().split(/\s+/).filter(Boolean);
  return words.reduce((longest, word) => (word.length > longest.length ? word : longest), '');
}

/**
 * The asset is kept in TWD or USD. USD funds stay in USD; funds priced in
 * any other currency are converted to TWD.
 */
export function fundAssetCurrency(navCurrency: string): Currency {
  return normalizeCurrency(navCurrency) === 'USD' ? 'USD' : 'TWD';
}

/** True when the NAV currency needs converting to the asset currency. */
export function needsFxRate(navCurrency: string): boolean {
  const code = normalizeCurrency(navCurrency);
  return code !== 'TWD' && code !== 'USD';
}

/** Value of a fund holding in the asset currency. */
export function fundValue(units: number, nav: number, fxRate = 1): number {
  if (!Number.isFinite(units) || !Number.isFinite(nav) || !Number.isFinite(fxRate)) return 0;
  return Math.round(units * nav * fxRate * 100) / 100;
}

/**
 * Updated fields for a fund asset after a new NAV. `fxRate` is how many TWD
 * one unit of the NAV currency is worth; it is only used when the NAV
 * currency is neither TWD nor USD.
 */
export function applyFundQuote(
  asset: Asset,
  record: FundNavRecord,
  fxRate?: number
): Partial<Asset> | null {
  const units = asset.shares || 0;
  const rate = needsFxRate(record.currency) ? fxRate : 1;
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null;
  return {
    nav: record.nav,
    navDate: record.date || undefined,
    navCurrency: record.currency,
    navFxRate: rate,
    currency: fundAssetCurrency(record.currency),
    value: fundValue(units, record.nav, rate),
  };
}
