import { createHmac } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { bearerToken, issueAccessToken, verifyAccessToken } from '../src/common/auth/jwt.js';
import { loadConfig } from '../src/common/config.js';
import { authEnv, newSecret } from './auth-env.js';

const secret = newSecret();
const auth = loadConfig(authEnv({ JWT_SECRET: secret })).auth!;
const subject = {
  sub: '01890000-0000-7000-8000-000000000001',
  sid: '01890000-0000-7000-8000-000000000002',
  tid: '01890000-0000-7000-8000-000000000003',
};
const NOW = 1_800_000_000_000;
const issue = () => issueAccessToken(auth, 'erp-api', subject, NOW);
const verify = (token: string, now = NOW) => verifyAccessToken(auth, 'erp-api', token, now);

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const decode = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>;
/** 올바른 키로 서명한 임의의 토큰. 클레임 검사를 확인한다. */
function forge(claims: unknown, header: object = { alg: 'HS256', typ: 'at+jwt' }) {
  const input = `${part(header)}.${part(claims)}`;
  const key = Buffer.from(secret, 'base64');
  return `${input}.${createHmac('sha256', key).update(input).digest('base64url')}`;
}
const claims = () => decode(issue());
const rejected = { ok: false, code: 'UNAUTHENTICATED' };

describe('access token', () => {
  it('발급한 토큰은 10분 동안 유효하다', () => {
    const token = issue();
    expect(verify(token)).toMatchObject({
      ok: true,
      claims: { ...subject, aud: 'erp-api', iss: 'erp:test-unit' },
    });
    expect(Number(claims().exp) - Number(claims().iat)).toBe(600);
    expect(verify(token, NOW + 599_000).ok).toBe(true);
    expect(verify(token, NOW + 600_000)).toEqual({ ok: false, code: 'TOKEN_EXPIRED' });
  });

  it('테넌트가 없는 토큰도 발급한다', () => {
    const token = issueAccessToken(auth, 'erp-api', { sub: subject.sub, sid: subject.sid }, NOW);
    expect(decode(token)).not.toHaveProperty('tid');
    expect(verify(token).ok).toBe(true);
  });

  it('내용이나 서명을 바꾸면 거부한다', () => {
    const [header, payload, signature] = issue().split('.') as [string, string, string];
    const other = part({ ...claims(), sub: subject.sid });
    expect(verify(`${header}.${other}.${signature}`)).toEqual(rejected);
    const flipped = (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1);
    expect(verify(`${header}.${payload}.${flipped}`)).toEqual(rejected);
    expect(verify(`${header}.${payload}.`)).toEqual(rejected);
    expect(verify(`${header}.${payload}.${signature}.x`)).toEqual(rejected);
    expect(verify('a'.repeat(3000))).toEqual(rejected);
  });

  it.each([
    { alg: 'none', typ: 'at+jwt' },
    { alg: 'HS512', typ: 'at+jwt' },
    { alg: 'HS256', typ: 'JWT' },
    { alg: 'HS256', typ: 'at+jwt', kid: 'x' },
  ])('다른 헤더 %o는 서명이 맞아도 거부한다', (header) => {
    expect(verify(forge(claims(), header))).toEqual(rejected);
  });

  it.each([
    ['sub 없음', { sub: undefined }],
    ['sid 형식', { sid: 'x' }],
    ['tid 형식', { tid: 1 }],
    ['다른 aud', { aud: 'erp-platform' }],
    ['aud 배열', { aud: ['erp-api'] }],
    ['다른 iss', { iss: 'erp:public' }],
    ['iat 없음', { iat: undefined }],
    ['exp 문자열', { exp: '9999999999' }],
    ['긴 수명', { exp: NOW / 1000 + 3600 }],
    ['미래 발급', { iat: NOW / 1000 + 120, exp: NOW / 1000 + 720 }],
  ])('%s은 거부한다', (_, change) => {
    expect(verify(forge({ ...claims(), ...change }))).toEqual(rejected);
  });

  it('객체가 아닌 내용은 거부한다', () => {
    for (const value of [null, 'x', []]) expect(verify(forge(value))).toEqual(rejected);
  });

  it('다른 환경의 토큰은 거부한다', () => {
    const other = loadConfig(authEnv()).auth!;
    expect(verify(issueAccessToken(other, 'erp-api', subject, NOW))).toEqual(rejected);
    // 키를 잘못 함께 써도 발급자가 다르다.
    const shared = loadConfig(authEnv({ JWT_SECRET: secret, AUTH_ENVIRONMENT: 'public' })).auth!;
    expect(verify(issueAccessToken(shared, 'erp-api', subject, NOW))).toEqual(rejected);
  });

  it('플랫폼 토큰과 테넌트 토큰은 서로 통하지 않는다', () => {
    const platform = issueAccessToken(auth, 'erp-platform', subject, NOW);
    expect(verify(platform)).toEqual(rejected);
    expect(verifyAccessToken(auth, 'erp-platform', platform, NOW).ok).toBe(true);
    expect(verifyAccessToken(auth, 'erp-platform', issue(), NOW)).toEqual(rejected);
    // aud만 바꿔 사용자 키로 서명해도 플랫폼 토큰이 아니다.
    const renamed = forge({ ...claims(), aud: 'erp-platform' });
    expect(verifyAccessToken(auth, 'erp-platform', renamed, NOW)).toEqual(rejected);
  });

  it('Bearer 형식만 읽는다', () => {
    expect(bearerToken('Bearer a.b.c')).toBe('a.b.c');
    for (const value of [undefined, 'a.b.c', 'Basic a', 'Bearer a b', 'bearer a.b.c']) {
      expect(bearerToken(value)).toBeUndefined();
    }
  });
});
