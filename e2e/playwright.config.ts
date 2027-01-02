import { defineConfig, devices } from '@playwright/test';

// 빌드 결과를 검사한다. 루트에서 `npm run test:e2e`로 실행한다.
export default defineConfig({
  testDir: './tests',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: 'npm run start --workspace=@erp/api',
      url: 'http://localhost:3000/health/live',
      env: { PORT: '3000', CORS_ORIGINS: 'http://localhost:4173', DATABASE_URL: '' },
      reuseExistingServer: false,
    },
    {
      command: 'npm run preview --workspace=@erp/web',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
    },
  ],
});
