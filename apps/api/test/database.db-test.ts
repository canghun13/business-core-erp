import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import { loadConfig } from '../src/common/config.js';
import { Database } from '../src/common/database.js';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

// 공용 DB이므로 읽기 전용 확인만 한다. 데이터를 쓰는 테스트는 테스트 전용 테넌트·식별자를 사용한다.
describe('TiDB 연결', () => {
  it('SELECT 1에 성공한다', async () => {
    const config = loadConfig();
    if (!config.database) throw new Error('DATABASE_URL이 필요합니다.');

    const database = new Database(config);
    try {
      await expect(database.isReachable()).resolves.toBe(true);
    } finally {
      await database.onApplicationShutdown();
    }
  });
});
