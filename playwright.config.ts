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
  testMatch: ['**/navigation.test.ts'],
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1280, height: 800 },
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  webServer: {
    command: 'PORT=4173 VITE_E2E_TEST=true npx tsx server.ts',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
