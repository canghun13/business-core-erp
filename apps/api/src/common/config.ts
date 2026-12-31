export interface AppConfig {
  port: number;
  corsOrigins: string[];
  apiDocsEnabled: boolean;
  trustProxy: string[];
  rateLimitPerMinute: number;
  /** 임시 프록시 진단의 실행 ID. 없으면 꺼짐. */
  proxyDiagnosticsRunId: string | null;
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

// 비밀값이 아니라 확인 요청을 고르는 표시다. 오류에 입력 원문을 담지 않는다.
function runId(value: string | undefined): string | null {
  if (!value) return null;
  if (!/^[A-Za-z0-9-]{8,64}$/.test(value)) {
    throw new Error('PROXY_DIAGNOSTICS must be 8-64 letters, digits or hyphens');
  }
  return value;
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
    proxyDiagnosticsRunId: runId(env.PROXY_DIAGNOSTICS),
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
