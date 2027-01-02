// 로그인과 세션 발급을 실제 TiDB에서 확인한다. erp_dev로만 실행한다. JWT 키는 실행마다 메모리에서
// 만든다. 쓰는 행은 TEST 테넌트와 test-<실행 ID> 계정뿐이며 마지막에 자기 행만 지운다.
//   sops exec-env ../erp-secrets/dev.env "npm run test:db -- identity-login"
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { AuditService } from '../src/audit/audit.service.js';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/common/auth/cookie.js';
import { verifyAccessToken } from '../src/common/auth/jwt.js';
import { createLoginThrottle } from '../src/common/auth/login-throttle.js';
import { createPasswordHasher } from '../src/common/auth/password.js';
import { loadConfig } from '../src/common/config.js';
import { Database, poolOptions } from '../src/common/database.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { IdentityRepository } from '../src/identity/identity.repository.js';
import { LoginService } from '../src/identity/login.service.js';
import { TenancyService } from '../src/tenancy/tenancy.service.js';
import { assertDevAccount } from './db-account.js';

const run = randomUUID().slice(0, 8);
const CODE = `TEST-${run}`;
const ENV = `test-${run}`;
const ORIGIN = 'https://web.example.invalid';
const PASSWORD = '올바른 말 배터리 스테이플';
const DAY = 24 * 60 * 60_000;
const email = (label: string) => `test-${run}-${label}@example.invalid`;

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'test',
  CORS_ORIGINS: ORIGIN,
  JWT_SECRET: randomBytes(48).toString('base64url'),
  AUTH_ENVIRONMENT: ENV,
});
if (!config.database?.ssl) throw new Error('DATABASE_URL과 DATABASE_SSL=true가 필요합니다.');
assertDevAccount(config.database.url);

// 드라이버 오류에는 계정과 주소가 섞일 수 있어 코드만 남긴다.
const safe = (body: () => Promise<void>) => async () => {
  try {
    await body();
  } catch (error) {
    if ((error as { matcherResult?: unknown }).matcherResult) throw error;
    const code = (error as { code?: string }).code ?? (error as Error).name;
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`DB 오류 code=${code}`);
  }
};

let app: NestFastifyApplication;
let db: PrismaClient;
const tenantIds: string[] = [];
const userIds: string[] = [];
const ids = {} as Record<'a' | 'b' | 'suspended', string>;

async function tenant(label: 'a' | 'b' | 'suspended', data: object = {}) {
  const created = await db.tenant.create({
    data: { code: `${CODE}-${label}`, name: `${CODE} ${label}`, type: 'TEST', ...data },
  });
  tenantIds.push(created.id);
  ids[label] = created.id;
}

async function user(label: string, tenants: string[], data: object = {}) {
  const passwordHash = await createPasswordHasher().hash(PASSWORD);
  const created = await db.appUser.create({
    data: { email: email(label), displayName: CODE, passwordHash, ...data },
  });
  userIds.push(created.id);
  for (const tenantId of tenants) {
    await db.membership.create({ data: { tenantId, userId: created.id } });
  }
  return created.id;
}

// 비밀번호 묶음(접속 주소당 분 20회)에 걸리지 않게 요청마다 주소를 바꾼다.
let address = 0;
const login = (label: string, password = PASSWORD) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    remoteAddress: `10.0.${Math.floor(++address / 250)}.${(address % 250) + 1}`,
    headers: {
      origin: ORIGIN,
      'x-requested-with': 'erp-web',
      'content-type': 'application/json',
      'user-agent': 'db-test',
    },
    payload: JSON.stringify({ email: email(label), password }),
  });

const sessionsOf = (userId: string) =>
  db.authSession.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
const active = async (userId: string) =>
  (await sessionsOf(userId)).filter((s) => s.revokedAt === null && s.idleExpiresAt > new Date());

async function seedSession(userId: string, data: Partial<{ [key: string]: unknown }> = {}) {
  const now = Date.now();
  const created = await db.authSession.create({
    data: {
      userId,
      environment: ENV,
      idleExpiresAt: new Date(now + DAY),
      absoluteExpiresAt: new Date(now + 7 * DAY),
      lastRefreshedAt: new Date(now),
      ...data,
    },
  });
  await db.authRefreshToken.create({
    data: { sessionId: created.id, tokenHash: hashToken(randomUUID()) },
  });
  return created.id;
}

