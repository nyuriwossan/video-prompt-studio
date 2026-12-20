import { defineConfig } from '@playwright/test';

// この環境では Playwright のブラウザを取得できないため、インストール済みの Google Chrome を使う。
// Firefox・WebKit（Safari相当）の自動テストは実行していない（実機確認で補う）。
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'reports/e2e.json' }]],
  use: { channel: 'chrome', baseURL: 'http://localhost:4319', trace: 'off', acceptDownloads: true },
  webServer: { command: 'node tests/e2e/server.mjs . 4319', port: 4319, reuseExistingServer: false },
  projects: [
    { name: 'mobile-390', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 } },
    { name: 'desktop-1280', use: { viewport: { width: 1280, height: 860 } } },
  ],
});
