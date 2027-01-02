// 인증 경로의 분류. 요청 URL이 아니라 라우터가 매칭한 경로를 넘긴다(인코딩으로 우회하지 못한다).

const AUTH_PREFIXES = ['/api/v1/auth', '/api/v1/platform/auth'];
const PASSWORD_ROUTES = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/demo-login',
  '/api/v1/auth/password/change',
  '/api/v1/auth/password-reset/complete',
  '/api/v1/auth/invitations/inspect',
  '/api/v1/auth/invitations/accept',
  '/api/v1/platform/auth/login',
]);
const SESSION_ROUTES = new Set([
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/platform/auth/refresh',
  '/api/v1/platform/auth/logout',
]);
export const DEMO_LOGIN_ROUTE = '/api/v1/auth/demo-login';
export const AUTH_BODY_LIMIT = 4 * 1024;

const trimmed = (route: string) => route.replace(/\/+$/, '');

export const isAuthRoute = (route: string) =>
  AUTH_PREFIXES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));

export function routeBucket(route: string): 'password' | 'session' | 'general' {
  const path = trimmed(route);
  if (PASSWORD_ROUTES.has(path)) return 'password';
  return SESSION_ROUTES.has(path) ? 'session' : 'general';
}

export interface AuthRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/** 상태를 바꾸는 인증 요청의 CSRF 검사. 쿠키와 본문을 읽기 전에 부른다. */
export function isCsrfSafe(request: AuthRequest, origins: string[]): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
  const { origin, 'x-requested-with': requestedWith } = request.headers;
  return typeof origin === 'string' && origins.includes(origin) && requestedWith === 'erp-web';
}

/** 인증 경로는 JSON 본문만 받는다. 본문이 없으면 content-type도 없다. */
export function isJsonOrEmpty(contentType: string | string[] | undefined): boolean {
  return (
    contentType === undefined ||
    (typeof contentType === 'string' && /^application\/json\s*(;|$)/i.test(contentType))
  );
}
