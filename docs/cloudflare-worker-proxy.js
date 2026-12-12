/**
 * Cloudflare Worker CORS Proxy（給資產追蹤網站抓股價用）
 *
 * 部署步驟：
 * 1. 到 https://dash.cloudflare.com/ 註冊或登入（免費方案即可）
 * 2. 左側選 Workers & Pages → Create → Create Worker，取個名字後按 Deploy
 * 3. 按 Edit code，把這整個檔案的內容貼上，取代原本的程式，再按 Deploy
 * 4. 複製 Worker 網址，例如 https://asset-proxy.你的帳號.workers.dev
 * 5. 到資產網站的「設定」→ 自訂 CORS Proxy，貼上這個網址並儲存
 * 6. 按「測試連線」確認可以抓到 AAPL 的股價
 *
 * 更新紀錄：2026-12 加入 fund.api.cnyes.com（鉅亨網基金淨值），拿掉連不上的 members.sitca.org.tw。
 *
 * 更新：之後如果這個檔案有改（例如新增基金淨值的網站），回到 Edit code，
 * 把整份內容重新貼上取代，再按 Deploy 即可，網址不會變。
 *
 * 免費額度：每天 100,000 次請求，個人使用綽綽有餘。
 *
 * 安全性：
 * - 只轉送到下面列出的主機（完全相符才算，避免仿冒網域）
 * - 只接受來自 ALLOWED_ORIGINS 的網頁呼叫，別的網站不能拿你的額度去用
 * - 只允許 GET
 */

// 允許呼叫這個 Worker 的網站。如果網站網址不同，改這裡。
const ALLOWED_ORIGINS = [
  'https://doris2913.github.io',
  'http://localhost:3000',
];

// 允許轉送的目標主機（必須完全相符）
const ALLOWED_HOSTS = [
  'query1.finance.yahoo.com',
  'query2.finance.yahoo.com',
  'www.alphavantage.co',
  'finnhub.io',
  'financialmodelingprep.com',
  // 基金淨值
  'fund.api.cnyes.com',    // 鉅亨網：境內、境外基金搜尋和淨值（JSON）
  'www.sitca.org.tw',      // 投信投顧公會：境內基金淨值（政府開放資料 CSV，備援）
  'opendata.tdcc.com.tw',  // 集保結算所：境外基金淨值（政府開放資料 CSV，備援）
];

// 回傳 CSV 檔（不是 JSON）的主機：Accept 要放寬，否則可能被拒絕
const FILE_HOSTS = ['www.sitca.org.tw', 'opendata.tdcc.com.tw'];

// 成功的回應快取幾秒（同一檔股票短時間內重複查詢時，不必每次都打到 Yahoo）
const CACHE_SECONDS = 300;
// 基金淨值一天只更新一次，檔案又大，快取久一點
const FILE_CACHE_SECONDS = 1800;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = ALLOWED_ORIGINS.includes(origin);

    if (!allowedOrigin) {
      return new Response('Origin not allowed', { status: 403 });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== 'GET') {
      return new Response('Method not allowed', { status: 405, headers: corsHeaders(origin) });
    }

    const targetUrl = new URL(request.url).searchParams.get('url');
    if (!targetUrl) {
      return new Response('Missing url parameter', { status: 400, headers: corsHeaders(origin) });
    }

    let target;
    try {
      target = new URL(targetUrl);
    } catch {
      return new Response('Invalid url', { status: 400, headers: corsHeaders(origin) });
    }

    if (target.protocol !== 'https:' || !ALLOWED_HOSTS.includes(target.hostname)) {
      return new Response('Domain not allowed', { status: 403, headers: corsHeaders(origin) });
    }

    const isFile = FILE_HOSTS.includes(target.hostname);

    try {
      const upstream = await fetch(target.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: isFile ? '*/*' : 'application/json',
        },
        cf: { cacheTtl: isFile ? FILE_CACHE_SECONDS : CACHE_SECONDS, cacheEverything: true },
      });

      const headers = new Headers(upstream.headers);
      for (const [key, value] of Object.entries(corsHeaders(origin))) {
        headers.set(key, value);
      }
      headers.delete('Set-Cookie');

      return new Response(upstream.body, { status: upstream.status, headers });
    } catch (error) {
      return new Response(`Proxy error: ${error.message}`, { status: 502, headers: corsHeaders(origin) });
    }
  },
};
