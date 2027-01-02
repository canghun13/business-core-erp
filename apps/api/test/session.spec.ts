// 갱신·로그아웃·me·인증 가드·권한 가드의 규칙(DB 없음). 잠금과 동시성은 identity-session.db-test.ts가 확인한다.
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  RequestMethod,
  UnauthorizedException,
  type ExecutionContext,
  type Type,
} from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { AccessService, type Grants } from '../src/access/access.service.js';
import { PermissionGuard } from '../src/access/permission.guard.js';
import { createApp } from '../src/app.js';
import { AppModule } from '../src/app.module.js';
import type { AuditService, AuthEventInput } from '../src/audit/audit.service.js';
import {
  ACCESS_DECLARATION,
  Authenticated,
  Public,
  RequirePermission,
  type AuthenticatedRequest,
  type Principal,
} from '../src/common/auth/access.js';
import { generateRefreshToken, hashToken } from '../src/common/auth/cookie.js';
import { issueAccessToken, verifyAccessToken } from '../src/common/auth/jwt.js';
import { loadConfig } from '../src/common/config.js';
import type { Database } from '../src/common/database.js';
import { AuthGuard } from '../src/identity/auth.guard.js';
import type { IdentityRepository } from '../src/identity/identity.repository.js';
import { SessionExpiredException, SessionService } from '../src/identity/session.service.js';
import type { TenancyService } from '../src/tenancy/tenancy.service.js';
import { authEnv, ORIGIN } from './auth-env.js';

const config = loadConfig(authEnv());
const auth = config.auth!;
const id = (n: string) => `01890000-0000-7000-8000-0000000000${n}`;
const USER = id('01');
const SESSION = id('02');
const T1 = id('a1');
const T2 = id('a2');
const C1 = id('c1');
const C2 = id('c2');
const HOUR = 60 * 60_000;
const database = { prisma: {} } as unknown as Database;

const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: { getStatus(): number; getResponse(): { code?: string } }) => [
      error.getStatus(),
      error.getResponse().code,
    ],
  );

class Handlers {
  undeclared() {}
  @Public() open() {}
  @Authenticated() signedIn() {}
  @RequirePermission('tenancy.company:read') read() {}
}

const context = (handler: keyof Handlers, request: Partial<AuthenticatedRequest>) =>
  ({
    getHandler: () => Handlers.prototype[handler],
    getClass: () => Handlers,
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

describe('핸들러 선언', () => {
  it('모든 핸들러가 접근을 선언한다', () => {
    const missing: string[] = [];
    let handlers = 0;
    for (const controller of AppModule.register(config).controllers as Type[]) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as unknown as Record<string, object>)[name]!;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (name === 'constructor' || method === undefined) continue;
        handlers += 1;
        if (!Reflect.getMetadata(ACCESS_DECLARATION, handler)) {
          missing.push(`${controller.name}.${name}`);
        }
      }
    }
    expect(handlers).toBeGreaterThanOrEqual(6);
    expect(missing).toEqual([]);
  });
});

