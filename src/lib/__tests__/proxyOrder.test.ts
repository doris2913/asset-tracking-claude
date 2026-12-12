import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASSET_DATA_STORAGE_KEY } from '@/lib/storageKeys';

const WORKER = 'https://my-proxy.example.workers.dev';

function fakeWindow(saved: unknown) {
  const store = new Map<string, string>();
  if (saved !== undefined) store.set(ASSET_DATA_STORAGE_KEY, JSON.stringify(saved));
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  return { localStorage: storage, sessionStorage: { ...storage }, location: { hostname: 'doris2913.github.io' } };
}

// Fresh module each time, so nothing has called setCustomCorsProxy yet
async function loadModule() {
  vi.resetModules();
  return import('@/lib/yahooFinance');
}

describe('custom proxy from saved settings', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('puts the saved Worker first without setCustomCorsProxy being called', async () => {
    vi.stubGlobal('window', fakeWindow({ settings: { customCorsProxy: `${WORKER}/` } }));
    const { getProxyOrder } = await loadModule();
    expect(getProxyOrder()[0]).toBe(`${WORKER}/?url=`);
  });

  it('sends fund file downloads through the saved Worker', async () => {
    vi.stubGlobal('window', fakeWindow({ settings: { customCorsProxy: WORKER } }));
    const fetchMock = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchWithProxy } = await loadModule();
    const target = 'https://opendata.tdcc.com.tw/getOD.ashx?id=3-4';
    await fetchWithProxy(target, (r) => r.text());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(`${WORKER}/?url=${encodeURIComponent(target)}`);
  });

  it('a proxy set for the session takes precedence over the saved one', async () => {
    vi.stubGlobal('window', fakeWindow({ settings: { customCorsProxy: WORKER } }));
    const { getProxyOrder, setCustomCorsProxy } = await loadModule();
    setCustomCorsProxy('https://other.example.dev');
    expect(getProxyOrder()[0]).toBe('https://other.example.dev/?url=');
  });

  it('uses only public proxies when nothing is saved', async () => {
    vi.stubGlobal('window', fakeWindow(undefined));
    const { getProxyOrder } = await loadModule();
    expect(getProxyOrder().every((p) => !p.includes('workers.dev'))).toBe(true);
  });

  it('ignores unreadable saved data', async () => {
    const win = fakeWindow(undefined);
    win.localStorage.setItem(ASSET_DATA_STORAGE_KEY, '{not json');
    vi.stubGlobal('window', win);
    const { getSavedCustomCorsProxy } = await loadModule();
    expect(getSavedCustomCorsProxy()).toBeNull();
  });
});
