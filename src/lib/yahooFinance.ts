'use client';

import { StockQuote, Currency } from '@/types';
import { parseStockSymbol } from '@/utils/calculations';
import { ASSET_DATA_STORAGE_KEY } from '@/lib/storageKeys';

// Yahoo Finance query endpoint (v8 chart API)
const YAHOO_FINANCE_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart';

// Free public CORS proxies, used only as a fallback.
// They are often slow, rate-limited or shut down, so the recommended setup is
// your own Cloudflare Worker (see docs/cloudflare-worker-proxy.js), entered in Settings.
// corsproxy.io is not listed: its free plan only works for development (localhost),
// and proxy.cors.sh requires an API key.
const PUBLIC_CORS_PROXIES = [
  'https://api.allorigins.win/raw?url=',
  'https://thingproxy.freeboard.io/fetch/',
];

const PROXY_TIMEOUT_MS = 8000;
const LAST_GOOD_PROXY_KEY = 'asset-tracker-last-good-proxy';

// Store custom proxy URL (can be set from settings)
let customCorsProxy: string | null = null;

// Normalize a user-entered proxy URL so the encoded target can be appended.
export function normalizeProxyUrl(proxyUrl: string): string {
  let url = proxyUrl.trim();
  if (url.endsWith('/')) {
    url = url.slice(0, -1);
  }
  if (url.endsWith('?url=') || url.endsWith('&url=')) {
    return url;
  }
  if (url.endsWith('?')) {
    return `${url}url=`;
  }
  if (url.includes('?')) {
    return `${url}&url=`;
  }
  return `${url}/?url=`;
}

// Set custom CORS proxy (e.g., from Cloudflare Worker)
export function setCustomCorsProxy(proxyUrl: string | undefined) {
  customCorsProxy = proxyUrl && proxyUrl.trim() ? normalizeProxyUrl(proxyUrl) : null;
}

// The custom proxy saved in Settings. Read straight from storage so every
// fetch uses it, even ones made before anything called setCustomCorsProxy
// (for example a fund search right after the page loads).
export function getSavedCustomCorsProxy(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(ASSET_DATA_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw)?.settings?.customCorsProxy;
    return typeof saved === 'string' && saved.trim() ? normalizeProxyUrl(saved) : null;
  } catch {
    return null;
  }
}

// Get current custom proxy: the one set for this session, else the saved one
export function getCustomCorsProxy(): string | null {
  return customCorsProxy ?? getSavedCustomCorsProxy();
}

// Direct requests to Yahoo are blocked by CORS on a deployed site,
// so only try them during local development.
function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

function getLastGoodProxy(): string | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(LAST_GOOD_PROXY_KEY) : null;
  } catch {
    return null;
  }
}

function setLastGoodProxy(proxy: string) {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(LAST_GOOD_PROXY_KEY, proxy);
  } catch {
    // ignore (private mode etc.)
  }
}

// Order: custom proxy, then direct (localhost only), then public proxies with the
// one that worked last time in this session first.
export function getProxyOrder(): string[] {
  const order: string[] = [];
  const custom = getCustomCorsProxy();
  if (custom) order.push(custom);
  if (isLocalhost()) order.push('');

  const publicProxies = [...PUBLIC_CORS_PROXIES];
  const lastGood = getLastGoodProxy();
  if (lastGood && publicProxies.includes(lastGood)) {
    publicProxies.splice(publicProxies.indexOf(lastGood), 1);
    publicProxies.unshift(lastGood);
  }
  for (const p of publicProxies) {
    if (!order.includes(p)) order.push(p);
  }
  return order;
}

// Track which proxy was used for the last successful request
let lastUsedProxy: string | null = null;

// Get the last used proxy (for debugging/display)
export function getLastUsedProxy(): string {
  if (lastUsedProxy === null) return 'None';
  if (lastUsedProxy === '') return 'Direct';
  if (lastUsedProxy === getCustomCorsProxy()) return 'Custom Proxy';
  return 'Public Proxy';
}

