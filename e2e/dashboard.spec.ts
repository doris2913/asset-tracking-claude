import { expect, test } from '@playwright/test';
import {
  chartCard,
  expectAxisLabelsFit,
  expectNoBrokenNumbers,
  openDashboard,
  plotSpan,
  pointAt,
  saveShot,
  settledText,
} from './helpers';

// Date labels on the growth chart: "2026", "2026/03" or "2026/03/15".
const DATE_LABEL = /^\d{4}(\/\d{2}){0,2}$/;
// A tooltip value line, e.g. "快照價值: $1,234,567", "台股: $812,000 (23.4%)".
const VALUE_LINE = /:\s*-?(NT|US)?\$\s?-?[\d,]+( \(\d+\.\d%\))?$/;

const RANGES = [
  { label: '1 年', key: '1y' },
  { label: '3 年', key: '3y' },
  { label: '全部', key: 'all' },
];

const CHARTS = [
  { title: '資產成長趨勢', key: 'growth' },
  { title: '資產配置歷史', key: 'allocation' },
];

for (const chart of CHARTS) {
  test(`${chart.title}: every range draws readable dates and real values`, async ({ page }, testInfo) => {
    const errors = await openDashboard(page);
    const { card, canvas } = chartCard(page, chart.title);
    await expect(canvas).toBeVisible();

    for (const range of RANGES) {
      const where = `${chart.title}, ${range.label}`;
      await card.getByRole('button', { name: range.label, exact: true }).click();
      await expect(card.getByRole('button', { name: range.label, exact: true })).toHaveAttribute('aria-pressed', 'true');

      const texts = await settledText(canvas);
      expectNoBrokenNumbers(texts, where);
      await expectAxisLabelsFit(canvas, texts, DATE_LABEL, where);
      await saveShot(card, testInfo, `${chart.key}-${range.key}`);

      // Point at several places along the chart; each tooltip must show money.
      const span = await plotSpan(canvas, texts);
      for (const fx of [0.05, 0.35, 0.65, 0.95]) {
        await pointAt(page, canvas, span, fx);
        const shown = await settledText(canvas);
        expectNoBrokenNumbers(shown, `${where}, tooltip at ${Math.round(fx * 100)}%`);
        const lines = shown.map((t) => t.text).filter((t) => t.includes(': '));
        expect(lines.length, `${where}: tooltip shown at ${Math.round(fx * 100)}%`).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line, `${where}: tooltip line`).toMatch(VALUE_LINE);
        }
      }
      await saveShot(card, testInfo, `${chart.key}-${range.key}-tooltip`);
    }

    expect(errors, 'console errors').toEqual([]);
  });
}
