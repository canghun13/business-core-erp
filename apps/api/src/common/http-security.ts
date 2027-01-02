// 보안 헤더와 요청 제한. 근거는 docs/architecture/04-security-and-access.md 11절.
import { isIPv4, isIPv6 } from 'node:net';
import type { AuthConfig } from './auth/config.js';
import { bearerToken, verifyAccessToken } from './auth/jwt.js';
import { routeBucket } from './auth/routes.js';
import { problemBody } from './problem.filter.js';

const WINDOW_MS = 60_000;
// 인증이 켜진 경우의 묶음별 분당 한도(11의 8절). 그 밖의 익명 요청은 RATE_LIMIT_PER_MINUTE.
export const USER_LIMIT = 120;
export const SESSION_LIMIT = 120;
export const PASSWORD_LIMIT = 20;
// 주소를 바꿔 가며 요청해도 메모리가 늘지 않게 한다. 넘치는 주소는 한 칸을 함께 쓴다.
const MAX_KEYS = 10_000;

const API_CSP = "default-src 'none'; frame-ancestors 'none'";
// Swagger UI는 같은 origin의 스크립트·스타일, 인라인 <style>, data: 이미지를 쓴다.
const DOCS_CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/**
 * 제한을 세는 단위. IPv4는 주소, IPv6은 /64다. 한 가입자가 /64 안에서 주소를 바꿔도 같은 키다.
 * IPv4-mapped 주소(::ffff:a.b.c.d)는 IPv4로 센다. 주소가 아닌 값은 한 키로 모은다.
 */
export function rateLimitKey(address: string): string {
  if (isIPv4(address)) return address;
  const bare = address.split('%', 1)[0] ?? '';
  if (!isIPv6(bare)) return 'invalid';

  // URL 파서가 소문자, 0 압축, 16진수의 한 가지 표기로 바꿔 준다.
  const canonical = new URL(`http://[${bare}]`).hostname.slice(1, -1);
  const [head = '', tail] = canonical.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = Array<string>(8 - left.length - right.length).fill('0');
  const groups = [...left, ...zeros, ...right];

  if (groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff') {
    return groups
      .slice(6)
      .flatMap((group) => {
        const value = Number.parseInt(group, 16);
        return [value >> 8, value & 0xff];
      })
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** 고정 창 방식. 제한을 넘으면 다시 시도할 때까지의 초를, 아니면 0을 돌려준다. */
export function createRateLimiter(limit: number, now: () => number = Date.now) {
  const counts = new Map<string, number>();
  let resetAt = 0;

  return (key: string): number => {
    const time = now();
    if (time >= resetAt) {
      counts.clear();
      resetAt = time + WINDOW_MS;
    }
    const bucket = counts.has(key) || counts.size < MAX_KEYS ? key : '';
    const count = (counts.get(bucket) ?? 0) + 1;
    counts.set(bucket, count);
    return count > limit ? Math.ceil((resetAt - time) / 1000) : 0;
  };
}

export interface GuardRequest {
  url: string;
  method: string;
  ip: string;
  headers: { authorization?: string };
}

/** HTTP/1과 HTTP/2 응답에 공통인 부분. */
export interface GuardResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body: string): unknown;
}

export function sendProblem(response: GuardResponse, status: number, code?: string): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/problem+json; charset=utf-8');
  response.end(JSON.stringify(problemBody(status, code)));
}

/** 모든 응답에 헤더를 붙이고, 제한을 넘은 요청은 여기서 429로 끝낸다. */
export function createRequestGuard(
  limit: number,
  hstsMaxAge: number | null = null,
  auth: AuthConfig | null = null,
) {
  const anonymous = createRateLimiter(limit);
  const users = createRateLimiter(USER_LIMIT);
  const sessions = createRateLimiter(SESSION_LIMIT);
  const passwords = createRateLimiter(PASSWORD_LIMIT);

  /**
   * 경로를 먼저 본다. 비밀번호·세션 경로는 access token이 있어도 그 묶음으로 센다.
   * 그 밖에는 서명이 유효한 토큰이면 사용자(sub), 아니면 접속 주소로 센다.
   */
  function hit(request: GuardRequest, route: string): number {
    const address = () => rateLimitKey(request.ip);
    if (!auth) return anonymous(address());
    const bucket = routeBucket(route);
    if (bucket === 'password') return passwords(address());
    if (bucket === 'session') return sessions(address());
    const token = bearerToken(request.headers.authorization);
    if (token) {
      // 테넌트 API는 erp-api, 플랫폼 API는 erp-platform 토큰만 사용자로 센다.
      const audience = route.startsWith('/api/v1/platform/') ? 'erp-platform' : 'erp-api';
      const result = verifyAccessToken(auth, audience, token);
      if (result.ok) return users(`${audience}:${result.claims.sub}`);
    }
    return anonymous(address());
  }

  /** 응답을 보냈으면 true. route는 라우터가 매칭한 경로이며 없으면 빈 문자열. */
  return (request: GuardRequest, response: GuardResponse, route = ''): boolean => {
    const path = request.url.split('?', 1)[0] ?? '';
    const docs = path === '/api/docs' || path.startsWith('/api/docs/');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('x-frame-options', 'DENY');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('content-security-policy', docs ? DOCS_CSP : API_CSP);
    // 이 호스트에만 적용한다. includeSubDomains와 preload는 넣지 않는다.
    if (hstsMaxAge !== null) {
      response.setHeader('strict-transport-security', `max-age=${hstsMaxAge}`);
    }
    if (!docs) response.setHeader('cache-control', 'no-store');

    // 호스팅의 상태 점검은 제한하지 않는다. DB를 조회하지 않는 경로다.
    if (path === '/health/live' && (request.method === 'GET' || request.method === 'HEAD')) {
      return false;
    }
    const retryAfter = hit(request, route);
    if (retryAfter === 0) return false;
    response.setHeader('retry-after', String(retryAfter));
    sendProblem(response, 429);
    return true;
  };
}
