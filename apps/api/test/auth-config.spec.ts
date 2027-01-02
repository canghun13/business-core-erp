import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { loadConfig } from '../src/common/config.js';
import { authEnv, newSecret } from './auth-env.js';

const load = (overrides: Record<string, string> = {}) => loadConfig(authEnv(overrides)).auth;

describe('인증 설정', () => {
  it('키와 환경 이름이 모두 없으면 꺼진다', () => {
    expect(loadConfig({}).auth).toBeNull();
    expect(load({ JWT_SECRET: '', AUTH_ENVIRONMENT: '' })).toBeNull();
  });

  it.each<Record<string, string>>([{ JWT_SECRET: '' }, { AUTH_ENVIRONMENT: '' }])(
    '하나만 있으면 거부한다: %o',
    (value) => {
      expect(() => load(value)).toThrow('both');
    },
  );

  it.each(['short-secret', 'a'.repeat(42), `${'!'.repeat(64)}`, `${'a'.repeat(43)} b`])(
    '형식이 틀리거나 32바이트보다 짧은 키를 거부하고 값을 출력하지 않는다',
    (secret) => {
      let message = '';
      try {
        load({ JWT_SECRET: secret });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('JWT_SECRET');
      expect(message).not.toContain(secret);
    },
  );

  it.each(['Public', 'a b', '-x', 'a'.repeat(33)])('환경 이름 %s를 거부한다', (name) => {
    expect(() => load({ AUTH_ENVIRONMENT: name })).toThrow('AUTH_ENVIRONMENT');
  });

  it('기본은 같은 site이고 시연 로그인은 꺼져 있다', () => {
    expect(load()).toMatchObject({ crossSite: false, secureCookie: true, demoLogin: false });
    expect(load({ CORS_ORIGINS: 'http://localhost:5173' })!.secureCookie).toBe(false);
    expect(
      load({ AUTH_COOKIE_MODE: 'cross-site', CORS_ORIGINS: 'http://localhost:5173' })!.secureCookie,
    ).toBe(true);
    expect(load({ DEMO_LOGIN_ENABLED: 'TRUE' })!.demoLogin).toBe(false);
    expect(load({ DEMO_LOGIN_ENABLED: 'true' })!.demoLogin).toBe(true);
  });

  it('알 수 없는 쿠키 방식, 빈 CORS 목록, 운영의 http origin을 거부한다', () => {
    expect(() => load({ AUTH_COOKIE_MODE: 'lax' })).toThrow('AUTH_COOKIE_MODE');
    expect(() => load({ CORS_ORIGINS: ' ' })).toThrow('CORS_ORIGINS');
    expect(() =>
      load({
        NODE_ENV: 'production',
        CORS_ORIGINS: 'http://a.example.invalid',
        CLIENT_IP_SOURCE: 'direct',
      }),
    ).toThrow('https');
  });

  it('키 내용이 JSON과 inspect에 나타나지 않는다', () => {
    const secret = newSecret();
    const auth = load({ JWT_SECRET: secret })!;
    const dump = JSON.stringify(auth) + inspect(auth, { depth: 5, showHidden: true });
    const raw = Buffer.from(secret, 'base64');
    for (const form of [secret, raw.toString('hex'), raw.toString('base64')]) {
      expect(dump).not.toContain(form);
    }
    expect(auth.platformKey.export()).not.toEqual(auth.userKey.export());
  });
});

describe('공개 로그인 차단(U9)', () => {
  const production = (overrides: Record<string, string> = {}) =>
    load({ NODE_ENV: 'production', AUTH_COOKIE_MODE: 'cross-site', ...overrides });

  it('운영에서 CLIENT_IP_SOURCE가 없으면 키가 있어도 꺼진다', () => {
    expect(production()).toBeNull();
    expect(production({ TRUST_PROXY: 'loopback' })).toBeNull();
  });

  it('운영에서 구분 방법을 정하면 켜진다', () => {
    expect(production({ CLIENT_IP_SOURCE: 'direct' })).not.toBeNull();
    expect(production({ CLIENT_IP_SOURCE: 'proxy', TRUST_PROXY: 'loopback' })).not.toBeNull();
  });

  it.each([
    [{ CLIENT_IP_SOURCE: 'header' }, 'not supported'],
    [{ CLIENT_IP_SOURCE: 'cf-connecting-ip' }, 'must be'],
    [{ CLIENT_IP_SOURCE: 'proxy' }, 'TRUST_PROXY'],
    [{ CLIENT_IP_SOURCE: 'direct', TRUST_PROXY: 'loopback' }, 'conflicts'],
  ])('%o는 기동에 실패한다', (value, message) => {
    expect(() => production(value as Record<string, string>)).toThrow(message);
  });

  // U9를 해결하기 전에는 배포 설정에 인증을 켜는 값을 넣지 않는다. 해결할 때 이 시험을 함께 바꾼다.
  it('render.yaml과 Dockerfile에 인증을 켜는 값이 없다', () => {
    for (const file of ['../../render.yaml', '../../Dockerfile']) {
      const text = readFileSync(file, 'utf8');
      for (const name of [
        'JWT_SECRET',
        'AUTH_ENVIRONMENT',
        'CLIENT_IP_SOURCE',
        'DEMO_LOGIN_ENABLED',
        'TRUST_PROXY',
      ]) {
        expect(text).not.toContain(name);
      }
    }
  });

  it('예시 환경 파일에는 키 값이 없고 그대로 쓰면 꺼진다', () => {
    const text = readFileSync('.env.example', 'utf8');
    expect(text).toMatch(/^JWT_SECRET=$/m);
    expect(text).toMatch(/^AUTH_ENVIRONMENT=$/m);
  });
});
