// 로그인 밖에서 기존 비밀번호를 확인할 때도 계정 지연(U28)을 적용한다.
import type { createLoginThrottle } from '../common/auth/login-throttle.js';
import type { createPasswordHasher } from '../common/auth/password.js';
import { RetryableException } from '../common/problem.filter.js';

export async function checkPassword(
  throttle: ReturnType<typeof createLoginThrottle>,
  hasher: ReturnType<typeof createPasswordHasher>,
  email: string,
  password: string,
  stored: string | null,
): Promise<{ valid: boolean; delayStarted: boolean }> {
  const wait = throttle.attempt(email);
  if (wait > 0) throw new RetryableException(429, 'LOGIN_THROTTLED', wait);
  try {
    const { valid } = await hasher.verify(password, stored);
    if (!valid) return { valid, delayStarted: throttle.fail(email) };
    throttle.clear(email);
    return { valid, delayStarted: false };
  } finally {
    throttle.release(email);
  }
}
