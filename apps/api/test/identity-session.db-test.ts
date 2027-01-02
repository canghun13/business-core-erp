// 갱신·로그아웃·me·권한 검사를 실제 TiDB에서 확인한다. erp_dev로만 실행한다. JWT 키는 실행마다
// 메모리에서 만든다. 쓰는 행은 TEST 테넌트와 test-<실행 ID> 계정뿐이며 마지막에 자기 행만 지운다.
//   sops exec-env ../erp-secrets/dev.env "npm run test:db -- identity-session"
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { AccessService } from '../src/access/access.service.js';
import { PermissionGuard } from '../src/access/permission.guard.js';
import { AuditService } from '../src/audit/audit.service.js';
import { createApp } from '../src/app.js';
import { RequirePermission, type AuthenticatedRequest } from '../src/common/auth/access.js';
import { hashToken } from '../src/common/auth/cookie.js';
import { verifyAccessToken } from '../src/common/auth/jwt.js';
import { createPasswordHasher } from '../src/common/auth/password.js';
import { loadConfig } from '../src/common/config.js';
import { Database, poolOptions } from '../src/common/database.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { AuthGuard } from '../src/identity/auth.guard.js';
import { IdentityRepository } from '../src/identity/identity.repository.js';
import { SessionService } from '../src/identity/session.service.js';
import { TenancyService } from '../src/tenancy/tenancy.service.js';
import { assertDevAccount } from './db-account.js';

const run = randomUUID().slice(0, 8);
const CODE = `TEST-${run}`;
const ENV = `test-${run}`;
const ORIGIN = 'https://web.example.invalid';
const PASSWORD = '올바른 말 배터리 스테이플';
const READ = 'tenancy.company:read';
const MANAGE = 'tenancy.company:manage';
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
let passwordHash: string;
const tenantIds: string[] = [];
const userIds: string[] = [];
const ids = {} as Record<'a' | 'b' | 'c' | 'companyA1' | 'companyA2' | 'companyB', string>;

async function tenant(label: 'a' | 'b' | 'c') {
  const created = await db.tenant.create({
    data: { code: `${CODE}-${label}`, name: `${CODE} ${label}`, type: 'TEST' },
  });
  tenantIds.push(created.id);
  ids[label] = created.id;
}

async function company(tenantId: string, label: 'companyA1' | 'companyA2' | 'companyB') {
  const created = await db.company.create({
    data: { tenantId, code: `${CODE}-${label}`, name: label },
  });
  ids[label] = created.id;
}

async function user(label: string, tenants: string[]) {
  const created = await db.appUser.create({
    data: { email: email(label), displayName: CODE, passwordHash },
  });
  userIds.push(created.id);
  const memberships: string[] = [];
  for (const tenantId of tenants) {
    const membership = await db.membership.create({ data: { tenantId, userId: created.id } });
    memberships.push(membership.id);
  }
  return { id: created.id, memberships };
}

async function assign(
  tenantId: string,
  membershipId: string,
  code: string,
  permissions: string[],
  companyId?: string,
) {
  const role = await db.role.create({ data: { tenantId, code, name: code } });
  await db.rolePermission.createMany({
    data: permissions.map((permissionCode) => ({ tenantId, roleId: role.id, permissionCode })),
  });
  await db.roleAssignment.create({
    data: {
      tenantId,
      membershipId,
      roleId: role.id,
      scopeType: companyId ? 'COMPANY' : 'TENANT',
      companyId: companyId ?? null,
      scopeKey: companyId ? `COMPANY:${companyId}` : 'TENANT',
    },
  });
  return role.id;
}

// 요청 묶음(접속 주소 단위)에 걸리지 않게 요청마다 주소를 바꾼다.
let address = 0;
const remote = () => `10.1.${Math.floor(++address / 250)}.${(address % 250) + 1}`;

