import { defineConfig, devices } from '@playwright/test';

// Pages 빌드를 검사한다. 루트에서 `npm run test:pages`로 실행한다.
export default defineConfig({
  testDir: './pages',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4174' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node pages-server.mjs',
    url: 'http://localhost:4174/business-core-erp/',
    reuseExistingServer: false,
  },
});