beforeAll(async () => {
  console.log(`실행 ID ${run}`);
  app = await createApp(config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = app.get(Database).prisma;
  await tenant('a', { sessionIdleMinutes: 60 });
  await tenant('b');
  await tenant('suspended', { status: 'SUSPENDED' });
});

afterAll(async () => {
  await app?.close();
});

describe('로그인과 세션 발급', () => {
  it(
    '세션과 refresh token 해시를 저장하고 쿠키와 access token을 발급한다',
    safe(async () => {
      const userId = await user('ok', [ids.a]);
      const started = Date.now();
      const response = await login('ok');
      console.log(`로그인 응답 ${Date.now() - started}ms`);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toMatchObject({ expiresIn: 600, tenantId: ids.a, user: { id: userId } });

      const cookie = String(response.headers['set-cookie']);
      const token = /^__Secure-erp_rt=([A-Za-z0-9_-]{43});/.exec(cookie)![1]!;
      expect(cookie).toContain(
        'Max-Age=604800; Path=/api/v1/auth; Secure; HttpOnly; SameSite=Strict',
      );
      expect(response.body).not.toContain(token);

      const [session, extra] = await sessionsOf(userId);
      expect(extra).toBeUndefined();
      expect(session).toMatchObject({
        environment: ENV,
        lastTenantId: ids.a,
        userAgent: 'db-test',
        revokedAt: null,
      });
      expect(session!.idleExpiresAt.getTime() - session!.createdAt.getTime()).toBe(60 * 60_000);
      expect(session!.absoluteExpiresAt.getTime() - session!.createdAt.getTime()).toBe(7 * DAY);
      const tokens = await db.authRefreshToken.findMany({ where: { sessionId: session!.id } });
      expect(tokens.map((t) => [t.tokenHash, t.rotatedAt])).toEqual([[hashToken(token), null]]);

      const verified = verifyAccessToken(config.auth!, 'erp-api', body.accessToken);
      expect(verified).toMatchObject({
        ok: true,
        claims: { sub: userId, sid: session!.id, tid: ids.a },
      });
      const events = await db.authEvent.findMany({ where: { userId } });
      expect(events).toMatchObject([
        { type: 'LOGIN_SUCCEEDED', sessionId: session!.id, tenantId: ids.a, environment: ENV },
      ]);
      const stored = JSON.stringify([session, tokens, events]);
      for (const secret of [token, body.accessToken, PASSWORD, email('ok')]) {
        expect(stored).not.toContain(secret);
      }
    }),
  );

  it(
    '없는 계정·틀린 비밀번호·비활성 계정은 같은 401, 활성 멤버십이 없으면 403이다',
    safe(async () => {
      const off = await user('off', [ids.a], { status: 'DISABLED' });
      const none = await user('none', [ids.suspended]);
      await db.membership.create({
        data: { tenantId: ids.a, userId: none, status: 'DISABLED' },
      });
      for (const response of [
        await login('missing'),
        await login('ok', `${PASSWORD}!`),
        await login('off'),
      ]) {
        expect(response.statusCode).toBe(401);
        expect(response.json().code).toBe('INVALID_CREDENTIALS');
        expect(response.headers['set-cookie']).toBeUndefined();
      }
      // 비활성 멤버십과 정지된 테넌트만 있다.
      const response = await login('none');
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe('NO_ACTIVE_MEMBERSHIP');
      expect(await sessionsOf(off)).toHaveLength(0);
      expect(await sessionsOf(none)).toHaveLength(0);
    }),
  );

  it(
    '테넌트가 여럿이면 처음에는 고르지 않고, 마지막 세션의 테넌트를 고른다',
    safe(async () => {
      const userId = await user('multi', [ids.a, ids.b]);
      const first = (await login('multi')).json();
      expect(first.tenantId).toBeNull();
      expect(first.memberships).toHaveLength(2);
      await seedSession(userId, { lastTenantId: ids.b });
      const next = (await login('multi')).json();
      expect(next.tenantId).toBe(ids.b);
      // 가장 엄격한 유휴 시간(테넌트 a의 60분).
      const latest = (await sessionsOf(userId)).at(-1)!;
      expect(latest.idleExpiresAt.getTime() - latest.createdAt.getTime()).toBe(60 * 60_000);
    }),
  );

  it(
    '약한 해시는 로그인할 때 바꾼다',
    safe(async () => {
      const salt = randomBytes(16);
      const key = scryptSync(PASSWORD, salt, 32, { N: 16_384, r: 8, p: 1 });
      const weak = `scrypt$N=16384,r=8,p=1$${salt.toString('base64')}$${key.toString('base64')}`;
      const userId = await user('weak', [ids.a], { passwordHash: weak });
      expect((await login('weak')).statusCode).toBe(200);
      const saved = await db.appUser.findUniqueOrThrow({ where: { id: userId } });
      expect(saved.passwordHash).toMatch(/^scrypt\$N=16384,r=8,p=5\$/);
      expect((await login('weak')).statusCode).toBe(200);
    }),
  );

  it(
    '5회 실패 뒤에는 429와 Retry-After이고 지연 이벤트는 하나다',
    safe(async () => {
      const userId = await user('slow', [ids.a]);
      for (let i = 0; i < 5; i += 1) expect((await login('slow', 'wrong')).statusCode).toBe(401);
      const response = await login('slow');
      expect(response.statusCode).toBe(429);
      expect(response.json().code).toBe('LOGIN_THROTTLED');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      expect(await sessionsOf(userId)).toHaveLength(0);
      const events = await db.authEvent.findMany({ where: { userId } });
      expect(events.map((event) => event.type)).toEqual(['LOGIN_THROTTLED']);
    }),
  );
});

describe('트랜잭션과 동시성', () => {
  it(
    '활성 세션 9개에서 동시에 5번 로그인해도 10개를 넘지 않는다',
    safe(async () => {
      const userId = await user('limit', [ids.a]);
      for (let i = 0; i < 9; i += 1) await seedSession(userId);
      const responses = await Promise.all(Array.from({ length: 5 }, () => login('limit')));
      expect(responses.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
      expect(await active(userId)).toHaveLength(10);
      const revoked = (await sessionsOf(userId)).filter((s) => s.revokedAt);
      expect(revoked.map((s) => s.revokeReason)).toEqual(Array(4).fill('SESSION_LIMIT'));
      const events = await db.authEvent.findMany({
        where: { userId, type: 'SESSION_REVOKED' },
      });
      expect(events.map((e) => e.sessionId).sort()).toEqual(revoked.map((s) => s.id).sort());
    }),
  );

  // 해시 계산 없이 트랜잭션만 겹친다. 연결 풀(3)만큼이 동시에 시작한다.
  it(
    '동시에 시작한 트랜잭션도 계정 잠금 뒤 최신 세션 수를 센다',
    safe(async () => {
      const userId = await user('race', [ids.a]);
      for (let i = 0; i < 9; i += 1) await seedSession(userId);
      const repository = app.get(IdentityRepository);
      await Promise.all(
        Array.from({ length: 6 }, () =>
          repository.transaction(async (tx) => {
            await repository.lockUser(tx, userId);
            const now = new Date();
            await repository.revokeOldSessions(tx, userId, now, 9);
            await repository.createSession(tx, {
              id: randomUUID(),
              userId,
              environment: ENV,
              lastTenantId: ids.a,
              userAgent: null,
              now,
              idleExpiresAt: new Date(now.getTime() + DAY),
              absoluteExpiresAt: new Date(now.getTime() + DAY),
              tokenId: randomUUID(),
              tokenHash: hashToken(randomUUID()),
            });
          }),
        ),
      );
      expect(await active(userId)).toHaveLength(10);
    }),
  );

  it(
    '중간에 실패하면 세션·토큰·폐기·해시 변경이 남지 않는다',
    safe(async () => {
      const userId = await user('atomic', [ids.a]);
      for (let i = 0; i < 10; i += 1) await seedSession(userId);
      const audit = app.get(AuditService);
      const spy = jest
        .spyOn(audit, 'recordAuthEvents')
        .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'TEST_FAILURE' }));
      const response = await login('atomic');
      spy.mockRestore();
      expect(response.statusCode).toBe(500);
      expect(response.headers['set-cookie']).toBeUndefined();
      const sessions = await sessionsOf(userId);
      expect(sessions).toHaveLength(10);
      expect(sessions.every((s) => s.revokedAt === null)).toBe(true);
      expect(
        await db.authRefreshToken.count({
          where: { sessionId: { in: sessions.map((s) => s.id) } },
        }),
      ).toBe(10);
    }),
  );

  it(
    '끝난 지 30일이 지난 세션만 지운다',
    safe(async () => {
      const userId = await user('stale', [ids.a]);
      const old = await seedSession(userId, { revokedAt: new Date(Date.now() - 31 * DAY) });
      const expired = await seedSession(userId, {
        idleExpiresAt: new Date(Date.now() - 31 * DAY),
      });
      const recent = await seedSession(userId, { revokedAt: new Date(Date.now() - 29 * DAY) });
      expect((await login('stale')).statusCode).toBe(200);
      const left = (await sessionsOf(userId)).map((s) => s.id);
      expect(left).toContain(recent);
      expect(left).not.toContain(old);
      expect(left).not.toContain(expired);
      expect(
        await db.authRefreshToken.count({ where: { sessionId: { in: [old, expired] } } }),
      ).toBe(0);
    }),
  );
});

