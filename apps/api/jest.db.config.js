import base from './jest.config.js';

// 공용 TiDB에 접속하는 테스트. `npm run test:db`로만 실행한다.
/** @type {import('jest').Config} */
export default {
  ...base,
  testMatch: ['<rootDir>/test/**/*.db-test.ts'],
  maxWorkers: 1,
  testTimeout: 30_000,
};
