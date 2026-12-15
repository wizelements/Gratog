import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.BASE_URL;
if (!baseURL) throw new Error('Set BASE_URL explicitly before running the customer journey suite.');

export default defineConfig({
  testDir: './e2e',
  testMatch: 'production-customer-journeys.spec.ts',
  timeout: 45_000,
  expect: { timeout: 12_000 },
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? 'off' : 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      args: process.env.PRODUCT_3D_PILOT === '1' ? ['--enable-unsafe-swiftshader'] : [],
    },
  },
  projects: [
    { name: 'customer-desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'customer-mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
});
