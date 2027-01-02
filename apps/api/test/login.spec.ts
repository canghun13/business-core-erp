// 로그인 규칙(DB 없음). 저장 계층은 대역이며 트랜잭션·잠금은 identity-login.db-test.ts가 확인한다.
import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { AuditService, AuthEventInput } from '../src/audit/audit.service.js';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/common/auth/cookie.js';
import { verifyAccessToken } from '../src/common/auth/jwt.js';
import { createLoginThrottle } from '../src/common/auth/login-throttle.js';
import { createPasswordHasher } from '../src/common/auth/password.js';
import { loadConfig } from '../src/common/config.js';
import type { IdentityRepository, NewSession } from '../src/identity/identity.repository.js';
import { LoginService } from '../src/identity/login.service.js';
import type { ActiveMembership, TenancyService } from '../src/tenancy/tenancy.service.js';
import { authEnv, ORIGIN } from './auth-env.js';

const config = loadConfig(authEnv());
const EMAIL = 'user@example.invalid';
const PASSWORD = '올바른 말 배터리 스테이플';
const USER = '01890000-0000-7000-8000-000000000001';
const T1 = '01890000-0000-7000-8000-0000000000a1';
const T2 = '01890000-0000-7000-8000-0000000000a2';
const membership = (tenantId: string, idle: number | null = null): ActiveMembership => ({
  tenantId,
  tenantName: tenantId.slice(-2),
  sessionIdleMinutes: idle,
});

let stored: string;
beforeAll(async () => {
  stored = await createPasswordHasher().hash(PASSWORD);
});

interface Setup {
  user?: Partial<{ kind: string; status: string; passwordHash: string | null }> | null;
  memberships?: ActiveMembership[];
  lastTenantId?: string | null;
  locked?: { status: string; passwordHash: string | null };
}

function setup({
  user = {},
  memberships = [membership(T1)],
  lastTenantId = null,
  locked,
}: Setup = {}) {
  let time = 0;
  const sessions: NewSession[] = [];
  const events: AuthEventInput[] = [];
  const updated: string[] = [];
  const found =
    user === null
      ? null
      : {
          id: USER,
          displayName: '사용자',
          kind: 'NORMAL',
          status: 'ACTIVE',
          passwordHash: stored,
          ...user,
        };
  const repository = {
    transaction: <T>(work: (tx: never) => Promise<T>) => work(null as never),
    findUserByEmail: jest.fn(async (email: string) => (email === EMAIL ? found : null)),
    lockUser: async () => locked ?? found,
    lastTenantId: async () => lastTenantId,
    revokeOldSessions: async () => [] as string[],
    deleteStaleSessions: async () => {},
    createSession: async (_: unknown, session: NewSession) => void sessions.push(session),
    updatePasswordHash: async (_: unknown, __: string, hash: string) => void updated.push(hash),
  };
  const service = new LoginService(
    config,
    repository as unknown as IdentityRepository,
    { activeMemberships: async () => memberships } as unknown as TenancyService,
    {
      recordAuthEvents: async (_: unknown, list: AuthEventInput[]) => void events.push(...list),
    } as unknown as AuditService,
    createPasswordHasher(),
    createLoginThrottle(() => time),
  );
  const login = (password = PASSWORD, email = EMAIL) => service.login({ email, password }, 'agent');
  const advance = (ms: number) => (time += ms);
  return { service, login, advance, repository, sessions, events, updated };
}

const rejection = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: { getStatus(): number; getResponse(): unknown; retryAfterSeconds?: number }) => ({
      status: error.getStatus(),
      body: error.getResponse(),
      retryAfter: error.retryAfterSeconds,
    }),
  );

