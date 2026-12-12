import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASSET_DATA_STORAGE_KEY } from '@/lib/storageKeys';
import { Asset } from '@/types';

const WORKER = 'https://my-proxy.example.workers.dev';

function fakeWindow() {
  const store = new Map<string, string>([[ASSET_DATA_STORAGE_KEY, JSON.stringify({ settings: { customCorsProxy: WORKER } })]]);
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  return { localStorage: storage, sessionStorage: { ...storage }, location: { hostname: 'doris2913.github.io' } };
}

function targetOf(call: unknown[]): string {
  const url = new URL(call[0] as string);
  return url.searchParams.get('url') || '';
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

async function loadModule() {
  vi.resetModules();
  return import('@/lib/fundNav');
}

describe('fund search and refresh through Anue (cnyes)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal('window', fakeWindow());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('searches Anue by name through the saved Worker', async () => {
    const fetchMock = vi.fn(async () =>
      json({ items: { data: [{ cnyesId: 'A36004', nav: 516.31, displayNameLocal: '<mark>安聯台灣科技</mark>基金', priceDate: 1796918400, classCurrencyLocal: '新台幣' }] } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { searchAllFunds } = await loadModule();
    const { records, fallback } = await searchAllFunds('安聯台灣科技');
    expect(fallback).toBe(false);
    expect(records.map((r) => [r.code, r.name, r.nav])).toEqual([['A36004', '安聯台灣科技基金', 516.31]]);
    const target = targetOf(fetchMock.mock.calls[0] as unknown[]);
    expect(target).toBe(
      `https://fund.api.cnyes.com/fund/api/v2/search/fund?fundName=${encodeURIComponent('安聯台灣科技')}&page=1`
    );
  });

  it('with several words, keeps only the funds whose name has all of them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      json({
        items: {
          data: [
            { cnyesId: 'A1', nav: 1, displayNameLocal: '安聯台灣科技基金', priceDate: 1 },
            { cnyesId: 'A2', nav: 1, displayNameLocal: '野村台灣科技基金', priceDate: 1 },
          ],
        },
      })
    ));
    const { searchAllFunds } = await loadModule();
    const { records } = await searchAllFunds('安聯 台灣科技');
    expect(records.map((r) => r.code)).toEqual(['A1']);
  });

  it('refreshes an Anue fund, keeping the comma of an offshore id', async () => {
    const fetchMock = vi.fn(async () =>
      json({ items: { cnyesId: 'B16,009', classCurrency: 'USD', displayNameLocal: 'X', priceDate: 1796918400, dayPrice: 12.5, nav: [12.5] } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const { refreshFundAssets } = await loadModule();
    const asset: Asset = {
      id: 'f1', name: '安聯收益成長', type: 'fund', value: 0, currency: 'USD', lastUpdated: '2026-12-01',
      shares: 10, fundSource: 'cnyes', fundCode: 'B16,009',
    };
    const result = await refreshFundAssets([asset]);
    expect(targetOf(fetchMock.mock.calls[0] as unknown[])).toBe('https://fund.api.cnyes.com/fund/api/v1/funds/B16,009/nav');
    expect(result.updated).toEqual(['安聯收益成長']);
    expect(result.updates.f1).toMatchObject({ nav: 12.5, currency: 'USD', value: 125, navDate: '2026-12-11' });
  });

  it('keeps the old NAV when Anue fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const { refreshFundAssets } = await loadModule();
    const asset: Asset = {
      id: 'f1', name: '安聯台灣科技', type: 'fund', value: 100, currency: 'TWD', lastUpdated: '2026-12-01',
      shares: 1, nav: 100, fundSource: 'cnyes', fundCode: 'A36004',
    };
    const result = await refreshFundAssets([asset]);
    expect(result.failed).toEqual(['安聯台灣科技']);
    expect(result.updates).toEqual({});
  });
});