describe('질의 수와 실행 계획', () => {
  it(
    '로그인 한 번의 질의가 적고 조회는 인덱스를 쓴다',
    safe(async () => {
      await user('plan1', [ids.a]);
      await user('plan2', [ids.a, ids.b]);
      const logged = new PrismaClient({
        adapter: new PrismaMariaDb(poolOptions(config.database!)),
        log: [{ emit: 'event', level: 'query' }],
      });
      const queries: { query: string; params: string }[] = [];
      logged.$on('query', (event) => queries.push(event));
      const service = new LoginService(
        config,
        new IdentityRepository({ prisma: logged } as unknown as Database),
        new TenancyService({ prisma: logged } as unknown as Database),
        new AuditService(),
        createPasswordHasher(),
        createLoginThrottle(),
      );
      const plans = new Map<string, string>();
      try {
        for (const label of ['plan1', 'plan2']) {
          queries.length = 0;
          await service.login({ email: email(label), password: PASSWORD }, 'db-test');
          const statements = [...queries];
          console.log(
            `${label}: 질의 ${statements.length}개\n` +
              statements.map((s) => s.query.replace(/`\w+`\./g, '').slice(0, 90)).join('\n'),
          );
          expect(statements.length).toBeLessThanOrEqual(15);
          for (const { query, params } of statements) {
            if (!/^\s*SELECT/i.test(query)) continue;
            // 로그의 매개변수는 문자열이라 LIMIT·OFFSET에는 상수를 넣는다.
            const values = JSON.parse(params) as unknown[];
            const count = (query.match(/(LIMIT|OFFSET) \?/g) ?? []).length;
            const bounds = values.splice(values.length - count, count).map(Number);
            const statement = query.replace(
              /(LIMIT|OFFSET) \?/g,
              (_, word) => `${word} ${bounds.shift()}`,
            );
            const rows = await logged.$queryRawUnsafe<{ id: string; 'access object'?: string }[]>(
              `EXPLAIN ${statement}`,
              ...values,
            );
            plans.set(
              query.replace(/`\w+`\./g, '').slice(0, 70),
              rows.map((r) => `${r.id} ${r['access object'] ?? ''}`.trim()).join(' | '),
            );
          }
        }
      } finally {
        await logged.$disconnect();
      }
      console.log([...plans].map(([q, plan]) => `${q}\n  ${plan}`).join('\n'));
      expect([...plans.values()].filter((plan) => plan.includes('TableFullScan'))).toEqual([]);
    }),
  );
});