describe('로그인', () => {
  it('세션을 만들고 access token을 발급한다. refresh token은 해시만 저장한다', async () => {
    const { login, sessions, events } = setup();
    const { session, refreshToken, maxAge } = await login();

    expect(session).toMatchObject({
      expiresIn: 600,
      user: { id: USER, displayName: '사용자', kind: 'NORMAL' },
      tenantId: T1,
      memberships: [{ tenantId: T1, tenantName: 'a1' }],
    });
    expect(maxAge).toBe(7 * 24 * 60 * 60);
    const [saved] = sessions;
    expect(saved).toMatchObject({
      userId: USER,
      environment: 'test-unit',
      lastTenantId: T1,
      userAgent: 'agent',
      tokenHash: hashToken(refreshToken),
    });
    expect(JSON.stringify(saved)).not.toContain(refreshToken);
    expect(saved!.idleExpiresAt.getTime() - saved!.now.getTime()).toBe(24 * 60 * 60_000);
    expect(saved!.absoluteExpiresAt.getTime() - saved!.now.getTime()).toBe(7 * 86_400_000);
    const verified = verifyAccessToken(config.auth!, 'erp-api', session.accessToken);
    expect(verified).toMatchObject({ ok: true, claims: { sub: USER, sid: saved!.id, tid: T1 } });
    expect(events).toEqual([
      {
        type: 'LOGIN_SUCCEEDED',
        environment: 'test-unit',
        userId: USER,
        tenantId: T1,
        sessionId: saved!.id,
      },
    ]);
  });

  it.each<[string, Setup, string]>([
    ['없는 계정', { user: null }, PASSWORD],
    ['틀린 비밀번호', {}, `${PASSWORD}!`],
    ['비활성 계정', { user: { status: 'DISABLED' } }, PASSWORD],
    ['DEMO 계정', { user: { kind: 'DEMO' } }, PASSWORD],
    ['비밀번호 없는 계정', { user: { passwordHash: null } }, PASSWORD],
    ['확인 뒤 비활성화', { locked: { status: 'DISABLED', passwordHash: null } }, PASSWORD],
    ['확인 뒤 비밀번호 변경', { locked: { status: 'ACTIVE', passwordHash: 'x' } }, PASSWORD],
  ])('%s: 구분 없이 401이고 세션이 없다', async (_, options, password) => {
    const { login, sessions } = setup(options);
    await expect(rejection(login(password))).resolves.toMatchObject({
      status: 401,
      body: { code: 'INVALID_CREDENTIALS' },
    });
    expect(sessions).toHaveLength(0);
  });

  it('활성 멤버십이 없으면 비밀번호 확인 뒤 403이다', async () => {
    const { login, sessions } = setup({ memberships: [] });
    await expect(rejection(login())).resolves.toMatchObject({
      status: 403,
      body: { code: 'NO_ACTIVE_MEMBERSHIP' },
    });
    await expect(rejection(login('wrong'))).resolves.toMatchObject({ status: 401 });
    expect(sessions).toHaveLength(0);
  });

  it.each([
    [T2, T2],
    [null, null],
    ['01890000-0000-7000-8000-0000000000ff', null],
  ])('테넌트가 여럿이면 마지막 테넌트(%s)가 유효할 때만 고른다', async (last, expected) => {
    const { login } = setup({
      memberships: [membership(T1), membership(T2)],
      lastTenantId: last,
    });
    const { session } = await login();
    expect(session.tenantId).toBe(expected);
    const verified = verifyAccessToken(config.auth!, 'erp-api', session.accessToken);
    expect(verified.ok && verified.claims.tid).toBe(expected ?? undefined);
  });

  it.each([
    [[60, null], 60],
    [[120, 45], 45],
    [[5, null], 30],
    [[100_000, 100_000], 1440],
  ])('유휴 만료는 가장 엄격한 설정을 30분~1일로 쓴다 %o', async (idle, minutes) => {
    const { login, sessions } = setup({
      memberships: [membership(T1, idle[0]), membership(T2, idle[1])],
    });
    await login();
    const [saved] = sessions;
    expect(saved!.idleExpiresAt.getTime() - saved!.now.getTime()).toBe(minutes * 60_000);
  });

  it('약한 해시는 성공할 때 다시 해시한다', async () => {
    const { scryptSync } = await import('node:crypto');
    const salt = Buffer.alloc(16, 2);
    const key = scryptSync(PASSWORD, salt, 32, { N: 16_384, r: 8, p: 1 });
    const weak = `scrypt$N=16384,r=8,p=1$${salt.toString('base64')}$${key.toString('base64')}`;
    const { login, updated } = setup({ user: { passwordHash: weak } });
    await login();
    expect(updated).toEqual([expect.stringContaining('N=16384,r=8,p=5$')]);
  });

  it.each([
    ['처음', 0, 5],
    ['실패 4회 뒤', 4, 1],
    ['지연이 끝난 직후', 5, 1],
  ])('%s의 동시 요청은 순차 시도보다 많이 확인하지 않는다', async (_, failures, verified) => {
    const { login, advance, repository, events, sessions } = setup();
    for (let i = 0; i < failures; i += 1) await rejection(login('wrong'));
    advance(60_000);
    repository.findUserByEmail.mockClear();

    const results = await Promise.all(Array.from({ length: 5 }, () => rejection(login('wrong'))));

    expect(repository.findUserByEmail).toHaveBeenCalledTimes(verified);
    expect(results.filter((r) => r?.status === 401)).toHaveLength(verified);
    expect(results.filter((r) => r?.status === 429)).toHaveLength(5 - verified);
    expect(sessions).toHaveLength(0);
    // 지연 시작 이벤트는 처음 지연이 생길 때 한 번이다.
    expect(events.filter((e) => e.type === 'LOGIN_THROTTLED')).toHaveLength(1);
    await expect(rejection(login())).resolves.toMatchObject({ status: 429 });
  });

  it('확인하지 못한 요청은 자리를 돌려주고 실패로 세지 않는다', async () => {
    const { login, advance, repository } = setup();
    for (let i = 0; i < 4; i += 1) await rejection(login('wrong'));
    advance(60_000);
    repository.findUserByEmail.mockRejectedValueOnce(
      Object.assign(new Error('timeout'), { code: 'P2028' }),
    );
    await expect(rejection(login())).resolves.toMatchObject({ status: 503 });
    await expect(login()).resolves.toHaveProperty('refreshToken');
  });

  it('5번째 실패부터 비밀번호를 확인하지 않고 429다. 이벤트는 지연 시작 한 번이다', async () => {
    const { login, advance, repository, events } = setup();
    for (let i = 0; i < 5; i += 1) {
      await expect(rejection(login('wrong'))).resolves.toMatchObject({ status: 401 });
    }
    const lookups = repository.findUserByEmail.mock.calls.length;
    await expect(rejection(login())).resolves.toMatchObject({
      status: 429,
      body: { code: 'LOGIN_THROTTLED' },
      retryAfter: 30,
    });
    expect(repository.findUserByEmail.mock.calls).toHaveLength(lookups);
    expect(events).toEqual([{ type: 'LOGIN_THROTTLED', environment: 'test-unit', userId: USER }]);
    advance(60_000);
    await login();
    // 성공하면 지워진다.
    await expect(rejection(login('wrong'))).resolves.toMatchObject({ status: 401 });
    await login();
  });

  it('없는 계정도 똑같이 지연한다', async () => {
    const { login, events } = setup({ user: null });
    for (let i = 0; i < 5; i += 1) await rejection(login());
    await expect(rejection(login())).resolves.toMatchObject({ status: 429, retryAfter: 30 });
    expect(events).toEqual([
      { type: 'LOGIN_THROTTLED', environment: 'test-unit', userId: undefined },
    ]);
  });

  it.each([
    [{ code: 'P2010', message: 'secret-value' }, null],
    [{ code: 'P2028', message: 'secret-value' }, 503],
  ])('DB 오류 %o는 원문 없이 전달한다', async (failure, status) => {
    const { login, repository } = setup();
    repository.findUserByEmail.mockRejectedValue(Object.assign(new Error(), failure));
    const error = await login().then(
      () => null,
      (reason: Error & { getStatus?(): number }) => reason,
    );
    expect(error!.getStatus?.() ?? null).toBe(status);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('secret-value');
  });
});

