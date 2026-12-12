import { describe, expect, it } from 'vitest';
import { Asset } from '@/types';
import {
  applyFundQuote,
  cnyesSearchTerm,
  decodeCsvBytes,
  findFundByCode,
  fundCodeToSave,
  fundAssetCurrency,
  fundValue,
  needsFxRate,
  normalizeCurrency,
  normalizeNavDate,
  parseCnyesNav,
  parseCnyesSearch,
  parseCsv,
  parseNavTable,
  searchFunds,
  taipeiDateFromUnix,
} from '@/utils/fundNav';

// Header and rows in the same shape as the TDCC offshore fund file (id 3-4)
const TDCC_CSV =
  '﻿基金代碼,基金名稱,日期,基金淨值(金額),ISINCODE,計價幣別,境外基金機構,總代理機構\r\n' +
  '000AMEEBEI,天利(盧森堡)-歐洲策略債券基金(歐元),20261204,31.100000,LU0096353940,EUR,天利,天利總代理\r\n' +
  '000AMEEBEI,天利(盧森堡)-歐洲策略債券基金(歐元),20261207,31.266100,LU0096353940,EUR,天利,天利總代理\r\n' +
  '000AMEEBEI,天利(盧森堡)-歐洲策略債券基金(歐元),20261205,31.200000,LU0096353940,EUR,天利,天利總代理\r\n' +
  'ABC123,"摩根美國科技基金, A股",20261207,"1,234.50",LU1111111111,USD,摩根,摩根總代理\r\n';

// Columns listed for the SITCA domestic fund file (data.gov.tw 11109)
const SITCA_CSV =
  '日期,會員代號,公司名稱,基金統編,基金代號,基金名稱,基金淨值,漲跌,漲跌幅,類型代號,幣別,受益憑證代號\r\n' +
  '2026/12/11,A0005,元大投信,12345678,AA01,元大台灣卓越50基金,52.31,0.12,0.23,AA1,新臺幣,TW000T0001A1\r\n' +
  '2026/12/11,A0009,安聯投信,23456789,AL15,安聯台灣科技基金,180.5,-1.2,-0.66,AA1,新臺幣,TW000T0002B2\r\n' +
  '2026/12/11,A0009,安聯投信,23456789,AL16,安聯美國科技基金-美元,25.1,0.1,0.4,AA2,美元,TW000T0003C3\r\n' +
  '2026/12/11,A0009,安聯投信,23456789,AL99,壞資料基金,--,,,AA1,新臺幣,\r\n';

const fund = (a: Partial<Asset>): Asset => ({
  id: 'f',
  name: 'f',
  type: 'fund',
  value: 0,
  currency: 'TWD',
  lastUpdated: '2026-12-01',
  ...a,
});

describe('decodeCsvBytes', () => {
  it('reads UTF-8 and strips the byte order mark', () => {
    const bytes = new TextEncoder().encode('﻿基金代碼,基金名稱');
    expect(decodeCsvBytes(bytes)).toBe('基金代碼,基金名稱');
  });

  it('falls back to Big5 when the file is not UTF-8', () => {
    // "基金" in Big5
    expect(decodeCsvBytes(new Uint8Array([0xb0, 0xf2, 0xaa, 0xf7]))).toBe('基金');
  });
});

describe('parseCsv', () => {
  it('handles quotes, commas inside quotes, escaped quotes and CRLF', () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3\r\n\r\n')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['1', '2', '3'],
    ]);
  });
});

describe('normalizeNavDate', () => {
  it.each([
    ['20261207', '2026-12-07'],
    ['2026/12/07', '2026-12-07'],
    ['2026-12-7', '2026-12-07'],
    ['1151207', '2026-12-07'],
    ['115/12/07', '2026-12-07'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeNavDate(raw)).toBe(expected);
  });

  it('rejects text that is not a date', () => {
    expect(normalizeNavDate('')).toBeNull();
    expect(normalizeNavDate('2026/13/01')).toBeNull();
  });
});

describe('normalizeCurrency', () => {
  it('maps Chinese names and codes to ISO codes', () => {
    expect(normalizeCurrency('新臺幣')).toBe('TWD');
    expect(normalizeCurrency('美元')).toBe('USD');
    expect(normalizeCurrency('南非幣')).toBe('ZAR');
    expect(normalizeCurrency('eur')).toBe('EUR');
    expect(normalizeCurrency('')).toBe('TWD');
  });
});

