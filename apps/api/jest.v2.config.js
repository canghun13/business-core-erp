import base from './jest.config.js';

// V2 시험 테이블이 있을 때만 쓴다. `test`와 `test:db`의 대상이 아니다. 먼저 시험 클라이언트를 생성한다.
/** @type {import('jest').Config} */
export default {
  ...base,
  testMatch: ['<rootDir>/test/v2-trial/*.v2-test.ts'],
  maxWorkers: 1,
  testTimeout: 60_000,
};
