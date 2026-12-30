import { describe, expect, it } from 'vitest';
import { formatTick, monthTicks, selectChartIndices } from '@/utils/chartRange';

describe('selectChartIndices', () => {
  const dates = [
    '2021-01-10',
    '2022-06-01',
    '2023-12-31',
    '2024-01-05',
    '2024-01-20',
    '2024-01-31',
    '2024-02-15',
    '2024/03/01',
    '2024-12-30',
  ];

  it('keeps points within one year of the newest point', () => {
    // cutoff 2023-12-30
    expect(selectChartIndices(dates, '1y')).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it('keeps points within three years of the newest point', () => {
    // cutoff 2021-12-30
    expect(selectChartIndices(dates, '3y')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('keeps the last point of each month for the all range', () => {
    // 2024-01 has three points; only 2024-01-31 (index 5) remains.
    expect(selectChartIndices(dates, 'all')).toEqual([0, 1, 2, 5, 6, 7, 8]);
  });

  it('always keeps the newest point and handles empty input', () => {
    expect(selectChartIndices([], 'all')).toEqual([]);
    expect(selectChartIndices(['2024-05-01'], '1y')).toEqual([0]);
    expect(selectChartIndices(['2024-05-01', '2024-05-20'], 'all')).toEqual([1]);
  });

  it('does not change the input array', () => {
    const copy = [...dates];
    selectChartIndices(dates, 'all');
    expect(dates).toEqual(copy);
  });
});

describe('monthTicks', () => {
  const ts = (s: string) => new Date(s).getTime();

  it('uses monthly or bi-monthly ticks for about a year', () => {
    const { ticks, stepMonths } = monthTicks(ts('2024-01-15'), ts('2024-12-30'));
    expect(stepMonths).toBe(2);
    expect(ticks.map((v) => formatTick(v, stepMonths))).toEqual([
      '2024/03',
      '2024/05',
      '2024/07',
      '2024/09',
      '2024/11',
    ]);
  });

  it('uses yearly ticks for long spans', () => {
    const { ticks, stepMonths } = monthTicks(ts('2018-03-01'), ts('2024-12-30'));
    expect(stepMonths).toBe(12);
    expect(ticks.map((v) => formatTick(v, stepMonths))).toEqual([
      '2019', '2020', '2021', '2022', '2023', '2024',
    ]);
  });

  it('falls back to the two end dates for very short spans', () => {
    const { ticks, stepMonths } = monthTicks(ts('2024-05-03'), ts('2024-05-20'));
    expect(stepMonths).toBe(0);
    expect(ticks.map((v) => formatTick(v, stepMonths))).toEqual(['2024/05/03', '2024/05/20']);
  });
});
