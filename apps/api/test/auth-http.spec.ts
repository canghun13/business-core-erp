// 인증 공통 기반의 HTTP 동작. 인증 API가 아직 없어 같은 경로에 시험용 핸들러를 둔다.
// 이 파일의 경로는 빌드와 공개 API에 포함되지 않는다.
import { afterEach, describe, expect, it } from '@jest/globals';
import { Body, Controller, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from '../src/app.js';
import { generateRefreshToken, refreshCookie } from '../src/common/auth/cookie.js';
import { issueAccessToken } from '../src/common/auth/jwt.js';
import { loadConfig } from '../src/common/config.js';
import { ProblemFilter, RetryableException } from '../src/common/problem.filter.js';
import { BodyPipe, fields } from '../src/common/validation.js';
import { authEnv, ORIGIN } from './auth-env.js';

// 아직 구현하지 않은 인증 경로. 나머지는 실제 핸들러가 있다.
const ROUTES = ['/api/v1/auth/demo-login', '/api/v1/platform/auth/login'];
const LOGIN = '/api/v1/auth/login';
const IMPLEMENTED = [
  LOGIN,
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/password/change',
  '/api/v1/auth/password-reset/complete',
  '/api/v1/auth/invitations/inspect',
  '/api/v1/auth/invitations/accept',
];
const csrf = { origin: ORIGIN, 'x-requested-with': 'erp-web' };

let app: NestFastifyApplication | undefined;
let handled = 0;

async function start(env: Record<string, string>) {
  handled = 0;
  const config = loadConfig(env);
  app = await createApp(config);
  const fastify = app.getHttpAdapter().getInstance();
  for (const url of ROUTES) {
    fastify.post(url, async () => {
      handled += 1;
      return { ok: true };
    });
  }
  fastify.get('/api/v1/things', async () => ({ ok: true }));
  await app.init();
  await fastify.ready();
  return config;
}

const post = (url: string, headers: Record<string, string> = csrf, payload?: string) =>
  app!.inject({
    method: 'POST',
    url,
    headers: { ...(payload !== undefined && { 'content-type': 'application/json' }), ...headers },
    payload,
  });
const get = (url: string, headers: Record<string, string> = {}) =>
  app!.inject({ method: 'GET', url, headers });

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('인증이 꺼진 상태', () => {
  it.each([
    ['설정 없음', { NODE_ENV: 'test', CORS_ORIGINS: ORIGIN }],
    ['운영에서 U9 차단', authEnv({ NODE_ENV: 'production' })],
  ])('%s: 인증 경로는 404이고 핸들러에 닿지 않는다', async (_, env) => {
    await start(env);
    for (const url of [...IMPLEMENTED, ...ROUTES]) expect((await post(url)).statusCode).toBe(404);
    expect((await get('/api/v1/auth/me')).statusCode).toBe(404);
    expect(handled).toBe(0);
    expect((await get('/api/v1/things')).statusCode).toBe(200);
  });

  it('실제 API의 인증 경로도 설정이 없으면 404다', async () => {
    app = await createApp(loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: ORIGIN }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    for (const url of IMPLEMENTED) expect((await post(url, csrf, '{}')).statusCode).toBe(404);
    expect((await get('/api/v1/auth/me')).statusCode).toBe(404);
  });

  it('인증이 켜져도 구현하지 않은 경로는 없다', async () => {
    app = await createApp(loadConfig(authEnv()));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    for (const url of ROUTES) expect((await post(url)).statusCode).toBe(404);
  });
});

describe('시연 로그인 경로', () => {
  it('켜지 않으면 404, 켜면 CSRF 검사를 거친다', async () => {
    await start(authEnv());
    expect((await post('/api/v1/auth/demo-login')).statusCode).toBe(404);
    await app!.close();
    await start(authEnv({ DEMO_LOGIN_ENABLED: 'true' }));
    expect((await post('/api/v1/auth/demo-login', {})).statusCode).toBe(403);
    expect((await post('/api/v1/auth/demo-login')).statusCode).toBe(200);
  });
});

describe('CSRF', () => {
  it('Origin과 커스텀 헤더가 모두 맞아야 핸들러에 닿는다', async () => {
    await start(authEnv());
    const response = await post('/api/v1/platform/auth/login');
    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(ORIGIN);
  });

  it.each([
    ['Origin 없음', { 'x-requested-with': 'erp-web' }],
    ['다른 Origin', { ...csrf, origin: 'https://evil.example.invalid' }],
    ['null Origin', { ...csrf, origin: 'null' }],
    ['접미사가 붙은 Origin', { ...csrf, origin: `${ORIGIN}.evil.invalid` }],
    ['헤더 없음', { origin: ORIGIN }],
    ['다른 헤더 값', { ...csrf, 'x-requested-with': 'XMLHttpRequest' }],
  ])('%s은 403이다', async (_, headers) => {
    await start(authEnv());
    for (const url of ['/api/v1/auth/login', '/api/v1/auth/logout']) {
      const response = await post(url, headers as Record<string, string>);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: 'CSRF_REJECTED' });
      expect(response.headers['x-frame-options']).toBe('DENY');
    }
    expect(handled).toBe(0);
  });

  it('폼 전송과 경로를 인코딩한 요청도 거부한다', async () => {
    await start(authEnv());
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    expect((await post('/api/v1/auth/login', form)).statusCode).toBe(403);
    expect((await post('/api/v1/%61uth/login', {})).statusCode).toBe(403);
    expect((await post('/api/v1/auth/%6Cogin', {})).statusCode).toBe(403);
    expect((await post('/api/v1/platform/auth/login', {})).statusCode).toBe(403);
    expect(handled).toBe(0);
  });

  it('JSON이 아닌 본문은 415, 4KB를 넘으면 413이다', async () => {
    await start(authEnv());
    const text = { ...csrf, 'content-type': 'text/plain' };
    expect((await post('/api/v1/auth/login', text, 'x')).statusCode).toBe(415);
    const big = JSON.stringify({ password: 'x'.repeat(5000) });
    const response = await post('/api/v1/auth/login', csrf, big);
    expect(response.statusCode).toBe(413);
    expect(response.body).not.toContain('xxxx');
    expect(handled).toBe(0);
  });

  it('preflight와 조회는 검사하지 않고 CORS 허용 목록은 그대로다', async () => {
    await start(authEnv());
    // 조회는 CSRF가 아니라 Bearer 검사에서 거절된다.
    expect((await get('/api/v1/auth/me')).statusCode).toBe(401);
    const preflight = await app!.inject({
      method: 'OPTIONS',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-methods']).toBe('GET, HEAD, POST');
  });
});

describe('요청 묶음', () => {
  const config = () => authEnv({ RATE_LIMIT_PER_MINUTE: '1' });
  const subject = (n: number) => ({
    sub: `01890000-0000-7000-8000-00000000000${n}`,
    sid: '01890000-0000-7000-8000-000000000009',
  });

  async function exhaust(send: () => Promise<{ statusCode: number }>, limit: number) {
    for (let i = 0; i < limit; i += 1) expect((await send()).statusCode).not.toBe(429);
    expect((await send()).statusCode).toBe(429);
  }

  it('preflight는 어느 묶음에도 세지 않는다', async () => {
    await start(config());
    const headers = { origin: ORIGIN, 'access-control-request-method': 'POST' };
    for (let i = 0; i < 25; i += 1) {
      const url = '/api/v1/auth/login';
      expect((await app!.inject({ method: 'OPTIONS', url, headers })).statusCode).toBe(204);
    }
    expect((await get('/api/v1/things')).statusCode).toBe(200);
    expect((await post('/api/v1/platform/auth/login')).statusCode).toBe(200);
  });

  it('익명, 비밀번호 20, 세션 120은 서로 따로 센다', async () => {
    await start(config());
    await exhaust(() => get('/api/v1/things'), 1);
    await exhaust(() => post('/api/v1/auth/login'), 20);
    expect((await post('/api/v1/platform/auth/login')).statusCode).toBe(429);
    await exhaust(() => post('/api/v1/auth/refresh'), 120);
    expect((await post('/api/v1/auth/logout')).statusCode).toBe(429);
  }, 30_000);

  it('유효한 토큰은 사용자별로 분 120회다', async () => {
    const { auth } = await start(config());
    const bearer = (n: number) => ({
      authorization: `Bearer ${issueAccessToken(auth!, 'erp-api', subject(n))}`,
    });
    const first = bearer(1);
    await exhaust(() => get('/api/v1/things', first), 120);
    expect((await get('/api/v1/things', bearer(2))).statusCode).toBe(200);
    expect((await get('/api/v1/things')).statusCode).toBe(200);
  }, 30_000);

  it('토큰이 있어도 비밀번호 경로는 비밀번호 묶음으로 센다', async () => {
    const { auth } = await start(config());
    const token = issueAccessToken(auth!, 'erp-api', subject(1));
    const headers = { ...csrf, authorization: `Bearer ${token}` };
    await exhaust(() => post('/api/v1/platform/auth/login', headers), 20);
  });

  it('위조·다른 환경·다른 audience 토큰은 익명으로 센다', async () => {
    const { auth } = await start(config());
    const other = loadConfig(authEnv()).auth!;
    await get('/api/v1/things');
    for (const token of [
      'a.b.c',
      issueAccessToken(other, 'erp-api', subject(1)),
      issueAccessToken(auth!, 'erp-platform', subject(1)),
    ]) {
      const response = await get('/api/v1/things', { authorization: `Bearer ${token}` });
      expect(response.statusCode).toBe(429);
      expect(response.body).not.toContain(token);
    }
  });

  it('비밀번호 묶음은 X-Forwarded-For를 바꿔도 같은 사용자다', async () => {
    await start(config());
    let n = 0;
    await exhaust(
      () => post('/api/v1/auth/login', { ...csrf, 'x-forwarded-for': `198.51.100.${(n += 1)}` }),
      20,
    );
  });
});

describe('쿠키', () => {
  const token = generateRefreshToken();

  it.each([
    [
      { crossSite: true, secureCookie: true },
      'user',
      '__Secure-erp_rt',
      'Path=/api/v1/auth; Secure; HttpOnly; SameSite=None; Partitioned',
    ],
    [
      { crossSite: false, secureCookie: false },
      'user',
      'erp_rt',
      'Path=/api/v1/auth; HttpOnly; SameSite=Strict',
    ],
    [
      { crossSite: false, secureCookie: true },
      'platform',
      '__Secure-erp_platform_rt',
      'Path=/api/v1/platform/auth; Secure; HttpOnly; SameSite=Strict',
    ],
  ] as const)('%o %s: 발급과 삭제의 속성이 같다', (auth, scope, name, attributes) => {
    const cookie = refreshCookie(auth, scope);
    expect(cookie.set(token, 3600.9)).toBe(`${name}=${token}; Max-Age=3600; ${attributes}`);
    expect(cookie.clear()).toBe(`${name}=; Max-Age=0; ${attributes}`);
    expect(cookie.read(`other=1; ${name}=${token}`)).toBe(token);
  });

  it('토큰은 256bit이고 잘못된 값은 쓰거나 읽지 않는다', () => {
    const cookie = refreshCookie({ crossSite: true, secureCookie: true });
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(() => cookie.set(`${token}; Domain=x`, 10)).toThrow('invalid');
    const name = cookie.name;
    for (const header of [
      undefined,
      '',
      `${name}=short`,
      `erp_rt=${token}`,
      `${name}=${token}; ${name}=${generateRefreshToken()}`,
    ]) {
      expect(cookie.read(header)).toBeUndefined();
    }
  });
});

describe('입력 검증과 재시도 응답', () => {
  const pipe = new BodyPipe({
    email: fields.email,
    password: fields.password,
    tenantId: { ...fields.uuid, optional: true },
  });

  @Controller('fixtures')
  class FixtureController {
    @Post('input')
    input(@Body(pipe) body: unknown) {
      return body;
    }

    @Post('busy')
    busy(): never {
      throw new RetryableException(429, 'LOGIN_THROTTLED', 30);
    }
  }
  @Module({ controllers: [FixtureController] })
  class FixtureModule {}

  async function startFixture() {
    app = await NestFactory.create<NestFastifyApplication>(FixtureModule, new FastifyAdapter(), {
      logger: false,
    });
    app.useGlobalFilters(new ProblemFilter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }
  const send = (body: unknown) => post('/fixtures/input', {}, JSON.stringify(body));

  it('정규화한 값만 넘긴다', async () => {
    await startFixture();
    const response = await send({ email: '  User@Example.INVALID ', password: 'secret-value' });
    expect(response.json()).toEqual({ email: 'user@example.invalid', password: 'secret-value' });
  });

  it.each([
    [{}, ['email', 'REQUIRED']],
    [{ email: ['a@b'], password: 'secret-value' }, ['email', 'INVALID']],
    [{ email: 'secret-value', password: 'x' }, ['email', 'INVALID']],
    [{ email: 'a@b', password: 'secret-value'.repeat(11) }, ['password', 'TOO_LONG']],
    [{ email: 'a@b', password: 'x', 'secret-value': 1 }, ['body', 'UNKNOWN_FIELD']],
    [{ email: 'a@b', password: 'x', tenantId: { $ne: 'secret-value' } }, ['tenantId', 'INVALID']],
    [['secret-value'], ['body', 'INVALID']],
  ])('%j는 400이고 입력을 되돌려 주지 않는다', async (body, [field, code]) => {
    await startFixture();
    const response = await send(body);
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe('VALIDATION_FAILED');
    expect(response.json().errors).toContainEqual({ field, code });
    expect(response.body).not.toContain('secret-value');
  });

  it('429는 Retry-After를 붙인다', async () => {
    await startFixture();
    const response = await post('/fixtures/busy', {});
    expect(response.statusCode).toBe(429);
    expect(response.headers['retry-after']).toBe('30');
    expect(response.json().code).toBe('LOGIN_THROTTLED');
  });
});
