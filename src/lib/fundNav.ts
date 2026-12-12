'use client';

import { Asset, FundSource } from '@/types';
import { fetchWithProxy, fetchRateToTWD } from '@/lib/yahooFinance';
import {
  FundNavRecord,
  applyFundQuote,
  decodeCsvBytes,
  findFundByCode,
  needsFxRate,
  parseNavTable,
} from '@/utils/fundNav';

/**
 * Free NAV files (government open data, updated every business day).
 * These hosts must be in the Cloudflare Worker's ALLOWED_HOSTS.
 */
export const FUND_SOURCES: Record<FundSource, { urls: string[] }> = {
  // 投信投顧公會：國內投信基金每日淨值 (data.gov.tw 11109)
  sitca: {
    urls: [
      'https://www.sitca.org.tw/MemberK0000/F/03/nav.csv',
      'https://members.sitca.org.tw/OPF/K0000/files/F/03/nav.csv',
    ],
  },
  // 集保結算所：境外基金淨值 (opendata id 3-4)
  tdcc: {
    urls: ['https://opendata.tdcc.com.tw/getOD.ashx?id=3-4'],
  },
};

const CACHE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30000;
const cache = new Map<FundSource, { at: number; records: FundNavRecord[] }>();

/** Load all NAVs from one source (cached for 10 minutes). */
export async function loadFundNavs(source: FundSource, force = false): Promise<FundNavRecord[]> {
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

  const sources = Array.from(new Set(funds.map((f) => f.fundSource as FundSource)));
  const tables = new Map<FundSource, FundNavRecord[]>();
  await Promise.all(
    sources.map(async (source) => {
      try {
        tables.set(source, await loadFundNavs(source, true));
      } catch (error) {
        console.warn(`[Fund NAV] ${source} failed:`, error);
      }
    })
  );

  const fxRates = new Map<string, number | null>();
  for (const fund of funds) {
    const record = findFundByCode(tables.get(fund.fundSource as FundSource) || [], fund.fundCode as string);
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
