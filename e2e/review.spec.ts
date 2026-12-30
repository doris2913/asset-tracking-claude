import { expect, test } from '@playwright/test';
import { BASE, openDashboard } from './helpers';

// Sample data runs from 2021-01-15 to 2026-12-28, so 2021 and 2026 are partial.

test('yearly review shows saved vs earned and allocation shares for each year', async ({ page }, testInfo) => {
  const errors = await openDashboard(page, `${BASE}review/`);
  await expect(page.getByRole('heading', { name: '年度回顧', level: 1 })).toBeVisible();

  const years = page.getByRole('group', { name: '年度回顧' }).getByRole('button');
  await expect(years).toHaveText(['2026', '2025', '2024', '2023', '2022', '2021']);
  await expect(years.first()).toHaveAttribute('aria-pressed', 'true');

  const checkYear = async (year: string, partial: boolean) => {
    await page.getByRole('button', { name: year, exact: true }).click();
    await expect(page.getByRole('heading', { name: `${year} 年`, level: 2 })).toBeVisible();
    const notice = page.getByText('這一年的快照只涵蓋');
    if (partial) await expect(notice).toBeVisible();
    else await expect(notice).toHaveCount(0);

    const tiles = page.getByTestId('review-tile');
    await expect(tiles).toHaveCount(6);
    for (const label of ['年初淨值', '年底淨值', '一年變化', '存入的錢', '投資賺的']) {
      await expect(tiles.filter({ hasText: label })).toContainText(/\$[\d,]+/);
    }
    await expect(tiles.filter({ hasText: '報酬率' })).toContainText(/%|—/);

    const rows = page.getByTestId('review-row');
    expect(await rows.count()).toBeGreaterThanOrEqual(5);
    await expect(rows.filter({ hasText: '台股' })).toContainText(/\d+\.\d%/);

    const body = await page.locator('main').innerText();
    expect(body, `${year}: broken number on the page`).not.toMatch(/NaN|非數值|undefined|Infinity/);
    // Nothing wider than the screen on a phone.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${year}: page wider than the screen`).toBeLessThanOrEqual(1);

    await page.locator('main').screenshot({
      path: `e2e-screenshots/${testInfo.project.name}/review-${year}.png`,
      animations: 'disabled',
    });
  };

  await checkYear('2026', true);
  await checkYear('2025', false);
  await checkYear('2021', true);

  expect(errors, 'console errors').toEqual([]);
});
