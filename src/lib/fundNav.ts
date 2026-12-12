'use client';

import { Asset, FundSource } from '@/types';
import { fetchWithProxy, fetchRateToTWD } from '@/lib/yahooFinance';
import {
  FundNavRecord,
  applyFundQuote,
  cnyesSearchTerm,
  decodeCsvBytes,
  findFundByCode,
  needsFxRate,
  parseCnyesNav,
  parseCnyesSearch,
  parseNavTable,
  searchFunds,
} from '@/utils/fundNav';

/**
 * Where NAVs come from. These hosts must be in the Cloudflare Worker's ALLOWED_HOSTS.
 * - Anue (鉅亨網) answers per fund, covers domestic and offshore funds, every day.
 * - The two open data files are the fallback when Anue can't be reached.
 *   SITCA's file lists every domestic fund on weekdays but only a few dozen on weekends.
 */
export const CNYES_API = 'https://fund.api.cnyes.com/fund/api';

type FileSource = Exclude<FundSource, 'cnyes'>;

export const FUND_SOURCES: Record<FileSource, { urls: string[] }> = {
  // 投信投顧公會：國內投信基金每日淨值 (data.gov.tw 11109)
  sitca: {
    urls: ['https://www.sitca.org.tw/MemberK0000/F/03/nav.csv'],
  },
  // 集保結算所：境外基金淨值 (opendata id 3-4)
  tdcc: {
    urls: ['https://opendata.tdcc.com.tw/getOD.ashx?id=3-4'],
  },
};

const JSON_TIMEOUT_MS = 12000;

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Not JSON');
  }
}

/** Search Anue (鉅亨網) for funds by name; covers domestic and offshore funds. */
export async function searchCnyesFunds(query: string): Promise<FundNavRecord[]> {
  const term = cnyesSearchTerm(query);
  if (!term) return [];
  const url = `${CNYES_API}/v2/search/fund?fundName=${encodeURIComponent(term)}&page=1`;
  const records = await fetchWithProxy(url, async (response) => parseCnyesSearch(await readJson(response)), {
    timeoutMs: JSON_TIMEOUT_MS,
    label: 'Fund search',
  });
  // Anue matches one phrase; with several words, keep the funds that have all of them
  if (query.trim().split(/\s+/).length > 1) {
    const filtered = searchFunds(records, query);
    if (filtered.length > 0) return filtered;
  }
  return records;
}

/** Latest NAV of one fund from Anue (鉅亨網), by its Anue id (e.g. A36004, offshore ones contain a comma). */
export async function fetchCnyesNav(cnyesId: string): Promise<FundNavRecord | null> {
  // The id is sent as it is: Anue answers 404 when an offshore id's comma is encoded
  const url = `${CNYES_API}/v1/funds/${cnyesId.trim()}/nav`;
  return fetchWithProxy(url, async (response) => parseCnyesNav(await readJson(response)), {
    timeoutMs: JSON_TIMEOUT_MS,
    label: 'Fund NAV',
  });
}

/**
 * Search every source: Anue first; when Anue can't be reached, the SITCA and
 * TDCC files. Returns the records and whether the fallback was used.
 */
export async function searchAllFunds(query: string): Promise<{ records: FundNavRecord[]; fallback: boolean }> {
  try {
    return { records: await searchCnyesFunds(query), fallback: false };
  } catch (error) {
    console.warn('[Fund search] Anue failed, trying the open data files:', error);
  }
  const tables = await Promise.allSettled([loadFundNavs('sitca'), loadFundNavs('tdcc')]);
  const all = tables.flatMap((t) => (t.status === 'fulfilled' ? t.value : []));
  if (all.length === 0 && tables.every((t) => t.status === 'rejected')) {
    throw new Error('Could not reach any fund NAV source');
  }
  return { records: searchFunds(all, query), fallback: true };
}

const CACHE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30000;
const cache = new Map<FileSource, { at: number; records: FundNavRecord[] }>();

