import { loadAuthConfig, type AuthConfig } from './auth/config.js';

export interface AppConfig {
  port: number;
  corsOrigins: string[];
  apiDocsEnabled: boolean;
  trustProxy: string[];
  rateLimitPerMinute: number;
  /** Strict-Transport-Security의 max-age(초). null이면 헤더를 붙이지 않는다. */
  hstsMaxAge: number | null;
  database: DatabaseConfig | null;
  /** null이면 인증 경로는 404다. */
  auth: AuthConfig | null;
}

export interface DatabaseConfig {
  url: string;
  ssl: boolean;
  poolSize: number;
  allowPublicKeyRetrieval: boolean;
}

function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0)
    throw new Error(`${name} must be a positive integer`);
  return parsed;
}

const PROXY_NAMES = ['loopback', 'linklocal', 'uniquelocal'];

// hop 수와 true는 받지 않는다. 직접 접속한 클라이언트가 X-Forwarded-For를 위조할 수 있다.
function proxyList(value: string | undefined): string[] {
  const entries = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries) {
    if (PROXY_NAMES.includes(entry)) continue;
    if (!/[.:]/.test(entry) || /\/0+$/.test(entry)) {
      throw new Error('TRUST_PROXY must list proxy addresses or CIDR ranges');
    }
  }
  return entries;
}

// 0은 브라우저에 저장된 정책을 지우는 값이라 허용한다.
function hstsMaxAge(value: string | undefined): number | null {
  if (!value) return null;
  if (!/^\d{1,9}$/.test(value)) throw new Error('HSTS_MAX_AGE must be a number of seconds');
  return Number(value);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const production = env.NODE_ENV === 'production';
  const corsOrigins = (env.CORS_ORIGINS ?? (production ? '' : 'http://localhost:5173'))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (corsOrigins.includes('*')) throw new Error('CORS_ORIGINS must list exact origins');
  const trustProxy = proxyList(env.TRUST_PROXY);

  return {
    port: positiveInt('PORT', env.PORT, 3000),
    corsOrigins,
    apiDocsEnabled: env.API_DOCS_ENABLED === 'true',
    trustProxy,
    rateLimitPerMinute: positiveInt('RATE_LIMIT_PER_MINUTE', env.RATE_LIMIT_PER_MINUTE, 30),
    hstsMaxAge: hstsMaxAge(env.HSTS_MAX_AGE),
    database: env.DATABASE_URL
      ? {
          url: env.DATABASE_URL,
          ssl: env.DATABASE_SSL === 'true',
          poolSize: positiveInt('DATABASE_POOL_SIZE', env.DATABASE_POOL_SIZE, 3),
          allowPublicKeyRetrieval: env.DATABASE_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
        }
      : null,
    auth: loadAuthConfig(env, corsOrigins, trustProxy),
  };
}