describe('인증 가드', () => {
  const live = () => ({
    environment: 'test-unit',
    revokedAt: null as Date | null,
    idleExpiresAt: new Date(Date.now() + HOUR),
    absoluteExpiresAt: new Date(Date.now() + HOUR),
    status: 'ACTIVE',
    kind: 'NORMAL',
    displayName: '사용자',
  });
  function setup(
    session: Partial<Record<keyof ReturnType<typeof live>, unknown>> | null = {},
    membership: object | null = { membershipId: id('b1'), name: '테넌트' },
  ) {
    const repository = {
      findSession: jest.fn(async () => (session ? { ...live(), ...session } : undefined)),
    };
    const tenancy = { activeMembership: jest.fn(async () => membership ?? undefined) };
    const guard = new AuthGuard(
      new Reflector(),
      config,
      database,
      repository as unknown as IdentityRepository,
      tenancy as unknown as TenancyService,
    );
    return { guard, repository, tenancy };
  }
  const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });
  const token = (tid: string | undefined = T1, now?: number) =>
    issueAccessToken(auth, 'erp-api', { sub: USER, sid: SESSION, tid }, now);

  it('선언이 없으면 거부하고 Public은 DB 없이 통과한다', async () => {
    const { guard, repository } = setup();
    await expect(failure(guard.canActivate(context('undeclared', {})))).resolves.toEqual([
      403,
      'FORBIDDEN',
    ]);
    await expect(guard.canActivate(context('open', { headers: {} }))).resolves.toBe(true);
    expect(repository.findSession).not.toHaveBeenCalled();
  });

  it.each([
    ['토큰 없음', undefined, 'UNAUTHENTICATED'],
    ['변조', `${token()}x`, 'UNAUTHENTICATED'],
    ['만료', token(T1, Date.now() - HOUR), 'TOKEN_EXPIRED'],
    [
      '플랫폼 토큰',
      issueAccessToken(auth, 'erp-platform', { sub: USER, sid: SESSION }),
      'UNAUTHENTICATED',
    ],
    [
      '다른 환경의 토큰',
      issueAccessToken(loadConfig(authEnv()).auth!, 'erp-api', { sub: USER, sid: SESSION }),
      'UNAUTHENTICATED',
    ],
  ])('%s은 DB를 보지 않고 401이다', async (_, value, code) => {
    const { guard, repository } = setup();
    const request = value ? bearer(value) : { headers: {} };
    await expect(failure(guard.canActivate(context('signedIn', request)))).resolves.toEqual([
      401,
      code,
    ]);
    expect(repository.findSession).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0]]>([
    ['없는 세션', null],
    ['다른 환경의 세션', { environment: 'test-other' }],
    ['폐기', { revokedAt: new Date() }],
    ['유휴 만료', { idleExpiresAt: new Date(Date.now() - 1000) }],
    ['절대 만료', { absoluteExpiresAt: new Date(Date.now() - 1000) }],
    ['비활성 계정', { status: 'DISABLED' }],
    ['DEMO 계정', { kind: 'DEMO' }],
  ])('%s은 401 SESSION_EXPIRED다', async (_, session) => {
    const { guard } = setup(session);
    await expect(failure(guard.canActivate(context('signedIn', bearer(token()))))).resolves.toEqual(
      [401, 'SESSION_EXPIRED'],
    );
  });

  it('토큰의 테넌트에 활성 멤버십이 없으면 403이다', async () => {
    const { guard } = setup({}, null);
    await expect(failure(guard.canActivate(context('signedIn', bearer(token()))))).resolves.toEqual(
      [403, 'NO_ACTIVE_MEMBERSHIP'],
    );
  });

  it('DB에서 확인한 값으로 요청 주체를 만든다. tid가 없으면 테넌트를 보지 않는다', async () => {
    const { guard, tenancy } = setup();
    const request: Partial<AuthenticatedRequest> = bearer(token());
    await expect(guard.canActivate(context('signedIn', request))).resolves.toBe(true);
    expect(request.principal).toEqual({
      userId: USER,
      sessionId: SESSION,
      displayName: '사용자',
      kind: 'NORMAL',
      tenant: { id: T1, name: '테넌트', membershipId: id('b1') },
    });
    const none: Partial<AuthenticatedRequest> = bearer(
      issueAccessToken(auth, 'erp-api', { sub: USER, sid: SESSION }),
    );
    await guard.canActivate(context('signedIn', none));
    expect(none.principal!.tenant).toBeNull();
    expect(tenancy.activeMembership).toHaveBeenCalledTimes(1);
  });
});

const grants = (tenant: string[] | null, companies: Record<string, string[]> = {}): Grants => ({
  tenantWide: tenant !== null,
  tenant: new Set(tenant),
  companies: new Map(Object.entries(companies).map(([key, value]) => [key, new Set(value)])),
});

