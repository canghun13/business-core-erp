import base from './jest.config.js';

// U6 시험 테이블이 있을 때만 쓴다. `test`와 `test:db`의 대상이 아니다.
/** @type {import('jest').Config} */
export default {
  ...base,
  testMatch: ['<rootDir>/test/**/*.u6-test.ts'],
  maxWorkers: 1,
  testTimeout: 60_000,
};
