import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const candidateExecutable =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  ['/opt/brave.com/brave/brave', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) =>
    fs.existsSync(p)
  );

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: {
    timeout: 12_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173',
    headless: true,
    launchOptions: {
      ...(candidateExecutable ? { executablePath: candidateExecutable } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
});