describe('유효 권한 계산', () => {
  it('배정 범위별로 권한을 합치고 범위가 맞지 않는 행은 버린다', async () => {
    const rows = [
      { scopeType: 'TENANT', companyId: null, permissionCode: 'a' },
      { scopeType: 'COMPANY', companyId: C1, permissionCode: 'b' },
      { scopeType: 'COMPANY', companyId: C1, permissionCode: 'c' },
      { scopeType: 'COMPANY', companyId: C2, permissionCode: null },
      { scopeType: 'COMPANY', companyId: null, permissionCode: 'x' },
    ];
    const db = { $queryRaw: async () => rows } as never;
    await expect(new AccessService().grants(db, { tenantId: T1 }, id('b1'))).resolves.toEqual(
      grants(['a'], { [C1]: ['b', 'c'], [C2]: [] }),
    );
  });
});

describe('권한 가드', () => {
  const READ = 'tenancy.company:read';
  const principal: Principal = {
    userId: USER,
    sessionId: SESSION,
    displayName: '사용자',
    kind: 'NORMAL',
    tenant: { id: T1, name: '테넌트', membershipId: id('b1') },
  };
  const check = (given: Grants, companyId?: string, subject: Principal = principal) =>
    new PermissionGuard(
      new Reflector(),
      database,
      {
        companyExists: async (_: unknown, __: unknown, c: string) => c === C1 || c === C2,
      } as never,
      { grants: async () => given } as unknown as AccessService,
    ).canActivate(context('read', { principal: subject, params: { companyId } }));

  it('권한 선언이 없는 핸들러는 조회하지 않는다', async () => {
    const guard = new PermissionGuard(new Reflector(), database, null!, null!);
    await expect(guard.canActivate(context('signedIn', {}))).resolves.toBe(true);
  });

  it('테넌트가 없거나 테넌트 범위 권한이 없으면 403이다', async () => {
    const none = { ...principal, tenant: null };
    await expect(failure(check(grants([READ]), undefined, none))).resolves.toEqual([
      403,
      'FORBIDDEN',
    ]);
    await expect(failure(check(grants([])))).resolves.toEqual([403, 'FORBIDDEN']);
    await expect(failure(check(grants(null, { [C1]: [READ] })))).resolves.toEqual([
      403,
      'FORBIDDEN',
    ]);
    await expect(check(grants([READ]))).resolves.toBe(true);
  });

  it('범위 밖 기업은 404, 범위 안에서 권한이 없으면 403이다', async () => {
    const company = grants(null, { [C1]: [READ] });
    await expect(check(company, C1)).resolves.toBe(true);
    await expect(failure(check(company, C2))).resolves.toEqual([404, undefined]);
    await expect(failure(check(grants(null, { [C1]: [] }), C1))).resolves.toEqual([
      403,
      'FORBIDDEN',
    ]);
    await expect(check(grants([READ]), C2)).resolves.toBe(true);
    await expect(failure(check(grants([READ]), id('ff')))).resolves.toEqual([404, undefined]);
    await expect(failure(check(grants([READ]), 'x'))).resolves.toEqual([404, undefined]);
  });
});

interface State {
  session: {
    userId: string;
    environment: string;
    lastTenantId: string | null;
    revokedAt: Date | null;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
  };
  tokens: { id: string; tokenHash: string; rotatedAt: Date | null }[];
  user: { displayName: string; kind: string; status: string };
}