describe('POST /api/v1/auth/login', () => {
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  afterEach(() => app?.close());

  const headers = {
    origin: ORIGIN,
    'x-requested-with': 'erp-web',
    'content-type': 'application/json',
  };
  async function start(env: Record<string, string> = {}) {
    app = await createApp(loadConfig(authEnv(env)));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }
  const post = (payload: unknown) =>
    app!.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers,
      payload: JSON.stringify(payload),
    });

  it('선언한 필드만 받고 입력을 되돌려 주지 않는다', async () => {
    await start();
    for (const body of [
      {},
      { email: EMAIL },
      { email: EMAIL, password: 'secret-value', tenantId: T1 },
      { email: 'secret-value', password: 'secret-value' },
    ]) {
      const response = await post(body);
      expect(response.statusCode).toBe(400);
      expect(response.body).not.toContain('secret-value');
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  });

  it('DB가 없으면 503이다', async () => {
    await start();
    const response = await post({ email: EMAIL, password: PASSWORD });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe('DATABASE_UNAVAILABLE');
  });

  it('성공 응답은 refresh token을 쿠키로만 보낸다', async () => {
    const running = await start({ AUTH_COOKIE_MODE: 'cross-site' });
    const refreshToken = 'r'.repeat(43);
    const session = {
      accessToken: 'a.b.c',
      expiresIn: 600,
      user: { id: USER, displayName: '사용자', kind: 'NORMAL' as const },
      tenantId: null,
      memberships: [{ tenantId: T1, tenantName: 'a1' }],
    };
    const login = jest
      .spyOn(running.get(LoginService), 'login')
      .mockResolvedValue({ session, refreshToken, maxAge: 604_800 });

    const response = await post({ email: ' USER@Example.invalid ', password: PASSWORD });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(session);
    expect(response.body).not.toContain(refreshToken);
    expect(response.headers['set-cookie']).toBe(
      `__Secure-erp_rt=${refreshToken}; Max-Age=604800; Path=/api/v1/auth; Secure; HttpOnly; SameSite=None; Partitioned`,
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expect(login.mock.calls[0]![0]).toEqual({ email: EMAIL, password: PASSWORD });
  });
});
