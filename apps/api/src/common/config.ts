export interface AppConfig {
  port: number;
  corsOrigins: string[];
  apiDocsEnabled: boolean;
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