function service(overrides: Partial<State['session']> = {}, tenants = [T1]) {
  const token = generateRefreshToken();
  const state: State = {
    session: {
      userId: USER,
      environment: 'test-unit',
      lastTenantId: T1,
      revokedAt: null,
      idleExpiresAt: new Date(Date.now() + HOUR),
      absoluteExpiresAt: new Date(Date.now() + 48 * HOUR),
      ...overrides,
    },
    tokens: [{ id: id('d1'), tokenHash: hashToken(token), rotatedAt: null }],
    user: { displayName: '사용자', kind: 'NORMAL', status: 'ACTIVE' },
  };
  const events: AuthEventInput[] = [];
  const memberships = tenants.map((tenantId) => ({
    tenantId,
    tenantName: tenantId.slice(-2),
    sessionIdleMinutes: null,
  }));
  const repository = {
    transaction: <T>(work: (tx: never) => Promise<T>) => work(null as never),
    findSessionByToken: async (hash: string) =>
      state.tokens.some((t) => t.tokenHash === hash)
        ? { sessionId: SESSION, ...state.session }
        : undefined,
    lockSession: async () => ({ ...state.session }),
    lockToken: async (_: unknown, __: string, hash: string) =>
      state.tokens.find((t) => t.tokenHash === hash),
    findUser: async () => state.user,
    rotateToken: async (
      _: unknown,
      r: { tokenId: string; newTokenId: string; newTokenHash: string; now: Date },
    ) => {
      state.tokens.find((t) => t.id === r.tokenId)!.rotatedAt = r.now;
      state.tokens.push({ id: r.newTokenId, tokenHash: r.newTokenHash, rotatedAt: null });
      return true;
    },
    touchSession: async (_: unknown, __: string, ___: string, data: object) =>
      void Object.assign(state.session, data),
    revokeSession: async (_: unknown, __: string, ___: string, now: Date) => {
      if (state.session.revokedAt) return false;
      state.session.revokedAt = now;
      return true;
    },
  };
  const sessions = new SessionService(
    config,
    database,
    repository as unknown as IdentityRepository,
    { activeMemberships: async () => memberships } as unknown as TenancyService,
    null!,
    {
      recordAuthEvents: async (_: unknown, list: AuthEventInput[]) => void events.push(...list),
    } as unknown as AuditService,
  );
  return { sessions, state, token, events };
}

const EXPIRED = [401, 'SESSION_EXPIRED'];