describe('parseNavTable', () => {
  it('reads the offshore file and keeps the latest date per fund', () => {
    const records = parseNavTable(TDCC_CSV, 'tdcc');
    expect(records).toHaveLength(2);
    const eur = findFundByCode(records, '000ameebei');
    expect(eur).toMatchObject({
      source: 'tdcc',
      name: '天利(盧森堡)-歐洲策略債券基金(歐元)',
      nav: 31.2661,
      date: '2026-12-07',
      currency: 'EUR',
      isin: 'LU0096353940',
    });
    expect(findFundByCode(records, 'ABC123')?.nav).toBe(1234.5);
  });

  it('reads the domestic file by header names and skips rows without a NAV', () => {
    const records = parseNavTable(SITCA_CSV, 'sitca');
    expect(records.map((r) => r.code)).toEqual(['AA01', 'AL15', 'AL16']);
    expect(records[0]).toMatchObject({ nav: 52.31, date: '2026-12-11', currency: 'TWD', isin: 'TW000T0001A1' });
    expect(records[2].currency).toBe('USD');
  });

  it('returns nothing for a file without the expected columns', () => {
    expect(parseNavTable('<html>error</html>', 'sitca')).toEqual([]);
  });
});

describe('searchFunds', () => {
  const records = [...parseNavTable(SITCA_CSV, 'sitca'), ...parseNavTable(TDCC_CSV, 'tdcc')];

  it('puts an exact code or ISIN match first', () => {
    expect(searchFunds(records, 'al15')[0].code).toBe('AL15');
    expect(searchFunds(records, 'LU0096353940')[0].code).toBe('000AMEEBEI');
  });

  it('matches every word of a name search', () => {
    expect(searchFunds(records, '安聯 科技').map((r) => r.code)).toEqual(['AL15', 'AL16']);
    expect(searchFunds(records, '安聯 美國').map((r) => r.code)).toEqual(['AL16']);
  });

  it('accepts full-width characters', () => {
    expect(searchFunds(records, 'ＡＬ１５')[0].code).toBe('AL15');
  });

  it('returns nothing for an empty search', () => {
    expect(searchFunds(records, '  ')).toEqual([]);
  });
});

describe('fund value', () => {
  it('keeps USD funds in USD and converts other currencies to TWD', () => {
    expect(fundAssetCurrency('USD')).toBe('USD');
    expect(fundAssetCurrency('TWD')).toBe('TWD');
    expect(fundAssetCurrency('EUR')).toBe('TWD');
    expect(needsFxRate('EUR')).toBe(true);
    expect(needsFxRate('USD')).toBe(false);
  });

  it('is units × NAV × rate, rounded to cents', () => {
    expect(fundValue(1234.5678, 10.12)).toBe(12493.83);
    expect(fundValue(100, 31.2661, 35)).toBe(109431.35);
  });

  it('applies a new NAV, converting a EUR fund to TWD', () => {
    const [record] = parseNavTable(TDCC_CSV, 'tdcc');
    const update = applyFundQuote(fund({ shares: 100, fundSource: 'tdcc', fundCode: record.code }), record, 35);
    expect(update).toEqual({
      nav: 31.2661,
      navDate: '2026-12-07',
      navCurrency: 'EUR',
      navFxRate: 35,
      currency: 'TWD',
      value: 109431.35,
    });
  });

  it('needs no rate for a USD fund and refuses a EUR fund without one', () => {
    const records = parseNavTable(TDCC_CSV, 'tdcc');
    const usd = applyFundQuote(fund({ shares: 10 }), findFundByCode(records, 'ABC123')!);
    expect(usd).toMatchObject({ currency: 'USD', value: 12345, navFxRate: 1 });
    expect(applyFundQuote(fund({ shares: 10 }), findFundByCode(records, '000AMEEBEI')!)).toBeNull();
  });

  it('keeps SITCA funds that share a code apart by their ISIN', () => {
    const csv =
      SITCA_CSV +
      '2026/12/11,A0020,別家投信,34567890,AL15,別家債券基金,10.2,0,0,AA3,新臺幣,TW000T0009Z9\r\n';
    const records = parseNavTable(csv, 'sitca');
    expect(records.filter((r) => r.code === 'AL15').map((r) => r.name).sort()).toEqual(['別家債券基金', '安聯台灣科技基金']);
    const allianz = records.find((r) => r.name === '安聯台灣科技基金')!;
    expect(fundCodeToSave(allianz)).toBe('TW000T0002B2');
    expect(findFundByCode(records, 'TW000T0002B2')?.name).toBe('安聯台灣科技基金');
    expect(findFundByCode(records, 'TW000T0009Z9')?.name).toBe('別家債券基金');
  });
});

