// 임시(V4 검증). 시험이 끝나면 src/v4-probe와 함께 지운다.
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildOpenApi, createApp } from '../src/app.js';
import { loadConfig } from '../src/common/config.js';
import {
  GRACE_MS,
  MAX_ROTATIONS,
  MAX_SESSIONS,
  SESSION_SECONDS,
  V4_PROBE_EXPIRES_AT,
  V4_PROBE_PATH,
  createProbeSessions,
} from '../src/v4-probe/v4-probe.js';

const origin = 'https://web.example.test';

const tokenOf = (result: ReturnType<ReturnType<typeof createProbeSessions>['login']>) => {
  if (!('token' in result)) throw new Error(result.reason);
  return result.token;
};

describe('V4 시험 세션', () => {
  let time = 0;
  const sessions = () => createProbeSessions(() => time);

  it('회전하고, 유예 안 재사용은 거절만, 유예 뒤 재사용은 계열을 폐기한다', () => {
    const store = sessions();
    const first = tokenOf(store.login());
    const second = tokenOf(store.refresh(first));
    expect(second).not.toBe(first);
    time += GRACE_MS;
    expect(store.refresh(first)).toEqual({ reason: 'grace' });
    const third = tokenOf(store.refresh(second));
    time += GRACE_MS + 1;
    expect(store.refresh(second)).toEqual({ reason: 'reuse' });
    expect(store.refresh(third)).toEqual({ reason: 'revoked' });
  });

  it('로그아웃과 만료 뒤에는 토큰을 받지 않는다', () => {
    const store = sessions();
    const loggedOut = tokenOf(store.login());
    store.logout(loggedOut);
    expect(store.refresh(loggedOut)).toEqual({ reason: 'unknown' });
    const expiring = tokenOf(store.login());
    time += SESSION_SECONDS * 1000;
    expect(store.refresh(expiring)).toEqual({ reason: 'expired' });
    expect(store.size).toBe(0);
  });

  it('세션 수와 세션당 회전 수를 제한한다', () => {
    const store = sessions();
    const oldest = tokenOf(store.login());
    for (let i = 0; i < MAX_SESSIONS; i += 1) store.login();
    expect(store.size).toBe(MAX_SESSIONS);
    expect(store.refresh(oldest)).toEqual({ reason: 'unknown' });
    let token = tokenOf(store.login());
    for (let i = 0; i < MAX_ROTATIONS; i += 1) token = tokenOf(store.refresh(token));
    expect(store.refresh(token)).toEqual({ reason: 'limit' });
  });
});

describe('V4 시험 경로', () => {
  let app: NestFastifyApplication | undefined;

  // 만료 시각이 지나도 검사가 깨지지 않게 시계를 고정한다.
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(V4_PROBE_EXPIRES_AT - 1);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
    app = undefined;
  });

  async function start(env: Record<string, string> = {}) {
    app = await createApp(loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: origin, ...env }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }
  const trusted = { origin, 'x-requested-with': 'erp-web' };
  const post = (action: string, headers: Record<string, string> = trusted, body: object = {}) =>
    app!.inject({
      method: 'POST',
      url: `${V4_PROBE_PATH}/${action}`,
      headers: { 'content-type': 'application/json', ...headers },
      payload: JSON.stringify(body),
    });
  const cookieOf = (response: Awaited<ReturnType<typeof post>>) =>
    String(response.headers['set-cookie']);

  it('후보 속성의 쿠키를 발급·회전·삭제하고 CORS·보안 헤더를 유지한다', async () => {
    await start({ HSTS_MAX_AGE: '60' });
    const login = await post('login');
    expect(login.statusCode).toBe(200);
    expect(cookieOf(login)).toMatch(
      /^__Secure-v4probe_p=[\w-]{43}; Max-Age=1800; Path=\/api\/v1\/v4-probe; Secure; HttpOnly; SameSite=None; Partitioned$/,
    );
    expect(login.headers).toMatchObject({
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'cache-control': 'no-store',
      'strict-transport-security': 'max-age=60',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    });
    expect(login.body).not.toContain(cookieOf(login).split(/[=;]/)[1]);

    const cookie = cookieOf(login).split(';')[0]!;
    const refreshed = await post('refresh', { ...trusted, cookie });
    expect(refreshed.json()).toEqual({ status: 'ok', generation: 1 });
    const again = await post('refresh', { ...trusted, cookie });
    expect(again.json()).toMatchObject({ status: 401, reason: 'grace' });
    expect(again.headers['set-cookie']).toBeUndefined();

    const logout = await post('logout', { ...trusted, cookie: cookieOf(refreshed).split(';')[0]! });
    expect(cookieOf(logout)).toContain('Max-Age=0;');
    expect(cookieOf(logout)).toContain('Partitioned');
    expect((await post('refresh')).json()).toMatchObject({ reason: 'no_cookie' });
  });

  it('대조군은 이름이 다르고 Partitioned가 없다', async () => {
    await start();
    const login = await post('login', trusted, { partitioned: false });
    expect(cookieOf(login)).toMatch(/^__Secure-v4probe_u=.*SameSite=None$/);
  });

  it.each([
    ['Origin 없음', { 'x-requested-with': 'erp-web' }],
    ['허용하지 않은 Origin', { ...trusted, origin: 'https://example.invalid' }],
    ['null Origin', { ...trusted, origin: 'null' }],
    ['커스텀 헤더 없음', { origin }],
  ])('%s은 403이고 세션을 바꾸지 않는다', async (_, headers: Record<string, string>) => {
    await start();
    const cookie = cookieOf(await post('login')).split(';')[0]!;
    for (const action of ['login', 'refresh', 'replay', 'logout']) {
      const denied = await post(action, { ...headers, cookie });
      expect(denied.statusCode).toBe(403);
      expect(denied.headers['set-cookie']).toBeUndefined();
    }
    const form = await post('logout', {
      ...headers,
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(form.statusCode).toBe(403);
    expect((await post('refresh', { ...trusted, cookie })).statusCode).toBe(200);
  });

  it('잘못된 본문과 큰 본문은 내용을 되돌려 주지 않는 problem+json이다', async () => {
    await start();
    for (const [payload, status] of [
      ['{secret-value', 400],
      [JSON.stringify({ a: 'secret-value'.repeat(200) }), 413],
    ] as const) {
      const response = await app!.inject({
        method: 'POST',
        url: `${V4_PROBE_PATH}/login`,
        headers: { ...trusted, 'content-type': 'application/json' },
        payload,
      });
      expect(response.statusCode).toBe(status);
      expect(response.headers['content-type']).toContain('application/problem+json');
      expect(response.body).not.toContain('secret-value');
    }
  });

  it('기존 요청 제한을 적용하고 OpenAPI에는 넣지 않는다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1' });
    expect((await post('login')).statusCode).toBe(200);
    expect((await post('login')).statusCode).toBe(429);
    expect(JSON.stringify(buildOpenApi(app!))).not.toContain('v4-probe');
  });

  it('만료 시각이 지나면 404다', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(V4_PROBE_EXPIRES_AT);
    // 등록할 때 시계를 받으므로 앱을 만들기 전에 바꾼다.
    await start();
    expect((await post('login')).statusCode).toBe(404);
  });
});
