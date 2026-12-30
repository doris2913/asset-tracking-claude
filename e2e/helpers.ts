import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { buildSampleData } from './sampleData';
import { installCanvasTextRecorder, type DrawnText } from './canvasText';

export const BASE = '/asset-tracking-claude/';
const ORIGIN = 'http://127.0.0.1:4173';

/** Seeds localStorage, blocks outside network and records console errors. */
export async function openDashboard(page: Page, path: string = BASE): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  // Nothing on the dashboard should need the internet; keep runs repeatable.
  await page.route((url) => !url.href.startsWith(ORIGIN), (route) => route.abort());

  const data = buildSampleData();
  await page.addInitScript((json: string) => {
    localStorage.setItem('asset-tracker-data', json);
    localStorage.setItem('asset-tracker-language', 'zh-TW');
  }, JSON.stringify(data));
  await page.addInitScript(installCanvasTextRecorder);

  await page.goto(path);
  return errors;
}

/** The dashboard card whose heading is `title`, and its chart canvas. */
export function chartCard(page: Page, title: string): { card: Locator; canvas: Locator } {
  const card = page.locator('div.card', { has: page.getByRole('heading', { name: title, exact: true }) });
  return { card, canvas: card.locator('canvas').first() };
}

export async function drawnText(canvas: Locator): Promise<DrawnText[]> {
  return canvas.evaluate((el) => window.__drawnText(el as HTMLCanvasElement));
}

/** Waits until Chart.js has finished animating (two equal reads in a row). */
export async function settledText(canvas: Locator): Promise<DrawnText[]> {
  let prev = '';
  for (let i = 0; i < 20; i++) {
    await canvas.page().waitForTimeout(250);
    const now = await drawnText(canvas);
    const key = JSON.stringify(now);
    if (now.length > 0 && key === prev) return now;
    prev = key;
  }
  return drawnText(canvas);
}

const BAD_NUMBER = /NaN|非數值|undefined|Infinity|∞/;

/** No drawn text may show a broken number. */
export function expectNoBrokenNumbers(texts: DrawnText[], where: string) {
  const bad = texts.filter((t) => BAD_NUMBER.test(t.text)).map((t) => t.text);
  expect(bad, `${where}: text drawn with a broken number`).toEqual([]);
}

/**
 * X-axis labels are the drawn texts that match `pattern`, on the lowest row.
 * They must not overlap each other and must stay inside the canvas.
 */
export async function expectAxisLabelsFit(canvas: Locator, texts: DrawnText[], pattern: RegExp, where: string) {
  const candidates = texts.filter((t) => pattern.test(t.text));
  expect(candidates.length, `${where}: x-axis labels drawn`).toBeGreaterThanOrEqual(2);
  const lowest = Math.max(...candidates.map((t) => t.bottom));
  const row = candidates.filter((t) => Math.abs(t.bottom - lowest) < 4).sort((a, b) => a.left - b.left);
  expect(row.length, `${where}: x-axis labels on one row`).toBeGreaterThanOrEqual(2);
  const width = await canvas.evaluate((el) => (el as HTMLCanvasElement).clientWidth);
  for (let i = 0; i + 1 < row.length; i++) {
    const gap = row[i + 1].left - row[i].right;
    expect(
      gap,
      `${where}: "${row[i].text}" and "${row[i + 1].text}" overlap (gap ${gap.toFixed(1)} px)`
    ).toBeGreaterThanOrEqual(2);
  }
  expect(row[0].left, `${where}: first label "${row[0].text}" cut off`).toBeGreaterThanOrEqual(-1);
  expect(row[row.length - 1].right, `${where}: last label "${row[row.length - 1].text}" cut off`).toBeLessThanOrEqual(width + 1);
  return row.map((t) => t.text);
}

const MONEY = /^-?(NT|US)?\$\s?-?[\d,]+$/;

/**
 * Left and right edges of the plotting area, in CSS pixels from the canvas's
 * left edge: right of the y-axis money labels, up to the canvas's right edge.
 * Chart.js ignores taps outside this area, so the tests point inside it.
 */
export async function plotSpan(canvas: Locator, texts: DrawnText[]) {
  const width = await canvas.evaluate((el) => (el as HTMLCanvasElement).clientWidth);
  const yLabels = texts.filter((t) => MONEY.test(t.text));
  const left = yLabels.length > 0 ? Math.max(...yLabels.map((t) => t.right)) + 8 : width * 0.25;
  return { left, right: width - 4 };
}

/** Taps (phones) or hovers (desktop) at a fraction of the plotting area. */
export async function pointAt(page: Page, canvas: Locator, span: { left: number; right: number }, fx: number, fy = 0.55) {
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('chart canvas has no box');
  const x = box.x + span.left + (span.right - span.left) * fx;
  const y = box.y + box.height * fy;
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.move(x, y);
}

export async function saveShot(locator: Locator, testInfo: TestInfo, name: string) {
  await locator.screenshot({
    path: `e2e-screenshots/${testInfo.project.name}/${name}.png`,
    animations: 'disabled',
  });
}