describe('갱신', () => {
  it('토큰을 회전하고 해시만 저장한다. 유휴 만료는 늘고 절대 만료는 그대로다', async () => {
    const { sessions, state, token, events } = service();
    const absolute = state.session.absoluteExpiresAt;
    const result = await sessions.refresh(token, undefined);
    expect(result.refreshToken).not.toBe(token);
    expect(state.tokens.map((t) => [t.tokenHash, t.rotatedAt !== null])).toEqual([
      [hashToken(token), true],
      [hashToken(result.refreshToken), false],
    ]);
    expect(state.session.idleExpiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * HOUR);
    expect(state.session.absoluteExpiresAt).toBe(absolute);
    expect(result.maxAge).toBeLessThanOrEqual(48 * 60 * 60);
    expect(result.session).toMatchObject({ tenantId: T1, user: { id: USER } });
    const verified = verifyAccessToken(auth, 'erp-api', result.session.accessToken);
    expect(verified).toMatchObject({ ok: true, claims: { sub: USER, sid: SESSION, tid: T1 } });
    expect(events).toEqual([]);
  });

  it('유휴 만료는 절대 만료를 넘지 않는다', async () => {
    const absoluteExpiresAt = new Date(Date.now() + HOUR);
    const { sessions, state, token } = service({ absoluteExpiresAt });
    await sessions.refresh(token, undefined);
    expect(state.session.idleExpiresAt).toEqual(absoluteExpiresAt);
  });

  it('10초 안의 재사용은 충돌이고 세션을 남긴다', async () => {
    const { sessions, state, token, events } = service();
    await sessions.refresh(token, undefined);
    state.tokens[0]!.rotatedAt = new Date(Date.now() - 9_000);
    await expect(failure(sessions.refresh(token, undefined))).resolves.toEqual([
      401,
      'REFRESH_CONFLICT',
    ]);
    expect(state.session.revokedAt).toBeNull();
    expect(state.tokens).toHaveLength(2);
    expect(events).toEqual([]);
  });

  it('10초를 넘긴 재사용은 세션을 폐기하고 이벤트를 한 번 남긴다', async () => {
    const { sessions, state, token, events } = service();
    const { refreshToken } = await sessions.refresh(token, undefined);
    state.tokens[0]!.rotatedAt = new Date(Date.now() - 11_000);
    await expect(failure(sessions.refresh(token, undefined))).resolves.toEqual(EXPIRED);
    expect(state.session.revokedAt).not.toBeNull();
    await expect(failure(sessions.refresh(refreshToken, undefined))).resolves.toEqual(EXPIRED);
    await expect(failure(sessions.refresh(token, undefined))).resolves.toEqual(EXPIRED);
    expect(events).toEqual([
      {
        type: 'SESSION_REVOKED',
        detail: { reason: 'REUSE_DETECTED' },
        environment: 'test-unit',
        userId: USER,
        tenantId: T1,
        sessionId: SESSION,
      },
    ]);
  });

  it.each<[string, (state: State) => void]>([
    ['다른 환경', (s) => (s.session.environment = 'test-other')],
    ['폐기', (s) => (s.session.revokedAt = new Date())],
    ['유휴 만료', (s) => (s.session.idleExpiresAt = new Date(Date.now() - 1))],
    ['절대 만료', (s) => (s.session.absoluteExpiresAt = new Date(Date.now() - 1))],
    ['비활성 계정', (s) => (s.user.status = 'DISABLED')],
    ['DEMO 계정', (s) => (s.user.kind = 'DEMO')],
  ])('%s: 회전하지 않고 401이다', async (_, change) => {
    const { sessions, state, token, events } = service();
    change(state);
    await expect(failure(sessions.refresh(token, undefined))).resolves.toEqual(EXPIRED);
    expect(state.tokens).toEqual([expect.objectContaining({ rotatedAt: null })]);
    expect(events).toEqual([]);
  });

  it('쿠키가 없거나 모르는 토큰은 401이다', async () => {
    const { sessions } = service();
    await expect(sessions.refresh(undefined, undefined)).rejects.toThrow(SessionExpiredException);
    await expect(sessions.refresh(generateRefreshToken(), undefined)).rejects.toThrow(
      SessionExpiredException,
    );
  });

  it('범위 밖 테넌트는 404, 멤버십이 없으면 403이며 회전하지 않는다', async () => {
    const outside = service();
    await expect(failure(outside.sessions.refresh(outside.token, T2))).resolves.toEqual([
      404,
      undefined,
    ]);
    const none = service({}, []);
    await expect(failure(none.sessions.refresh(none.token, undefined))).resolves.toEqual([
      403,
      'NO_ACTIVE_MEMBERSHIP',
    ]);
    for (const { state } of [outside, none]) {
      expect(state.tokens).toHaveLength(1);
      expect(state.tokens[0]!.rotatedAt).toBeNull();
    }
  });

  it.each([
    ['요청한 테넌트', [T1, T2], T1, T2, T2],
    ['마지막 테넌트', [T1, T2], T2, undefined, T2],
    ['마지막이 없으면 고르지 않음', [T1, T2], null, undefined, null],
    ['하나뿐인 테넌트', [T2], T1, undefined, T2],
  ])('%s', async (_, tenants, last, requested, expected) => {
    const { sessions, token, state } = service({ lastTenantId: last }, tenants);
    const { session } = await sessions.refresh(token, requested);
    expect(session.tenantId).toBe(expected);
    expect(state.session.lastTenantId).toBe(expected ?? last);
  });
});

describe('로그아웃', () => {
  it('세션을 한 번만 폐기하고, 같은 토큰으로 갱신할 수 없다', async () => {
    const { sessions, state, token, events } = service();
    await sessions.logout(token);
    await sessions.logout(token);
    expect(state.session.revokedAt).not.toBeNull();
    expect(events).toMatchObject([{ type: 'LOGGED_OUT', sessionId: SESSION }]);
    await expect(failure(sessions.refresh(token, undefined))).resolves.toEqual(EXPIRED);
  });

  it('쿠키가 없거나 모르는 토큰, 다른 환경의 세션은 바꾸지 않는다', async () => {
    const { sessions, state, token, events } = service({ environment: 'test-other' });
    await sessions.logout(undefined);
    await sessions.logout(generateRefreshToken());
    await sessions.logout(token);
    expect(state.session.revokedAt).toBeNull();
    expect(events).toEqual([]);
  });
});

