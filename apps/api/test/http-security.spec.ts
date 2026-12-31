import { afterEach, describe, expect, it } from '@jest/globals';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/common/config.js';
import { classifyDbError, poolOptions } from '../src/common/database.js';
import { createRateLimiter, rateLimitKey } from '../src/common/http-security.js';

const origin = 'http://localhost:5173';
let app: NestFastifyApplication | undefined;

async function start(env: Record<string, string> = {}) {
  app = await createApp(loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: origin, ...env }));
  const fastify = app.getHttpAdapter().getInstance();
  // 본문을 받는 업무 API가 아직 없으므로 시험용 경로를 둔다.
  fastify.post('/test-body', async () => ({ ok: true }));
  await app.init();
  await fastify.ready();
  return app;
}

const get = (url: string, forwardedFor?: string, remoteAddress?: string) =>
  app!.inject({
    method: 'GET',
    url,
    remoteAddress,
    headers: { origin, ...(forwardedFor && { 'x-forwarded-for': forwardedFor }) },
  });

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('보안 헤더와 오류 응답', () => {
  it('HSTS는 설정했을 때만 붙인다', async () => {
    await start();
    expect((await get('/health/live')).headers['strict-transport-security']).toBeUndefined();
    await app!.close();

    await start({ HSTS_MAX_AGE: '31536000', RATE_LIMIT_PER_MINUTE: '1' });
    // 200, 404, 429 모두. includeSubDomains와 preload는 없다.
    for (const url of ['/health/live', '/nope', '/nope']) {
      expect((await get(url)).headers['strict-transport-security']).toBe('max-age=31536000');
    }
  });

  it('HSTS_MAX_AGE는 0을 허용하고 숫자가 아니면 거부한다', () => {
    expect(loadConfig({ HSTS_MAX_AGE: '0' }).hstsMaxAge).toBe(0);
    for (const value of ['-1', '1y', '1.5', 'max-age=1']) {
      expect(() => loadConfig({ HSTS_MAX_AGE: value })).toThrow('HSTS_MAX_AGE');
    }
  });

  it('preflight는 요청한 헤더와 메서드를 반사하지 않는다', async () => {
    await start();
    const preflight = (from: string, method: string, headers: string) =>
      app!.inject({
        method: 'OPTIONS',
        url: '/api/v1/anything',
        headers: {
          origin: from,
          'access-control-request-method': method,
          'access-control-request-headers': headers,
        },
      });
    const response = await preflight(origin, 'DELETE', 'x-not-allowed');
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-allow-methods']).toBe('GET, HEAD, POST');
    expect(response.headers['access-control-allow-headers']).toBe(
      'Authorization, Content-Type, Idempotency-Key, X-Requested-With',
    );
    const denied = await preflight('https://example.invalid', 'POST', 'content-type');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('API 응답과 404에 보안 헤더를 붙인다', async () => {
    await start();
    for (const url of ['/health/live', '/health/ready', '/nope']) {
      expect((await get(url)).headers).toMatchObject({
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
        'cache-control': 'no-store',
      });
    }
  });

  it('Swagger UI는 자기 origin 자원을 허용하는 CSP를 쓴다', async () => {
    await start({ API_DOCS_ENABLED: 'true' });
    for (const url of ['/api/docs', '/api/docs/swagger-ui-bundle.js', '/api/docs-json']) {
      expect((await get(url)).statusCode).toBe(200);
    }
    expect((await get('/api/docs')).headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
  });

  it('잘못된 URL은 경로를 되돌려 주지 않는 problem+json이다', async () => {
    await start();
    const response = await get('/secret-token%');
    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body).not.toContain('secret-token');
  });

  it.each([
    ['본문 초과', 'application/json', JSON.stringify({ a: 'x'.repeat(1024 * 1024) }), 413],
    ['잘못된 JSON', 'application/json', '{secret-value', 400],
    ['지원하지 않는 형식', 'application/xml', '<secret-value/>', 415],
  ])('%s는 내용을 노출하지 않는 problem+json이다', async (_, type, payload, status) => {
    await start();
    const response = await app!.inject({
      method: 'POST',
      url: '/test-body',
      headers: { 'content-type': type },
      payload,
    });
    expect(response.statusCode).toBe(status);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body).not.toContain('secret-value');
  });
});

describe('요청 제한', () => {
  it('제한을 넘으면 Retry-After와 CORS 헤더가 있는 429다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '2' });
    expect((await get('/nope')).statusCode).toBe(404);
    expect((await get('/health/ready')).statusCode).toBe(503);
    const response = await get('/health/ready');
    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({ status: 429, code: 'TOO_MANY_REQUESTS' });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect((await get('/%')).statusCode).toBe(429);
  });

  it('/health/live는 제한하지 않는다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1' });
    for (let i = 0; i < 5; i += 1) expect((await get('/health/live')).statusCode).toBe(200);
  });

  it('신뢰하는 프록시가 없으면 X-Forwarded-For를 바꿔도 같은 사용자다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1' });
    expect((await get('/nope', '198.51.100.1')).statusCode).toBe(404);
    expect((await get('/nope', '198.51.100.2')).statusCode).toBe(429);
  });

  it('신뢰하지 않는 주소에서 온 X-Forwarded-For는 무시한다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1', TRUST_PROXY: '10.0.0.0/8' });
    expect((await get('/nope', '198.51.100.1', '203.0.113.9')).statusCode).toBe(404);
    expect((await get('/nope', '198.51.100.2', '203.0.113.9')).statusCode).toBe(429);
  });

  it('클라이언트 IP를 주장하는 다른 헤더는 제한에 쓰지 않는다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1' });
    const send = (address: string) =>
      app!.inject({
        method: 'GET',
        url: '/nope',
        headers: {
          'cf-connecting-ip': address,
          'true-client-ip': address,
          'x-real-ip': address,
          forwarded: `for=${address}`,
        },
      });
    expect((await send('198.51.100.1')).statusCode).toBe(404);
    expect((await send('198.51.100.2')).statusCode).toBe(429);
  });

  it('프록시 뒤에서는 프록시가 붙인 주소로 구분하고 앞에 끼운 값은 무시한다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1', TRUST_PROXY: 'uniquelocal' });
    const proxy = '10.0.0.5';
    expect((await get('/nope', '198.51.100.1', proxy)).statusCode).toBe(404);
    expect((await get('/nope', '198.51.100.2', proxy)).statusCode).toBe(404);
    expect((await get('/nope', '192.0.2.77, 198.51.100.1', proxy)).statusCode).toBe(429);
  });

  it.each([
    ['198.51.100.7', '198.51.100.7'],
    ['::ffff:198.51.100.7', '198.51.100.7'],
    ['::FFFF:c633:6407', '198.51.100.7'],
    ['0:0:0:0:0:ffff:198.51.100.7', '198.51.100.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['not-an-address', 'invalid'],
    ['198.51.100.7:5000', 'invalid'],
  ])('%s는 %s로 센다', (address, key) => {
    expect(rateLimitKey(address)).toBe(key);
  });

  it('IPv6은 /64 안에서 주소를 바꿔도 같은 제한이고, 다른 /64는 따로 센다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1' });
    expect((await get('/nope', undefined, '2001:db8:1:2::1')).statusCode).toBe(404);
    expect((await get('/nope', undefined, '2001:db8:1:2:ffff::9')).statusCode).toBe(429);
    expect((await get('/nope', undefined, '2001:db8:1:3::1')).statusCode).toBe(404);
  });

  it('IPv4와 IPv4-mapped 주소는 같은 사용자이고, 다른 IPv4는 따로 센다', async () => {
    await start({ RATE_LIMIT_PER_MINUTE: '1' });
    expect((await get('/nope', undefined, '198.51.100.7')).statusCode).toBe(404);
    expect((await get('/nope', undefined, '::ffff:198.51.100.7')).statusCode).toBe(429);
    expect((await get('/nope', undefined, '::ffff:198.51.100.8')).statusCode).toBe(404);
  });

  it('창이 지나면 가득 찬 저장소를 비워 새 주소를 다시 따로 센다', () => {
    let time = 0;
    const hit = createRateLimiter(1, () => time);
    for (let i = 0; i < 10_001; i += 1) hit(`ip-${i}`);
    time = 60_000;
    expect(hit('new-1')).toBe(0);
    expect(hit('new-2')).toBe(0);
  });

  it('창이 지나면 다시 허용한다', () => {
    let time = 0;
    const hit = createRateLimiter(1, () => time);
    expect(hit('a')).toBe(0);
    expect(hit('a')).toBe(60);
    time = 60_000;
    expect(hit('a')).toBe(0);
  });

  it('주소가 한도를 넘게 많으면 새 주소는 한 칸을 함께 쓴다', () => {
    const hit = createRateLimiter(1, () => 0);
    for (let i = 0; i < 10_000; i += 1) hit(`ip-${i}`);
    expect(hit('new-1')).toBe(0);
    expect(hit('new-2')).toBeGreaterThan(0);
  });
});