// Shapes as Anue (fund.api.cnyes.com) answered on 2026-12-12
const CNYES_SEARCH = {
  statusCode: 200,
  message: '成功',
  items: {
    total: 2,
    data: [
      {
        cnyesId: 'A36004',
        nav: 516.31,
        prevPrice: 562.62,
        displayNameLocal: '<mark>安聯台灣科技</mark>基金',
        priceDate: 1796918400,
        classCurrencyLocal: '新台幣',
      },
      {
        cnyesId: 'B16,009',
        nav: '12.34',
        displayNameLocal: '<mark>安聯</mark>收益成長基金-AM穩定月收類股(美元)',
        priceDate: 1796918400,
        classCurrencyLocal: '美元',
      },
      { cnyesId: 'X1', nav: null, displayNameLocal: '沒有淨值的基金', priceDate: 1796918400 },
    ],
  },
};

const CNYES_NAV = {
  statusCode: 200,
  message: '成功',
  items: {
    cnyesId: 'A36004',
    isin: 'TW000T3604Y3',
    onshore: true,
    classCurrency: 'TWD',
    classCurrencyName: '新台幣',
    displayNameLocal: '安聯台灣科技基金',
    priceDate: 1796918400,
    dayPrice: 516.31,
    prevPrice: 562.62,
    nav: [516.31, 562.62, 554.72],
  },
};

describe('Anue (cnyes) fund data', () => {
  it('reads Unix times as Taipei dates', () => {
    expect(taipeiDateFromUnix(1796918400)).toBe('2026-12-11');
    expect(taipeiDateFromUnix(undefined)).toBe('');
  });

  it('parses search results, removing the highlight tags', () => {
    const records = parseCnyesSearch(CNYES_SEARCH);
    expect(records).toEqual([
      { source: 'cnyes', code: 'A36004', name: '安聯台灣科技基金', nav: 516.31, date: '2026-12-11', currency: 'TWD' },
      {
        source: 'cnyes',
        code: 'B16,009',
        name: '安聯收益成長基金-AM穩定月收類股(美元)',
        nav: 12.34,
        date: '2026-12-11',
        currency: 'USD',
      },
    ]);
    expect(parseCnyesSearch({ items: { data: 'x' } })).toEqual([]);
    expect(parseCnyesSearch(null)).toEqual([]);
  });

  it('parses one fund\'s NAV', () => {
    expect(parseCnyesNav(CNYES_NAV)).toEqual({
      source: 'cnyes',
      code: 'A36004',
      name: '安聯台灣科技基金',
      nav: 516.31,
      date: '2026-12-11',
      currency: 'TWD',
      isin: 'TW000T3604Y3',
    });
    const noDayPrice = { items: { ...CNYES_NAV.items, dayPrice: undefined } };
    expect(parseCnyesNav(noDayPrice)?.nav).toBe(516.31);
    expect(parseCnyesNav({ items: { cnyesId: 'A1', nav: [] } })).toBeNull();
  });

  it('sends the longest word of a query to the name search', () => {
    expect(cnyesSearchTerm('安聯 台灣科技')).toBe('台灣科技');
    expect(cnyesSearchTerm('  安聯台灣科技  ')).toBe('安聯台灣科技');
    expect(cnyesSearchTerm('   ')).toBe('');
  });

  it('applies an Anue NAV to a fund asset', () => {
    const record = parseCnyesNav(CNYES_NAV)!;
    expect(applyFundQuote(fund({ shares: 100, fundSource: 'cnyes', fundCode: 'A36004' }), record)).toMatchObject({
      nav: 516.31,
      navDate: '2026-12-11',
      currency: 'TWD',
      value: 51631,
    });
  });
});
