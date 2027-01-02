// 인증 테스트용 설정. 키는 실행마다 메모리에서 만들고 저장하지 않는다.
import { randomBytes } from 'node:crypto';

export const ORIGIN = 'https://web.example.invalid';

export const newSecret = () => randomBytes(32).toString('base64url');

export const authEnv = (overrides: Record<string, string> = {}): Record<string, string> => ({
  NODE_ENV: 'test',
  CORS_ORIGINS: ORIGIN,
  JWT_SECRET: newSecret(),
  AUTH_ENVIRONMENT: 'test-unit',
  ...overrides,
});
