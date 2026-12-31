export interface AppConfig {
  port: number;
  corsOrigins: string[];
  apiDocsEnabled: boolean;
  trustProxy: string[];
  rateLimitPerMinute: number;
  database: DatabaseConfig | null;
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const production = env.NODE_ENV === 'production';
  const corsOrigins = (env.CORS_ORIGINS ?? (production ? '' : 'http://localhost:5173'))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (corsOrigins.includes('*')) throw new Error('CORS_ORIGINS must list exact origins');

  return {
    port: positiveInt('PORT', env.PORT, 3000),
    corsOrigins,
    apiDocsEnabled: env.API_DOCS_ENABLED === 'true',
    trustProxy: proxyList(env.TRUST_PROXY),
    rateLimitPerMinute: positiveInt('RATE_LIMIT_PER_MINUTE', env.RATE_LIMIT_PER_MINUTE, 30),
    database: env.DATABASE_URL
      ? {
          url: env.DATABASE_URL,
          ssl: env.DATABASE_SSL === 'true',
          poolSize: positiveInt('DATABASE_POOL_SIZE', env.DATABASE_POOL_SIZE, 3),
          allowPublicKeyRetrieval: env.DATABASE_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
        }
      : null,
  };
}