describe('정리', () => {
  it(
    '이번 실행의 행만 지운다',
    safe(async () => {
      // 선택 정리 조건: 이번 실행이 만든 ID이고 TEST 유형과 실행 ID가 모두 맞아야 한다.
      const tenants = await db.tenant.findMany({ where: { id: { in: tenantIds } } });
      expect(tenants).toHaveLength(tenantIds.length);
      expect(tenants.every((t) => t.type === 'TEST' && t.code.startsWith(CODE))).toBe(true);
      const users = await db.appUser.findMany({ where: { id: { in: userIds } } });
      expect(users.every((u) => u.email.startsWith(`test-${run}-`))).toBe(true);
      expect(
        await db.membership.count({
          where: { userId: { in: userIds }, tenantId: { notIn: tenantIds } },
        }),
      ).toBe(0);
      const sessionIds = (
        await db.authSession.findMany({
          where: { userId: { in: userIds }, environment: ENV },
          select: { id: true },
        })
      ).map((s) => s.id);

      const targets = {
        auth_refresh_token: { sessionId: { in: sessionIds } },
        auth_session: { id: { in: sessionIds } },
        auth_event: { OR: [{ userId: { in: userIds } }, { environment: ENV }] },
        membership: { tenantId: { in: tenantIds } },
        tenant: { id: { in: tenantIds } },
        app_user: { id: { in: userIds } },
      };
      const models = {
        auth_refresh_token: db.authRefreshToken,
        auth_session: db.authSession,
        auth_event: db.authEvent,
        membership: db.membership,
        tenant: db.tenant,
        app_user: db.appUser,
      };
      type Table = {
        count(args: { where: object }): Promise<number>;
        deleteMany(args: { where: object }): Promise<{ count: number }>;
      };
      const report: string[] = [];
      for (const [name, where] of Object.entries(targets)) {
        const table = models[name as keyof typeof models] as unknown as Table;
        const planned = await table.count({ where });
        const { count } = await table.deleteMany({ where });
        expect([name, count]).toEqual([name, planned]);
        expect([name, await table.count({ where })]).toEqual([name, 0]);
        report.push(`${name}=${count}`);
      }
      console.log(`삭제 ${report.join(' ')}`);
    }),
  );
});
