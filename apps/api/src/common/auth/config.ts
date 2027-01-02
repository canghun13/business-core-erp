// 인증 설정. 계약은 docs/architecture/11-identity-design.md 5절과 '공개 로그인 차단'.
// 오류 메시지에는 설정 값을 넣지 않는다.
import { createHmac, createSecretKey, type KeyObject } from 'node:crypto';

export interface AuthConfig {
  environment: string;
  /** KeyObject는 로그와 JSON에 키 내용이 나오지 않는다. */
  userKey: KeyObject;
  platformKey: KeyObject;
  crossSite: boolean;
  secureCookie: boolean;
  origins: string[];
  demoLogin: boolean;
}

const ENVIRONMENT = /^[a-z][a-z0-9-]{0,31}$/;
// base64 또는 base64url. 32바이트 이상이어야 한다.
const SECRET = /^[A-Za-z0-9+/_-]+={0,2}$/;
const IP_SOURCES = ['direct', 'proxy', 'header'];

/** 인증이 꺼져 있으면 null. 설정이 틀리면 기동에 실패한다. */
export function loadAuthConfig(
  env: NodeJS.ProcessEnv,
  origins: string[],
  trustProxy: string[],
): AuthConfig | null {
  const ipSource = env.CLIENT_IP_SOURCE || undefined;
  if (ipSource && !IP_SOURCES.includes(ipSource)) {
    throw new Error('CLIENT_IP_SOURCE must be direct, proxy or header');
  }
  // 헤더 방식(ADR-0015)은 승인 전이라 구현하지 않았다.
  if (ipSource === 'header') throw new Error('CLIENT_IP_SOURCE=header is not supported yet');
  if (ipSource === 'proxy' && trustProxy.length === 0) {
    throw new Error('CLIENT_IP_SOURCE=proxy requires TRUST_PROXY');
  }
  if (ipSource === 'direct' && trustProxy.length > 0) {
    throw new Error('CLIENT_IP_SOURCE=direct conflicts with TRUST_PROXY');
  }

  const secret = env.JWT_SECRET ?? '';
  const environment = env.AUTH_ENVIRONMENT ?? '';
  if (!secret && !environment) return null;
  if (!secret || !environment) throw new Error('JWT_SECRET and AUTH_ENVIRONMENT must both be set');
  if (!ENVIRONMENT.test(environment)) throw new Error('AUTH_ENVIRONMENT has an invalid format');
  const key = SECRET.test(secret) ? Buffer.from(secret, 'base64') : Buffer.alloc(0);
  if (key.length < 32) throw new Error('JWT_SECRET must be base64 of at least 32 random bytes');

  const mode = env.AUTH_COOKIE_MODE || 'same-site';
  if (mode !== 'cross-site' && mode !== 'same-site') {
    throw new Error('AUTH_COOKIE_MODE must be cross-site or same-site');
  }
  if (origins.length === 0) throw new Error('CORS_ORIGINS is required when authentication is on');
  const crossSite = mode === 'cross-site';
  const secureCookie = crossSite || origins.every((origin) => origin.startsWith('https://'));
  const production = env.NODE_ENV === 'production';
  if (production && !secureCookie) {
    throw new Error('Production requires https CORS_ORIGINS for a Secure cookie');
  }
  // U9: 사용자를 구분할 방법을 정하지 않은 운영 환경에서는 인증을 켜지 않는다.
  if (production && !ipSource) return null;

  return {
    environment,
    userKey: createSecretKey(key),
    platformKey: createSecretKey(createHmac('sha256', key).update('erp-platform').digest()),
    crossSite,
    secureCookie,
    origins,
    demoLogin: env.DEMO_LOGIN_ENABLED === 'true',
  };
}