const post = (url: string, token?: string, payload?: object) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/auth/${url}`,
    remoteAddress: remote(),
    headers: {
      origin: ORIGIN,
      'x-requested-with': 'erp-web',
      ...(payload && { 'content-type': 'application/json' }),
      ...(token && { cookie: `__Secure-erp_rt=${token}` }),
    },
    payload: payload && JSON.stringify(payload),
  });
const me = (accessToken: string) =>
  app.inject({
    method: 'GET',
    url: '/api/v1/auth/me',
    remoteAddress: remote(),
    headers: { authorization: `Bearer ${accessToken}` },
  });

type Response = Awaited<ReturnType<typeof post>>;
const cookieToken = (response: Response) =>
  /^__Secure-erp_rt=([A-Za-z0-9_-]{43});/.exec(String(response.headers['set-cookie']))?.[1];
const result = (response: Response) => [response.statusCode, response.json().code];
const cleared = (response: Response) =>
  String(response.headers['set-cookie']).startsWith('__Secure-erp_rt=; Max-Age=0;');

function signedIn(response: Response) {
  expect(response.statusCode).toBe(200);
  const body = response.json();
  const verified = verifyAccessToken(config.auth!, 'erp-api', body.accessToken);
  if (!verified.ok) throw new Error('token');
  return {
    access: body.accessToken as string,
    refresh: cookieToken(response)!,
    sessionId: verified.claims.sid,
    tenantId: body.tenantId as string | null,
  };
}

const login = async (label: string) =>
  signedIn(await post('login', undefined, { email: email(label), password: PASSWORD }));

const session = (sessionId: string) =>
  db.authSession.findUniqueOrThrow({ where: { id: sessionId } });
const tokens = (sessionId: string) =>
  db.authRefreshToken.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } });
const events = async (sessionId: string) =>
  (await db.authEvent.findMany({ where: { sessionId }, orderBy: { occurredAt: 'asc' } })).map(
    (event) => [event.type, (event.detail as { reason?: string } | null)?.reason ?? null],
  );

beforeAll(async () => {
  console.log(`실행 ID ${run}`);
  app = await createApp(config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = app.get(Database).prisma;
  passwordHash = await createPasswordHasher().hash(PASSWORD);
  await tenant('a');
  await tenant('b');
  await tenant('c');
  await company(ids.a, 'companyA1');
  await company(ids.a, 'companyA2');
  await company(ids.b, 'companyB');
});

afterAll(async () => {
  await app?.close();
});

describe('갱신', () => {
  it(
    '토큰을 회전하고 유휴 만료를 늘리며 새 access token과 쿠키를 준다',
    safe(async () => {
      await user('rotate', [ids.a]);
      const first = await login('rotate');
      const before = await session(first.sessionId);
      // 늘어나는 것을 보려고 유휴 만료를 1분 뒤로 당긴다(시간대가 어긋나면 만료로 보인다).
      await db.authSession.update({
        where: { id: first.sessionId },
        data: { idleExpiresAt: new Date(Date.now() + 60_000) },
      });
      const response = await post('refresh', first.refresh);
      const next = signedIn(response);
      expect(next.refresh).not.toBe(first.refresh);
      expect(next.sessionId).toBe(first.sessionId);
      expect(response.body).not.toContain(next.refresh);
      expect(String(response.headers['set-cookie'])).toMatch(/Max-Age=604[0-9]{3};/);

      const rows = await tokens(first.sessionId);
      expect(rows.map((t) => [t.tokenHash, t.rotatedAt !== null])).toEqual([
        [hashToken(first.refresh), true],
        [hashToken(next.refresh), false],
      ]);
      const after = await session(first.sessionId);
      expect(after.idleExpiresAt.getTime()).toBeGreaterThan(Date.now() + DAY - 60_000);
      expect(after.absoluteExpiresAt).toEqual(before.absoluteExpiresAt);
      expect(after.lastRefreshedAt.getTime()).toBeGreaterThan(before.lastRefreshedAt.getTime());
      expect((await me(next.access)).statusCode).toBe(200);
      expect(await events(first.sessionId)).toEqual([['LOGIN_SUCCEEDED', null]]);
    }),
  );

  it(
    '같은 토큰의 동시 갱신은 하나만 성공하고 나머지는 충돌이다',
    safe(async () => {
      await user('parallel', [ids.a]);
      const first = await login('parallel');
      const responses = await Promise.all(
        Array.from({ length: 4 }, () => post('refresh', first.refresh)),
      );
      const ok = responses.filter((r) => r.statusCode === 200);
      expect(ok).toHaveLength(1);
      for (const response of responses.filter((r) => r.statusCode !== 200)) {
        expect(result(response)).toEqual([401, 'REFRESH_CONFLICT']);
        expect(response.headers['set-cookie']).toBeUndefined();
      }
      expect(await tokens(first.sessionId)).toHaveLength(2);
      expect((await session(first.sessionId)).revokedAt).toBeNull();
      expect((await post('refresh', cookieToken(ok[0]!))).statusCode).toBe(200);
    }),
  );

  it(
    '10초를 넘긴 재사용은 세션을 폐기하고, 그 세션의 토큰은 모두 거부한다',
    safe(async () => {
      await user('reuse', [ids.a]);
      const first = await login('reuse');
      const next = signedIn(await post('refresh', first.refresh));
      await db.authRefreshToken.updateMany({
        where: { sessionId: first.sessionId, tokenHash: hashToken(first.refresh) },
        data: { rotatedAt: new Date(Date.now() - 11_000) },
      });
      const reused = await post('refresh', first.refresh);
      expect(result(reused)).toEqual([401, 'SESSION_EXPIRED']);
      expect(cleared(reused)).toBe(true);
      expect((await session(first.sessionId)).revokeReason).toBe('REUSE_DETECTED');
      expect(result(await post('refresh', next.refresh))).toEqual([401, 'SESSION_EXPIRED']);
      expect(result(await me(next.access))).toEqual([401, 'SESSION_EXPIRED']);
      expect(await events(first.sessionId)).toEqual([
        ['LOGIN_SUCCEEDED', null],
        ['SESSION_REVOKED', 'REUSE_DETECTED'],
      ]);
    }),
  );

  it(
    '만료·다른 환경·비활성 계정의 세션은 갱신과 조회를 모두 거부한다',
    safe(async () => {
      const { id } = await user('states', [ids.a]);
      const past = new Date(Date.now() - 60_000);
      for (const data of [
        { idleExpiresAt: past },
        { absoluteExpiresAt: past },
        { environment: 'test-elsewhere' },
        { revokedAt: past },
      ]) {
        const current = await login('states');
        await db.authSession.update({ where: { id: current.sessionId }, data });
        expect(result(await post('refresh', current.refresh))).toEqual([401, 'SESSION_EXPIRED']);
        expect(result(await me(current.access))).toEqual([401, 'SESSION_EXPIRED']);
        const rows = await tokens(current.sessionId);
        expect(rows.map((t) => t.rotatedAt)).toEqual([null]);
      }
      const disabled = await login('states');
      await db.appUser.update({ where: { id }, data: { status: 'DISABLED' } });
      expect(result(await post('refresh', disabled.refresh))).toEqual([401, 'SESSION_EXPIRED']);
      expect(result(await me(disabled.access))).toEqual([401, 'SESSION_EXPIRED']);
    }),
  );

  it(
    '비활성 멤버십과 정지된 테넌트는 바로 막고 회전하지 않는다',
    safe(async () => {
      const { memberships } = await user('member', [ids.c]);
      const current = await login('member');
      const key = { tenantId_id: { tenantId: ids.c, id: memberships[0]! } };
      for (const [block, restore] of [
        [
          () => db.membership.update({ where: key, data: { status: 'DISABLED' } }),
          () => db.membership.update({ where: key, data: { status: 'ACTIVE' } }),
        ],
        [
          () => db.tenant.update({ where: { id: ids.c }, data: { status: 'SUSPENDED' } }),
          () => db.tenant.update({ where: { id: ids.c }, data: { status: 'ACTIVE' } }),
        ],
      ] as const) {
        await block();
        expect(result(await me(current.access))).toEqual([403, 'NO_ACTIVE_MEMBERSHIP']);
        expect(result(await post('refresh', current.refresh))).toEqual([
          403,
          'NO_ACTIVE_MEMBERSHIP',
        ]);
        expect(result(await post('refresh', current.refresh, { tenantId: ids.c }))).toEqual([
          404,
          'NOT_FOUND',
        ]);
        await restore();
      }
      expect((await tokens(current.sessionId)).map((t) => t.rotatedAt)).toEqual([null]);
      expect((await post('refresh', current.refresh)).statusCode).toBe(200);
    }),
  );
});

describe('권한과 테넌트 범위', () => {
  it(
    'me와 권한 검사는 매 요청의 배정을 쓰고 다른 테넌트의 범위를 넘지 못한다',
    safe(async () => {
      const multi = await user('scope', [ids.a, ids.b]);
      const [inA, inB] = multi.memberships as [string, string];
      const roleId = await assign(ids.a, inA, `${CODE}-one`, [READ, MANAGE], ids.companyA1);
      await assign(ids.b, inB, `${CODE}-all`, [READ]);

      const first = await login('scope');
      expect(first.tenantId).toBeNull();
      expect((await me(first.access)).json()).toMatchObject({
        tenant: null,
        companies: [],
        permissions: { tenant: [], companies: [] },
      });

      // 속하지 않은 테넌트로는 바꿀 수 없고 회전도 하지 않는다.
      expect(result(await post('refresh', first.refresh, { tenantId: ids.c }))).toEqual([
        404,
        'NOT_FOUND',
      ]);
      const a = signedIn(await post('refresh', first.refresh, { tenantId: ids.a }));
      expect(a.tenantId).toBe(ids.a);
      expect((await me(a.access)).json()).toMatchObject({
        tenant: { id: ids.a },
        companies: [{ id: ids.companyA1 }],
        permissions: {
          tenant: [],
          companies: [{ companyId: ids.companyA1, permissions: [MANAGE, READ] }],
        },
      });
      const b = signedIn(await post('refresh', a.refresh, { tenantId: ids.b }));
      expect((await me(b.access)).json()).toMatchObject({
        companies: [{ id: ids.companyB }],
        permissions: { tenant: [READ], companies: [] },
      });
      expect((await session(b.sessionId)).lastTenantId).toBe(ids.b);
      // tenantId 없이 갱신하면 마지막 테넌트다.
      const last = signedIn(await post('refresh', b.refresh));
      expect(last.tenantId).toBe(ids.b);

      class Probe {
        @RequirePermission(MANAGE) manage() {}
      }
      // APP_GUARD는 꺼낼 수 없어 앱의 서비스로 같은 가드를 만든다.
      const database = app.get(Database);
      const auth = new AuthGuard(
        new Reflector(),
        config,
        database,
        app.get(IdentityRepository),
        app.get(TenancyService),
      );
      const permission = new PermissionGuard(
        new Reflector(),
        database,
        app.get(TenancyService),
        app.get(AccessService),
      );
      const check = async (accessToken: string, companyId: string) => {
        const request: AuthenticatedRequest = {
          headers: { authorization: `Bearer ${accessToken}` },
          params: { companyId },
        };
        const context = {
          getHandler: () => Probe.prototype.manage,
          getClass: () => Probe,
          switchToHttp: () => ({ getRequest: () => request }),
        } as unknown as ExecutionContext;
        try {
          await auth.canActivate(context);
          await permission.canActivate(context);
          return 200;
        } catch (error) {
          return (error as { getStatus(): number }).getStatus();
        }
      };
      expect(await check(a.access, ids.companyA1)).toBe(200);
      expect(await check(a.access, ids.companyA2)).toBe(404);
      expect(await check(a.access, ids.companyB)).toBe(404);
      // 테넌트 b 전체 범위에서도 a의 기업은 없는 것이다.
      expect(await check(b.access, ids.companyA1)).toBe(404);
      expect(await check(b.access, ids.companyB)).toBe(403);

      // 같은 access token으로도 권한 회수가 다음 요청에 반영된다.
      await db.rolePermission.delete({
        where: {
          tenantId_roleId_permissionCode: { tenantId: ids.a, roleId, permissionCode: MANAGE },
        },
      });
      expect(await check(a.access, ids.companyA1)).toBe(403);
      expect((await me(a.access)).json().permissions.companies).toEqual([
        { companyId: ids.companyA1, permissions: [READ] },
      ]);
    }),
  );
});

describe('로그아웃', () => {
  it(
    '세션을 폐기하고 쿠키를 지우며 이후 접근과 갱신을 거부한다',
    safe(async () => {
      await user('out', [ids.a]);
      const current = await login('out');
      const other = await login('out');
      const response = await post('logout', current.refresh);
      expect(response.statusCode).toBe(204);
      expect(cleared(response)).toBe(true);
      expect((await post('logout', current.refresh)).statusCode).toBe(204);
      expect((await session(current.sessionId)).revokeReason).toBe('LOGOUT');
      expect(result(await me(current.access))).toEqual([401, 'SESSION_EXPIRED']);
      expect(result(await post('refresh', current.refresh))).toEqual([401, 'SESSION_EXPIRED']);
      expect(await events(current.sessionId)).toEqual([
        ['LOGIN_SUCCEEDED', null],
        ['LOGGED_OUT', null],
      ]);
      // 다른 세션은 남는다.
      expect((await me(other.access)).statusCode).toBe(200);
    }),
  );

  it(
    '갱신과 동시에 로그아웃해도 세션은 폐기된다',
    safe(async () => {
      await user('race', [ids.a]);
      const current = await login('race');
      const [refreshed, out] = await Promise.all([
        post('refresh', current.refresh),
        post('logout', current.refresh),
      ]);
      expect(out.statusCode).toBe(204);
      expect([200, 401]).toContain(refreshed.statusCode);
      expect((await session(current.sessionId)).revokedAt).not.toBeNull();
      const latest = cookieToken(refreshed);
      if (latest) expect((await post('refresh', latest)).statusCode).toBe(401);
    }),
  );
});

describe('트랜잭션 실패', () => {
  const failing = Object.assign(new Error('x'), { code: 'TEST_FAILURE' });

  it(
    '회전·재사용 폐기·로그아웃이 중간에 실패하면 아무것도 남지 않는다',
    safe(async () => {
      await user('atomic', [ids.a]);
      const current = await login('atomic');
      const repository = app.get(IdentityRepository);
      const audit = app.get(AuditService);

      const touch = jest.spyOn(repository, 'touchSession').mockRejectedValueOnce(failing);
      const response = await post('refresh', current.refresh);
      touch.mockRestore();
      expect(response.statusCode).toBe(500);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect((await tokens(current.sessionId)).map((t) => t.rotatedAt)).toEqual([null]);

      const logout = jest.spyOn(audit, 'recordAuthEvents').mockRejectedValueOnce(failing);
      expect((await post('logout', current.refresh)).statusCode).toBe(500);
      logout.mockRestore();
      expect((await session(current.sessionId)).revokedAt).toBeNull();

      const next = signedIn(await post('refresh', current.refresh));
      await db.authRefreshToken.updateMany({
        where: { sessionId: current.sessionId, tokenHash: hashToken(current.refresh) },
        data: { rotatedAt: new Date(Date.now() - 11_000) },
      });
      const reuse = jest.spyOn(audit, 'recordAuthEvents').mockRejectedValueOnce(failing);
      expect((await post('refresh', current.refresh)).statusCode).toBe(500);
      reuse.mockRestore();
      expect((await session(current.sessionId)).revokedAt).toBeNull();
      expect((await post('refresh', next.refresh)).statusCode).toBe(200);
    }),
  );
});

describe('질의 수와 실행 계획', () => {
  it(
    '갱신·me·로그아웃의 질의가 적고 조회와 변경은 인덱스를 쓴다',
    safe(async () => {
      const planned = await user('plan', [ids.a]);
      await assign(ids.a, planned.memberships[0]!, `${CODE}-plan`, [READ]);
      const current = await login('plan');
      const logged = new PrismaClient({
        adapter: new PrismaMariaDb(poolOptions(config.database!)),
        log: [{ emit: 'event', level: 'query' }],
      });
      const queries: { query: string; params: string }[] = [];
      logged.$on('query', (event) => queries.push(event));
      const wrapper = { prisma: logged } as unknown as Database;
      const repository = new IdentityRepository(wrapper);
      const tenancy = new TenancyService(wrapper);
      const service = new SessionService(
        config,
        wrapper,
        repository,
        tenancy,
        new AccessService(),
        new AuditService(),
      );
      const guard = new AuthGuard(new Reflector(), config, wrapper, repository, tenancy);
      class Probe {
        @RequirePermission(READ) read() {}
      }
      const request: AuthenticatedRequest = {
        headers: { authorization: `Bearer ${current.access}` },
      };
      const context = {
        getHandler: () => Probe.prototype.read,
        getClass: () => Probe,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;

      const plans = new Map<string, string>();
      const short = (query: string) => query.replace(/`\w+`\./g, '').replace(/\s+/g, ' ');
      const measure = async (label: string, work: () => Promise<unknown>, limit: number) => {
        queries.length = 0;
        const started = Date.now();
        await work();
        const elapsed = Date.now() - started;
        const statements = [...queries];
        console.log(
          `${label}: 질의 ${statements.length}개 ${elapsed}ms\n` +
            statements.map((s) => short(s.query).trim().slice(0, 80)).join('\n'),
        );
        expect(statements.length).toBeLessThanOrEqual(limit);
        for (const { query, params } of statements) {
          if (!/^\s*(SELECT|UPDATE)/i.test(query)) continue;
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
            `${label}: ${short(query).trim().slice(0, 60)}`,
            rows.map((r) => `${r.id} ${r['access object'] ?? ''}`.trim()).join(' | '),
          );
        }
      };
      try {
        await measure('인증 검사', () => guard.canActivate(context), 2);
        await measure('me', () => service.me(request.principal!), 3);
        let refreshed = '';
        await measure(
          '갱신',
          async () => {
            refreshed = (await service.refresh(current.refresh, undefined)).refreshToken;
          },
          13,
        );
        await measure('로그아웃', () => service.logout(refreshed), 6);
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
          where: { userId: { in: userIds } },
          select: { id: true },
        })
      ).map((s) => s.id);

      const scoped = { tenantId: { in: tenantIds } };
      const targets = [
        ['role_assignment', db.roleAssignment, scoped],
        ['role_permission', db.rolePermission, scoped],
        ['role', db.role, scoped],
        ['company', db.company, scoped],
        ['auth_refresh_token', db.authRefreshToken, { sessionId: { in: sessionIds } }],
        ['auth_session', db.authSession, { id: { in: sessionIds } }],
        ['auth_event', db.authEvent, { OR: [{ userId: { in: userIds } }, { environment: ENV }] }],
        ['membership', db.membership, scoped],
        ['tenant', db.tenant, { id: { in: tenantIds } }],
        ['app_user', db.appUser, { id: { in: userIds } }],
      ] as const;
      type Table = {
        count(args: { where: object }): Promise<number>;
        deleteMany(args: { where: object }): Promise<{ count: number }>;
      };
      const report: string[] = [];
      for (const [name, model, where] of targets) {
        const table = model as unknown as Table;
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