// Fetch a URL through the proxy chain and parse the body. A proxy only counts
// as working when `parse` accepts what it returned: some proxies answer with an
// HTML error page and status 200.
export async function fetchWithProxy<T>(
  targetUrl: string,
  parse: (response: Response) => Promise<T>,
  options: { timeoutMs?: number; accept?: string; label?: string } = {}
): Promise<T> {
  const { timeoutMs = PROXY_TIMEOUT_MS, accept = 'application/json', label = 'Yahoo Finance' } = options;
  let lastError: Error | null = null;

  for (const proxy of getProxyOrder()) {
    const url = proxy ? `${proxy}${encodeURIComponent(targetUrl)}` : targetUrl;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: proxy ? {} : { Accept: accept },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await parse(response);

      lastUsedProxy = proxy;
      if (PUBLIC_CORS_PROXIES.includes(proxy)) setLastGoodProxy(proxy);
      return data;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      console.warn(`[${label}] ${proxy || 'direct'} failed: ${lastError.message}`);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError || new Error('All fetch methods failed');
}

async function fetchJsonWithProxy<T>(targetUrl: string): Promise<T> {
  return fetchWithProxy(targetUrl, async (response) => JSON.parse(await response.text()) as T);
}

interface YahooFinanceResponse {
  chart: {
    result: Array<{
      meta: {
        regularMarketPrice: number;
        currency: string;
        previousClose: number;
      };
      timestamp?: number[];
      indicators?: {
        quote: Array<{
          close: (number | null)[];
        }>;
      };
    }>;
    error: null | { code: string; description: string };
  };
}

// Stock price with moving averages and historical data
export interface StockPriceWithMA {
  symbol: string;
  currentPrice: number;
  movingAvg3M: number;
  movingAvg1Y: number;
  currency: Currency;
  lastUpdated: string;
  historicalPrices: Record<string, number>;  // date string (YYYY-MM-DD) -> price
}

// Fetch stock quote from Yahoo Finance
export async function fetchStockQuote(symbol: string): Promise<StockQuote | null> {
  try {
    const { cleanSymbol } = parseStockSymbol(symbol);
    const targetUrl = `${YAHOO_FINANCE_BASE}/${cleanSymbol}`;

    const data = await fetchJsonWithProxy<YahooFinanceResponse>(targetUrl);

    if (data.chart?.error || !data.chart?.result?.[0]) {
      console.error('Yahoo Finance error:', data.chart?.error);
      return null;
    }

    const result = data.chart.result[0];
    const meta = result.meta;

    const price = meta.regularMarketPrice;
    const previousClose = meta.previousClose;
    const change = price - previousClose;
    const changePercent = (change / previousClose) * 100;

    // Determine currency
    let currency: Currency = 'USD';
    if (meta.currency === 'TWD') {
      currency = 'TWD';
    }

    return {
      symbol: cleanSymbol,
      price,
      currency,
      change,
      changePercent,
      lastUpdated: new Date().toISOString(),
    };
  } catch (error) {
    console.error(`Failed to fetch quote for ${symbol}:`, error);
    return null;
  }
}

// Fetch multiple stock quotes
export async function fetchMultipleQuotes(
  symbols: string[]
): Promise<Map<string, StockQuote>> {
  const results = new Map<string, StockQuote>();

  // Fetch in parallel with a small delay between batches to avoid rate limiting
  const batchSize = 5;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const batch = symbols.slice(i, i + batchSize);
    const promises = batch.map((symbol) => fetchStockQuote(symbol));
    const quotes = await Promise.all(promises);

    quotes.forEach((quote, index) => {
      if (quote) {
        results.set(batch[index], quote);
      }
    });

    // Small delay between batches
    if (i + batchSize < symbols.length) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  return results;
}

// Fetch exchange rate (USD to TWD)
export async function fetchExchangeRate(): Promise<number | null> {
  return fetchRateToTWD('USD');
}

// Fetch how many TWD one unit of `currency` is worth (e.g. EUR -> 35.2)
export async function fetchRateToTWD(currency: string): Promise<number | null> {
  const code = currency.trim().toUpperCase();
  if (code === 'TWD') return 1;
  if (!/^[A-Z]{3}$/.test(code)) return null;
  try {
    const targetUrl = `${YAHOO_FINANCE_BASE}/${code}TWD=X`;

    const data = await fetchJsonWithProxy<YahooFinanceResponse>(targetUrl);

    if (data.chart?.error || !data.chart?.result?.[0]) {
      console.error('Failed to fetch exchange rate');
      return null;
    }

    return data.chart.result[0].meta.regularMarketPrice;
  } catch (error) {
    console.error('Failed to fetch exchange rate:', error);
    return null;
  }
}

// Fetch stock quote with moving averages (1Y of daily data)
export async function fetchStockQuoteWithMA(symbol: string): Promise<StockPriceWithMA | null> {
  try {
    const { cleanSymbol } = parseStockSymbol(symbol);
    // Request 5 years of daily data: the last year for moving averages, the
    // rest for valuing shares bought between older snapshots
    const targetUrl = `${YAHOO_FINANCE_BASE}/${cleanSymbol}?interval=1d&range=5y`;

    const data = await fetchJsonWithProxy<YahooFinanceResponse>(targetUrl);

    if (data.chart?.error || !data.chart?.result?.[0]) {
      console.error('Yahoo Finance error:', data.chart?.error);
      return null;
    }

    const result = data.chart.result[0];
    const meta = result.meta;
    const timestamps = result.timestamp || [];
    const closePrices = result.indicators?.quote?.[0]?.close || [];

    // Build historical prices map (date -> price)
    const historicalPrices: Record<string, number> = {};
    const validPrices: number[] = [];

    // Keep every day of the last year; for older prices keep one day a week,
    // which is enough for averages and keeps the saved data small.
    const oneYearAgo = Date.now() / 1000 - 365 * 24 * 60 * 60;
    let lastKeptWeek = -1;
    for (let i = 0; i < timestamps.length; i++) {
      const price = closePrices[i];
      if (price !== null && price !== undefined) {
        validPrices.push(price);
        // Convert timestamp to date string (YYYY-MM-DD)
        const date = new Date(timestamps[i] * 1000);
        const dateStr = date.toISOString().split('T')[0];
        if (timestamps[i] < oneYearAgo) {
          const week = Math.floor(timestamps[i] / (7 * 24 * 60 * 60));
          if (week === lastKeptWeek) continue;
          lastKeptWeek = week;
        }
        historicalPrices[dateStr] = price;
      }
    }

    if (validPrices.length === 0) {
      return null;
    }

    const currentPrice = meta.regularMarketPrice;

    // Calculate 3-month MA (approximately 63 trading days)
    const prices3M = validPrices.slice(-63);
    const movingAvg3M = prices3M.length > 0
      ? prices3M.reduce((sum, p) => sum + p, 0) / prices3M.length
      : currentPrice;

    // Calculate 1-year MA (last ~252 trading days)
    const prices1Y = validPrices.slice(-252);
    const movingAvg1Y = prices1Y.reduce((sum, p) => sum + p, 0) / prices1Y.length;

    // Determine currency
    let currency: Currency = 'USD';
    if (meta.currency === 'TWD') {
      currency = 'TWD';
    }

    return {
      symbol: cleanSymbol,
      currentPrice,
      movingAvg3M,
      movingAvg1Y,
      currency,
      lastUpdated: new Date().toISOString(),
      historicalPrices,
    };
  } catch (error) {
    console.error(`Failed to fetch quote with MA for ${symbol}:`, error);
    return null;
  }
}

// Fetch multiple stock quotes with moving averages
export async function fetchMultipleQuotesWithMA(
  symbols: string[]
): Promise<Map<string, StockPriceWithMA>> {
  const results = new Map<string, StockPriceWithMA>();

  // Fetch in parallel with a small delay between batches to avoid rate limiting
  const batchSize = 3;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const batch = symbols.slice(i, i + batchSize);
    const promises = batch.map((symbol) => fetchStockQuoteWithMA(symbol));
    const quotes = await Promise.all(promises);

    quotes.forEach((quote, index) => {
      if (quote) {
        results.set(batch[index], quote);
      }
    });

    // Small delay between batches
    if (i + batchSize < symbols.length) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  return results;
}

// Hook for fetching stock prices
export function useStockPrices() {
  const fetchPrices = async (
    symbols: string[]
  ): Promise<Record<string, { price: number; currency: Currency }>> => {
    const quotes = await fetchMultipleQuotes(symbols);
    const prices: Record<string, { price: number; currency: Currency }> = {};

    quotes.forEach((quote, symbol) => {
      prices[symbol] = {
        price: quote.price,
        currency: quote.currency,
      };
    });

    return prices;
  };

  // Fetch prices with moving averages
  const fetchPricesWithMA = async (
    symbols: string[]
  ): Promise<Record<string, StockPriceWithMA>> => {
    const quotes = await fetchMultipleQuotesWithMA(symbols);
    const prices: Record<string, StockPriceWithMA> = {};

    quotes.forEach((quote, symbol) => {
      prices[symbol] = quote;
    });

    return prices;
  };

  return { fetchPrices, fetchPricesWithMA, fetchExchangeRate };
}