/** Load all NAVs from one source (cached for 10 minutes). */
export async function loadFundNavs(source: FileSource, force = false): Promise<FundNavRecord[]> {
  const cached = cache.get(source);
  if (!force && cached && Date.now() - cached.at < CACHE_MS) return cached.records;

  let lastError: Error | null = null;
  for (const url of FUND_SOURCES[source].urls) {
    try {
      const records = await fetchWithProxy(
        url,
        async (response) => {
          const parsed = parseNavTable(decodeCsvBytes(await response.arrayBuffer()), source);
          if (parsed.length === 0) throw new Error('No NAV rows found');
          return parsed;
        },
        { timeoutMs: FETCH_TIMEOUT_MS, accept: '*/*', label: 'Fund NAV' }
      );
      cache.set(source, { at: Date.now(), records });
      return records;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError || new Error('Could not load fund NAVs');
}

export interface FundRefreshResult {
  updates: Record<string, Partial<Asset>>;
  updated: string[];   // asset names
  failed: string[];    // asset names that kept their old NAV
}

/**
 * Fetch the latest NAV for every fund that has a source and code. Funds that
 * can't be found keep their old NAV and are listed in `failed`.
 */
export async function refreshFundAssets(assets: Asset[]): Promise<FundRefreshResult> {
  const funds = assets.filter((a) => a.type === 'fund' && a.fundSource && a.fundCode);
  const result: FundRefreshResult = { updates: {}, updated: [], failed: [] };
  if (funds.length === 0) return result;

  const fileSources = Array.from(
    new Set(funds.map((f) => f.fundSource as FundSource).filter((s): s is FileSource => s !== 'cnyes'))
  );
  const tables = new Map<FileSource, FundNavRecord[]>();
  const cnyesRecords = new Map<string, FundNavRecord | null>();
  await Promise.all([
    ...fileSources.map(async (source) => {
      try {
        tables.set(source, await loadFundNavs(source, true));
      } catch (error) {
        console.warn(`[Fund NAV] ${source} failed:`, error);
      }
    }),
    ...funds
      .filter((f) => f.fundSource === 'cnyes')
      .map(async (f) => {
        const id = f.fundCode as string;
        if (cnyesRecords.has(id)) return;
        cnyesRecords.set(id, null);
        try {
          cnyesRecords.set(id, await fetchCnyesNav(id));
        } catch (error) {
          console.warn(`[Fund NAV] Anue ${id} failed:`, error);
        }
      }),
  ]);

  const fxRates = new Map<string, number | null>();
  for (const fund of funds) {
    const record =
      fund.fundSource === 'cnyes'
        ? cnyesRecords.get(fund.fundCode as string) || undefined
        : findFundByCode(tables.get(fund.fundSource as FileSource) || [], fund.fundCode as string);
    if (!record) {
      result.failed.push(fund.name);
      continue;
    }
    let fxRate: number | undefined;
    if (needsFxRate(record.currency)) {
      if (!fxRates.has(record.currency)) fxRates.set(record.currency, await fetchRateToTWD(record.currency));
      fxRate = fxRates.get(record.currency) ?? undefined;
      // Keep the last rate when the new one can't be fetched and the currency is unchanged
      if (!fxRate && fund.navCurrency === record.currency && fund.navFxRate) fxRate = fund.navFxRate;
    }
    const update = applyFundQuote(fund, record, fxRate);
    if (!update) {
      result.failed.push(fund.name);
      continue;
    }
    result.updates[fund.id] = update;
    result.updated.push(fund.name);
  }
  return result;
}

/** Short status text for a fund refresh, e.g. "，基金 2 檔已更新（1 檔沒抓到，沿用舊淨值）". */
export function fundRefreshMessage(result: FundRefreshResult, zh: boolean): string {
  const parts: string[] = [];
  if (result.updated.length > 0) {
    parts.push(zh ? `基金 ${result.updated.length} 檔已更新` : `${result.updated.length} fund(s) updated`);
  }
  if (result.failed.length > 0) {
    parts.push(
      zh
        ? `基金沒抓到：${result.failed.join('、')}（沿用舊淨值）`
        : `funds not found: ${result.failed.join(', ')} (kept old NAV)`
    );
  }
  return parts.join(zh ? '，' : '; ');
}
