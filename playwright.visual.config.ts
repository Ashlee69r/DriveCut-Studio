import fs from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';

const defaultExecutable = chromium.executablePath();
const containerHeadlessShell =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const executablePath = fs.existsSync(defaultExecutable)
  ? undefined
  : fs.existsSync(containerHeadlessShell)
    ? containerHeadlessShell
    : undefined;

export default defineConfig({
  testDir: './src/tests',
  testMatch: ['**/visual-regression.spec.ts'],
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}-{projectName}{ext}',
  timeout: 45_000,
  expect: {
    timeout: 12_000,
    toHaveScreenshot: {
      animations: 'disabled',
      maxDiffPixelRatio: 0.025,
    },
  },
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-visual-report', open: 'never' }]],
  projects: [
    {
      name: 'desktop-1280',
      use: {
        baseURL: 'http://127.0.0.1:4174',
        headless: true,
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
        launchOptions: executablePath ? { executablePath } : undefined,
      },
    },
    {
      name: 'mobile-390',
      use: {
        baseURL: 'http://127.0.0.1:4174',
        headless: true,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        launchOptions: executablePath ? { executablePath } : undefined,
      },
    },
  ],
  webServer: {
    command: 'PORT=4174 VITE_E2E_TEST=true npx tsx server.ts',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
