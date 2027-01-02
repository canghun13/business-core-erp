// 실제 API와 TiDB를 쓰는 화면 시험. 시험 데이터만 만들고 지운다(11의 13절).
//   sops exec-env ../erp-secrets/dev.env "npm run test:e2e:db"
// trace·screenshot·video는 끈다.
import { randomBytes, randomUUID } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// 설정은 실행기와 작업자가 각각 읽는다. 값은 처음 만든 것을 물려받는다.
process.env.E2E_RUN ??= randomUUID().slice(0, 8);
process.env.JWT_SECRET = process.env.E2E_SECRET ??= randomBytes(48).toString('base64url');
process.env.AUTH_ENVIRONMENT = `test-${process.env.E2E_RUN}`;
process.env.CORS_ORIGINS = 'http://localhost:4173';

export default defineConfig({
  testDir: './db',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  workers: 1,
  timeout: 180_000,
  use: { baseURL: 'http://localhost:4173', trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: 'npm run start --workspace=@erp/api',
      url: 'http://localhost:3000/health/live',
      env: { PORT: '3000' },
      reuseExistingServer: false,
    },
    {
      command: 'npm run preview --workspace=@erp/web',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
    },
  ],
});
