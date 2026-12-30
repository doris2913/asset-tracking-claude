import { expect, test } from '@playwright/test';
import { BASE, openDashboard, saveShot } from './helpers';

// The sample data records one split: Apple, 2024-06-10, 1 → 4, 30 → 120 shares.

test('split history lists the recorded split and can fix or delete it', async ({ page }, testInfo) => {
  const errors = await openDashboard(page, `${BASE}assets/`);
  const card = page.locator('div.card', { has: page.getByRole('heading', { name: '分拆紀錄', exact: true }) });
  const row = card.getByTestId('split-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Apple');
  await expect(row).toContainText('AAPL');
  await expect(row).toContainText('2024-06-10');
  await expect(row).toContainText('1 → 4');
  await expect(row).toContainText('30 → 120');
  await saveShot(card, testInfo, 'split-log');

  const storedShares = () =>
    page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('asset-tracker-data')!);
      return {
        shares: data.currentAssets.assets.find((a: any) => a.symbol === 'AAPL').shares,
        events: data.stockSplitEvents,
      };
    });

  // Fix the ratio to 1 → 5 and let it correct the current shares (120 → 150).
  await row.getByRole('button', { name: '編輯' }).click();
  await row.getByLabel('比例（舊 → 新） new').fill('5');
  const adjust = row.getByRole('checkbox');
  await expect(adjust).toBeChecked();
  await expect(row).toContainText('從 120 改成 150');
  await saveShot(card, testInfo, 'split-edit');
  await row.getByRole('button', { name: '儲存' }).click();
  await expect(row).toContainText('1 → 5');
  await expect(row).toContainText('30 → 150');
  expect(await storedShares()).toMatchObject({ shares: 150, events: [{ ratio: 5, date: '2024-06-10' }] });

  // Delete it without touching the shares.
  await row.getByRole('button', { name: '刪除' }).click();
  await expect(row).toContainText('還原成 30');
  await row.getByRole('checkbox').uncheck();
  await row.getByRole('button', { name: '刪除' }).last().click();
  await expect(card).toHaveCount(0);
  expect(await storedShares()).toEqual({ shares: 150, events: [] });

  expect(errors, 'console errors').toEqual([]);
});
