'use client';

import { useState, useEffect, useCallback } from 'react';
import { Asset, AssetType, Currency, FundSource } from '@/types';
import { useI18n } from '@/i18n';
import { fetchStockQuote, fetchRateToTWD } from '@/lib/yahooFinance';
import { loadFundNavs } from '@/lib/fundNav';
import {
  FundNavRecord,
  fundAssetCurrency,
  fundValue,
  needsFxRate,
  normalizeCurrency,
  searchFunds,
} from '@/utils/fundNav';

const NAV_CURRENCIES = ['TWD', 'USD', 'EUR', 'JPY', 'CNY', 'AUD', 'ZAR', 'GBP', 'HKD', 'NZD', 'CAD', 'SGD', 'CHF'];

const ASSET_TYPE_ICONS: Record<AssetType, string> = {
  cash_twd: '💵',
  cash_usd: '💲',
  stock_tw: '📈',
  stock_us: '📊',
  liability: '💳',
  us_tbills: '🏛️',
  fund: '🧺',
};

interface AssetFormProps {
  asset?: Asset;
  onSubmit: (asset: Omit<Asset, 'id' | 'lastUpdated'>) => void;
  onCancel: () => void;
}

export default function AssetForm({ asset, onSubmit, onCancel }: AssetFormProps) {
  const { t, language } = useI18n();
  const [name, setName] = useState(asset?.name || '');
  const [type, setType] = useState<AssetType>(asset?.type || 'cash_twd');
  const [value, setValue] = useState(asset?.value?.toString() || '');
  const [currency, setCurrency] = useState<Currency>(asset?.currency || 'TWD');
  const [symbol, setSymbol] = useState(asset?.symbol || '');
  const [shares, setShares] = useState(asset?.shares?.toString() || '');
  const [expectedReturn, setExpectedReturn] = useState(asset?.expectedReturn?.toString() || '');
  const [notes, setNotes] = useState(asset?.notes || '');
  const [isFetchingPrice, setIsFetchingPrice] = useState(false);
  const [priceStatus, setPriceStatus] = useState<string>('');

  // Funds
  const [fundSource, setFundSource] = useState<FundSource>(asset?.fundSource || 'sitca');
  const [fundCode, setFundCode] = useState(asset?.fundCode || '');
  const [nav, setNav] = useState(asset?.nav?.toString() || '');
  const [navCurrency, setNavCurrency] = useState(asset?.navCurrency || 'TWD');
  const [navDate, setNavDate] = useState(asset?.navDate || '');
  const [navFxRate, setNavFxRate] = useState(asset?.navFxRate && asset.navFxRate !== 1 ? asset.navFxRate.toString() : '');
  const [fundQuery, setFundQuery] = useState('');
  const [fundResults, setFundResults] = useState<FundNavRecord[]>([]);
  const [fundStatus, setFundStatus] = useState('');
  const [isSearchingFunds, setIsSearchingFunds] = useState(false);
  const [isFetchingFx, setIsFetchingFx] = useState(false);
  const zh = language === 'zh-TW';
  const isFund = type === 'fund';
  const fxNeeded = isFund && needsFxRate(navCurrency);

  // Auto-set currency based on asset type
  useEffect(() => {
    if (type === 'cash_twd' || type === 'stock_tw') {
      setCurrency('TWD');
    } else if (type === 'cash_usd' || type === 'stock_us' || type === 'us_tbills') {
      setCurrency('USD');
    }
  }, [type]);

  // Funds: the asset currency follows the NAV currency (USD stays USD, others become TWD)
  useEffect(() => {
    if (isFund) setCurrency(fundAssetCurrency(navCurrency));
  }, [isFund, navCurrency]);

  // Funds: value = units × NAV (× exchange rate for currencies other than TWD and USD)
  useEffect(() => {
    if (!isFund) return;
    const units = parseFloat(shares);
    const navNum = parseFloat(nav);
    const rate = fxNeeded ? parseFloat(navFxRate) : 1;
    if (units > 0 && navNum > 0 && rate > 0) {
      setValue(fundValue(units, navNum, rate).toFixed(2));
    }
  }, [isFund, shares, nav, navFxRate, fxNeeded]);

  const fetchFxRate = useCallback(async (code: string) => {
    if (!needsFxRate(code)) return;
    setIsFetchingFx(true);
    const rate = await fetchRateToTWD(normalizeCurrency(code));
    setIsFetchingFx(false);
    if (rate) {
      setNavFxRate(rate.toFixed(4));
    } else {
      setFundStatus(zh ? `抓不到 ${code} 匯率，請自己填` : `Could not fetch the ${code} rate, please enter it`);
    }
  }, [zh]);

  const handleFundSearch = async () => {
    if (!fundQuery.trim()) return;
    setIsSearchingFunds(true);
    setFundResults([]);
    setFundStatus(zh ? '正在下載淨值資料（檔案較大，約需 10 秒）...' : 'Downloading NAV data (large file, about 10 s)...');
    try {
      const records = await loadFundNavs(fundSource);
      const results = searchFunds(records, fundQuery);
      setFundResults(results);
      setFundStatus(
        results.length > 0
          ? (zh ? `找到 ${results.length} 檔，點一下選擇` : `Found ${results.length}, tap one to pick it`)
          : (zh ? '找不到符合的基金，換個關鍵字或換境內/境外試試' : 'No match. Try other words or the other source')
      );
    } catch (error) {
      console.error(error);
      setFundStatus(
        zh
          ? '無法下載淨值資料。請確認設定裡的 CORS Proxy，或直接手動填淨值。'
          : 'Could not download NAV data. Check the CORS proxy in Settings, or enter the NAV by hand.'
      );
    } finally {
      setIsSearchingFunds(false);
    }
  };

  const handlePickFund = (record: FundNavRecord) => {
    setFundCode(record.code);
    setNav(record.nav.toString());
    setNavCurrency(record.currency);
    setNavDate(record.date);
    if (!name.trim()) setName(record.name);
    setFundResults([]);
    setFundStatus(
      zh
        ? `已選擇：${record.name}（淨值 ${record.nav} ${record.currency}，${record.date}）`
        : `Picked: ${record.name} (NAV ${record.nav} ${record.currency}, ${record.date})`
    );
    if (needsFxRate(record.currency)) {
      setNavFxRate('');
      fetchFxRate(record.currency);
    }
  };

  const isStockType = type === 'stock_tw' || type === 'stock_us';

  // Auto-fetch stock price when symbol changes
  const fetchPrice = useCallback(async (stockSymbol: string) => {
    if (!stockSymbol || !isStockType) return;

    setIsFetchingPrice(true);
    setPriceStatus(language === 'zh-TW' ? '正在取得股價...' : 'Fetching price...');

    try {
      const quote = await fetchStockQuote(stockSymbol);
      if (quote) {
        const sharesNum = parseFloat(shares) || 1;
        const totalValue = quote.price * sharesNum;
        setValue(totalValue.toFixed(2));
        setPriceStatus(
          language === 'zh-TW'
            ? `股價: ${quote.price.toFixed(2)} ${quote.currency}`
            : `Price: ${quote.price.toFixed(2)} ${quote.currency}`
        );
      } else {
        setPriceStatus(language === 'zh-TW' ? '無法取得股價' : 'Could not fetch price');
      }
    } catch (error) {
      setPriceStatus(language === 'zh-TW' ? '取得股價失敗' : 'Failed to fetch price');
    } finally {
      setIsFetchingPrice(false);
    }
  }, [isStockType, shares, language]);

  // Fetch price when symbol is entered and we have shares
  const handleFetchPrice = () => {
    if (symbol) {
      fetchPrice(symbol);
    }
  };

  // Update value when shares change and we have a price status (meaning we fetched a price)
  useEffect(() => {
    if (isStockType && symbol && shares && priceStatus.includes('Price:') || priceStatus.includes('股價:')) {
      const priceMatch = priceStatus.match(/[\d.]+/);
      if (priceMatch) {
        const price = parseFloat(priceMatch[0]);
        const sharesNum = parseFloat(shares) || 0;
        if (price > 0 && sharesNum > 0) {
          setValue((price * sharesNum).toFixed(2));
        }
      }
    }
  }, [shares, isStockType, symbol, priceStatus]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // Default name to symbol if left blank for stock types
    const assetName = name.trim() || (isStockType && symbol ? symbol : '') || (isFund ? fundCode : '');
    const fxRateNum = fxNeeded ? parseFloat(navFxRate) : 1;

    const assetData: Omit<Asset, 'id' | 'lastUpdated'> = {
      name: assetName,
      type,
      value: parseFloat(value) || 0,
      currency,
      ...(isStockType && symbol ? { symbol } : {}),
      ...(isStockType && shares ? { shares: parseFloat(shares) } : {}),
      ...(isFund
        ? {
            shares: parseFloat(shares) || 0,
            fundSource,
            ...(fundCode ? { fundCode } : {}),
            ...(parseFloat(nav) > 0 ? { nav: parseFloat(nav) } : {}),
            navCurrency: normalizeCurrency(navCurrency),
            ...(navDate ? { navDate } : {}),
            ...(fxRateNum > 0 ? { navFxRate: fxRateNum } : {}),
          }
        : {}),
      ...(expectedReturn ? { expectedReturn: parseFloat(expectedReturn) } : {}),
      ...(notes ? { notes } : {}),
    };

    onSubmit(assetData);
  };

  const assetTypes: AssetType[] = ['cash_twd', 'cash_usd', 'stock_tw', 'stock_us', 'fund', 'liability', 'us_tbills'];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label className="label">
          {t.assetForm.assetName}
          {(isStockType || isFund) && <span className="text-gray-400 text-xs ml-1">({t.common.optional})</span>}
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="input"
          placeholder={
            isStockType
              ? (language === 'zh-TW' ? '留空則使用股票代號' : 'Leave blank to use symbol')
              : isFund
              ? (zh ? '留空則使用選到的基金名稱' : 'Leave blank to use the fund name')
              : t.assetForm.assetNamePlaceholder
          }
          required={!isStockType && !isFund}
        />
      </div>

      <div>
        <label className="label">{t.assetForm.assetType}</label>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as AssetType)}
          className="select"
        >
          {assetTypes.map((assetType) => (
            <option key={assetType} value={assetType}>
              {ASSET_TYPE_ICONS[assetType]} {t.assetTypes[assetType]}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">{t.assetForm.value}</label>
          <input
            type="number"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={`input ${isFund ? 'bg-gray-50 dark:bg-gray-800' : ''}`}
            placeholder="0"
            step="0.01"
            min="0"
            required
            readOnly={isFund}
          />
          {isFund && (
            <p className="text-xs text-gray-500 mt-1">{zh ? '單位數 × 淨值，自動計算' : 'Units × NAV, calculated'}</p>
          )}
        </div>

        <div>
          <label className="label">{t.common.currency}</label>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
            className="select"
            disabled={isFund}
          >
            <option value="TWD">TWD</option>
            <option value="USD">USD</option>
          </select>
        </div>
      </div>

      {isStockType && (
        <>
          <div>
            <label className="label">{t.assetForm.stockSymbol}</label>
            <div className="flex space-x-2">
              <input
                type="text"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                className="input flex-1"
                placeholder={t.assetForm.stockSymbolPlaceholder}
              />
              <button
                type="button"
                onClick={handleFetchPrice}
                disabled={!symbol || isFetchingPrice}
                className="btn btn-secondary whitespace-nowrap"
              >
                {isFetchingPrice
                  ? (language === 'zh-TW' ? '取得中...' : 'Fetching...')
                  : (language === 'zh-TW' ? '取得股價' : 'Get Price')}
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              {t.assetForm.stockSymbolHint}
            </p>
            {priceStatus && (
              <p className={`text-xs mt-1 ${priceStatus.includes('Price:') || priceStatus.includes('股價:') ? 'text-green-600 dark:text-green-400' : 'text-gray-500'}`}>
                {priceStatus}
              </p>
            )}
          </div>

          <div>
            <label className="label">{t.assetForm.numberOfShares}</label>
            <input
              type="number"
              value={shares}
              onChange={(e) => setShares(e.target.value)}
              className="input"
              placeholder="0"
              step="0.0001"
              min="0"
            />
          </div>
        </>
      )}

      {isFund && (
        <>
          <div>
            <label className="label">{zh ? '找基金（自動抓淨值）' : 'Find the fund (NAV fetched automatically)'}</label>
            <div className="flex space-x-2 mb-2">
              <button
                type="button"
                onClick={() => { setFundSource('sitca'); setFundResults([]); }}
                className={`btn flex-1 ${fundSource === 'sitca' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {zh ? '境內基金' : 'Domestic'}
              </button>
              <button
                type="button"
                onClick={() => { setFundSource('tdcc'); setFundResults([]); }}
                className={`btn flex-1 ${fundSource === 'tdcc' ? 'btn-primary' : 'btn-secondary'}`}
              >
                {zh ? '境外基金' : 'Offshore'}
              </button>
            </div>
            <div className="flex space-x-2">
              <input
                type="text"
                value={fundQuery}
                onChange={(e) => setFundQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleFundSearch();
                  }
                }}
                className="input flex-1"
                placeholder={zh ? '基金名稱關鍵字或代碼，例如：安聯 台灣' : 'Name keywords or code'}
              />
              <button
                type="button"
                onClick={handleFundSearch}
                disabled={!fundQuery.trim() || isSearchingFunds}
                className="btn btn-secondary whitespace-nowrap"
              >
                {isSearchingFunds ? (zh ? '搜尋中...' : 'Searching...') : (zh ? '搜尋' : 'Search')}
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              {zh
                ? '境內基金資料來自投信投顧公會，境外基金來自集保結算所，每個營業日更新。'
                : 'Domestic NAVs from SITCA, offshore NAVs from TDCC, updated every business day.'}
            </p>
            {fundStatus && <p className="text-xs mt-1 text-gray-600 dark:text-gray-300">{fundStatus}</p>}
            {fundResults.length > 0 && (
              <ul className="mt-2 max-h-60 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg divide-y divide-gray-100 dark:divide-gray-700">
                {fundResults.map((record) => (
                  <li key={`${record.source}-${record.code}`}>
                    <button
                      type="button"
                      onClick={() => handlePickFund(record)}
                      className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800"
                    >
                      <div className="text-sm text-gray-900 dark:text-gray-100">{record.name}</div>
                      <div className="text-xs text-gray-500">
                        {record.code} · {record.nav} {record.currency}
                        {record.date ? ` · ${record.date}` : ''}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {fundCode && (
              <p className="text-xs text-green-600 dark:text-green-400 mt-1">
                {zh ? `基金代碼 ${fundCode}，按「更新股價」時會一起更新淨值` : `Fund code ${fundCode}, NAV updates with "Update prices"`}
              </p>
            )}
          </div>

          <div>
            <label className="label">{zh ? '持有單位數' : 'Units held'}</label>
            <input
              type="number"
              value={shares}
              onChange={(e) => setShares(e.target.value)}
              className="input"
              placeholder="0"
              step="0.0001"
              min="0"
              required
            />
            <p className="text-xs text-gray-500 mt-1">
              {zh ? '對帳單或基金平台上的「庫存單位數」，扣款後記得更新。' : 'From your statement; update after each purchase.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">{zh ? '淨值' : 'NAV'}</label>
              <input
                type="number"
                value={nav}
                onChange={(e) => setNav(e.target.value)}
                className="input"
                placeholder="0"
                step="0.0001"
                min="0"
                required
              />
            </div>
            <div>
              <label className="label">{zh ? '淨值幣別' : 'NAV currency'}</label>
              <select
                value={normalizeCurrency(navCurrency)}
                onChange={(e) => {
                  setNavCurrency(e.target.value);
                  setNavFxRate('');
                  if (needsFxRate(e.target.value)) fetchFxRate(e.target.value);
                }}
                className="select"
              >
                {Array.from(new Set([...NAV_CURRENCIES, normalizeCurrency(navCurrency)])).map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-gray-500 -mt-2">
            {navDate
              ? (zh ? `淨值日期 ${navDate}。抓不到時可以自己填淨值。` : `NAV date ${navDate}. You can type the NAV if it can't be fetched.`)
              : (zh ? '沒搜尋到也沒關係，可以自己填淨值。' : 'You can also type the NAV yourself.')}
          </p>

          {fxNeeded && (
            <div>
              <label className="label">{zh ? `匯率（1 ${normalizeCurrency(navCurrency)} = ? 台幣）` : `Rate (1 ${normalizeCurrency(navCurrency)} = ? TWD)`}</label>
              <div className="flex space-x-2">
                <input
                  type="number"
                  value={navFxRate}
                  onChange={(e) => setNavFxRate(e.target.value)}
                  className="input flex-1"
                  placeholder="0"
                  step="0.0001"
                  min="0"
                  required
                />
                <button
                  type="button"
                  onClick={() => fetchFxRate(navCurrency)}
                  disabled={isFetchingFx}
                  className="btn btn-secondary whitespace-nowrap"
                >
                  {isFetchingFx ? (zh ? '取得中...' : 'Fetching...') : (zh ? '取得匯率' : 'Get rate')}
                </button>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                {zh ? '非台幣、美元計價的基金會換算成台幣記錄。' : 'Funds priced in other currencies are recorded in TWD.'}
              </p>
            </div>
          )}
        </>
      )}

      <div>
        <label className="label">{t.assetForm.expectedReturn} ({t.common.optional})</label>
        <input
          type="number"
          value={expectedReturn}
          onChange={(e) => setExpectedReturn(e.target.value)}
          className="input"
          placeholder={t.assetForm.expectedReturnPlaceholder}
          step="0.1"
        />
        <p className="text-xs text-gray-500 mt-1">
          {t.assetForm.expectedReturnHint}
        </p>
      </div>

      <div>
        <label className="label">{t.common.notes} ({t.common.optional})</label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="input"
          rows={2}
          placeholder={t.assetForm.notesPlaceholder}
        />
      </div>

      <div className="flex justify-end space-x-3 pt-4">
        <button type="button" onClick={onCancel} className="btn btn-secondary">
          {t.common.cancel}
        </button>
        <button type="submit" className="btn btn-primary">
          {asset ? t.assets.editAsset : t.assets.addAsset.replace('+ ', '')}
        </button>
      </div>
    </form>
  );
}
