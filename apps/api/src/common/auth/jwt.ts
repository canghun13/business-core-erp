// access token(HS256). 11의 4절. 외부 라이브러리 없이 고정한 한 가지 형식만 받는다.
import { createHmac, timingSafeEqual, type KeyObject } from 'node:crypto';
import type { AuthConfig } from './config.js';

export const ACCESS_TOKEN_SECONDS = 600;
const MAX_LENGTH = 2048;
const CLOCK_SKEW_SECONDS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type Audience = 'erp-api' | 'erp-platform';

export interface AccessSubject {
  sub: string;
  sid: string;
  /** 없으면 /auth/* 에서만 쓸 수 있다. */
  tid?: string;
}

export interface AccessClaims extends AccessSubject {
  aud: Audience;
  iss: string;
  iat: number;
  exp: number;
}

export type Verification =
  { ok: true; claims: AccessClaims } | { ok: false; code: 'TOKEN_EXPIRED' | 'UNAUTHENTICATED' };

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const HEADER = encode({ alg: 'HS256', typ: 'at+jwt' });

const keyFor = (auth: AuthConfig, audience: Audience): KeyObject =>
  audience === 'erp-api' ? auth.userKey : auth.platformKey;
const sign = (input: string, key: KeyObject) =>
  createHmac('sha256', key).update(input).digest('base64url');

export function issueAccessToken(
  auth: AuthConfig,
  audience: Audience,
  { sub, sid, tid }: AccessSubject,
  now: number = Date.now(),
): string {
  const iat = Math.floor(now / 1000);
  const claims: AccessClaims = {
    sub,
    sid,
    ...(tid && { tid }),
    aud: audience,
    iss: `erp:${auth.environment}`,
    iat,
    exp: iat + ACCESS_TOKEN_SECONDS,
  };
  const input = `${HEADER}.${encode(claims)}`;
  return `${input}.${sign(input, keyFor(auth, audience))}`;
}

const isId = (value: unknown) => typeof value === 'string' && UUID.test(value);

export function verifyAccessToken(
  auth: AuthConfig,
  audience: Audience,
  token: string,
  now: number = Date.now(),
): Verification {
  const invalid: Verification = { ok: false, code: 'UNAUTHENTICATED' };
  if (token.length > MAX_LENGTH) return invalid;
  const [header, payload, signature, extra] = token.split('.');
  // 헤더는 발급하는 값과 정확히 같아야 한다. 토큰의 alg를 읽어 고르지 않는다.
  if (header !== HEADER || !payload || !signature || extra !== undefined) return invalid;
  const expected = Buffer.from(sign(`${header}.${payload}`, keyFor(auth, audience)));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return invalid;

  let claims: Partial<AccessClaims>;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) ?? {};
  } catch {
    return invalid;
  }
  const { sub, sid, tid, aud, iss, iat, exp } = claims;
  const seconds = Math.floor(now / 1000);
  if (
    !isId(sub) ||
    !isId(sid) ||
    (tid !== undefined && !isId(tid)) ||
    aud !== audience ||
    iss !== `erp:${auth.environment}` ||
    !Number.isInteger(iat) ||
    !Number.isInteger(exp) ||
    exp! - iat! > ACCESS_TOKEN_SECONDS ||
    iat! > seconds + CLOCK_SKEW_SECONDS
  ) {
    return invalid;
  }
  if (exp! <= seconds) return { ok: false, code: 'TOKEN_EXPIRED' };
  return { ok: true, claims: claims as AccessClaims };
}

/** Authorization 헤더의 Bearer 토큰. 그 밖의 형식은 없는 것으로 본다. */
export function bearerToken(header: string | undefined): string | undefined {
  return /^Bearer ([A-Za-z0-9._-]+)$/.exec(header ?? '')?.[1];
}