describe('HTTP', () => {
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });
  async function start() {
    app = await createApp(config);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }
  const csrf = { origin: ORIGIN, 'x-requested-with': 'erp-web' };
  const post = (url: string, headers: Record<string, string> = csrf, payload?: string) =>
    app!.inject({
      method: 'POST',
      url: `/api/v1/auth/${url}`,
      headers: { ...(payload && { 'content-type': 'application/json' }), ...headers },
      payload,
    });
  const cookieOf = (token: string) => ({ ...csrf, cookie: `__Secure-erp_rt=${token}` });
  const CLEARED = /^__Secure-erp_rt=; Max-Age=0; Path=\/api\/v1\/auth; Secure; HttpOnly/;

  it('갱신은 새 쿠키를 보내고, 끝난 세션이면 지우고, 충돌이면 그대로 둔다', async () => {
    await start();
    const next = generateRefreshToken();
    const session = { accessToken: 'a.b.c' } as never;
    const refresh = jest
      .spyOn(SessionService.prototype, 'refresh')
      .mockResolvedValueOnce({ session, refreshToken: next, maxAge: 100 })
      .mockRejectedValueOnce(new SessionExpiredException());
    const ok = await post('refresh', cookieOf(next), '{}');
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['set-cookie']).toContain(`__Secure-erp_rt=${next}; Max-Age=100;`);
    expect(ok.body).not.toContain(next);
    expect(refresh).toHaveBeenLastCalledWith(next, undefined);
    const expired = await post('refresh', cookieOf(next));
    expect(expired.statusCode).toBe(401);
    expect(expired.json().code).toBe('SESSION_EXPIRED');
    expect(expired.headers['set-cookie']).toMatch(CLEARED);
    refresh.mockRejectedValueOnce(new UnauthorizedException({ code: 'REFRESH_CONFLICT' }));
    const conflict = await post('refresh', cookieOf(next));
    expect(conflict.json().code).toBe('REFRESH_CONFLICT');
    expect(conflict.headers['set-cookie']).toBeUndefined();
  });

  it('DB 없이: 쿠키 없는 갱신은 401, 로그아웃은 204이며 둘 다 쿠키를 지운다', async () => {
    await start();
    const refresh = await post('refresh');
    expect(refresh.statusCode).toBe(401);
    expect(refresh.headers['set-cookie']).toMatch(CLEARED);
    const logout = await post('logout');
    expect(logout.statusCode).toBe(204);
    expect(logout.headers['set-cookie']).toMatch(CLEARED);
    // 쿠키가 있으면 폐기해야 하므로 DB가 없을 때 성공으로 답하지 않고 쿠키도 남긴다.
    const failed = await post('logout', cookieOf(generateRefreshToken()));
    expect(failed.statusCode).toBe(503);
    expect(failed.headers['set-cookie']).toBeUndefined();
  });

  it('CSRF와 본문 검증', async () => {
    await start();
    for (const url of ['refresh', 'logout']) {
      const rejected = await post(url, {});
      expect(rejected.json().code).toBe('CSRF_REJECTED');
      expect(rejected.headers['set-cookie']).toBeUndefined();
      const unknown = await post(url, csrf, '{"secret-value":1}');
      expect(unknown.statusCode).toBe(400);
      expect(unknown.body).not.toContain('secret-value');
    }
    expect((await post('refresh', csrf, '{"tenantId":"x"}')).statusCode).toBe(400);
  });

  it('me는 Bearer가 필요하고 DB가 없으면 503이다. health는 그대로 열려 있다', async () => {
    await start();
    const me = (headers: Record<string, string> = {}) =>
      app!.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
    expect((await me()).json()).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    const token = issueAccessToken(auth, 'erp-api', { sub: USER, sid: SESSION });
    expect((await me({ authorization: `Bearer ${token}` })).statusCode).toBe(503);
    expect((await app!.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
  });
});
