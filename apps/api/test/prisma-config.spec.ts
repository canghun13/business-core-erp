import { expect, it } from '@jest/globals';

it('잘못된 DATABASE_URL 오류에 원문이 없다', async () => {
  // 이미 있는 환경 변수는 apps/api/.env보다 우선한다.
  process.env.DATABASE_URL = 'mysql://user:DUMMY-SECRET#x@host.invalid:4000/db';
  process.env.DATABASE_SSL = 'true';

  const error = await import('../prisma.config.js').then(
    () => null,
    (reason: Error) => reason,
  );

  expect(error?.message).toContain('DATABASE_URL');
  expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('DUMMY-SECRET');
});