describe('설정과 DB 오류', () => {
  it.each(['true', '1', '*', '0.0.0.0/0', '::/0'])('TRUST_PROXY=%s를 거부한다', (value) => {
    expect(() => loadConfig({ TRUST_PROXY: value })).toThrow('TRUST_PROXY');
  });

  it('잘못된 DATABASE_URL 오류에 원문이 없다', () => {
    let thrown: unknown;
    try {
      poolOptions({ url: 'secret-pw', ssl: true, poolSize: 1, allowPublicKeyRetrieval: false });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(JSON.stringify(thrown, Object.getOwnPropertyNames(thrown))).not.toContain('secret-pw');
  });

  it('DB 오류 원인을 메시지 없이 분류한다', () => {
    const error = (cause: object) => ({ meta: { driverAdapterError: { cause } } });
    expect(classifyDbError(error({ kind: 'AuthenticationFailed' }))).toBe('AUTHENTICATION');
    expect(classifyDbError(error({ cause: "Access denied for user 'x'" }))).toBe('AUTHENTICATION');
    expect(classifyDbError(error({ cause: 'connect ECONNREFUSED 127.0.0.1:1' }))).toBe('NETWORK');
    expect(classifyDbError(error({ cause: 'self-signed certificate' }))).toBe('TLS');
    expect(classifyDbError(new Error('x'))).toBe('UNKNOWN');
  });
});
