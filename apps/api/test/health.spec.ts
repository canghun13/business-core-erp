import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildOpenApi, createApp } from '../src/app.js';
import { loadConfig } from '../src/common/config.js';

const origin = 'http://localhost:5173';

describe('health API (DB 미설정)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: origin }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('live는 DB 없이 200을 반환한다', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('ready는 DB를 쓸 수 없으면 problem+json 503을 반환한다', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ status: 503, code: 'DATABASE_UNAVAILABLE' });
  });

  it('허용한 origin에만 CORS 헤더를 준다', async () => {
    const allowed = await app.inject({ method: 'GET', url: '/health/live', headers: { origin } });
    const denied = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { origin: 'https://example.invalid' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe(origin);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('OpenAPI 문서에 health 경로가 있다', () => {
    expect(Object.keys(buildOpenApi(app).paths)).toEqual(
      expect.arrayContaining(['/health/live', '/health/ready']),
    );
  });
});

describe('설정', () => {
  it('와일드카드 CORS를 거부한다', () => {
    expect(() => loadConfig({ CORS_ORIGINS: '*' })).toThrow();
  });
});
