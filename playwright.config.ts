import { defineConfig, devices } from '@playwright/test';

// Real-browser checks of the built site (run `npm run build` first).
// Phones use WebKit, the engine behind Safari on iPhone, plus one Chromium
// phone and a desktop window.
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node e2e/serve.mjs out',
    url: 'http://127.0.0.1:4173/asset-tracking-claude/',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'iphone-webkit',
      use: { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 },
    },
    {
      name: 'iphone-se-webkit',
      use: { ...devices['iPhone SE'], viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 },
    },
    {
      name: 'iphone-chromium',
      use: {
        ...devices['Pixel 7'],
        userAgent: devices['iPhone 14'].userAgent,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
      },
    },
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
});
