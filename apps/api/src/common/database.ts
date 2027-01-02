import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import type { AppConfig, DatabaseConfig } from './config.js';

export const APP_CONFIG = Symbol('APP_CONFIG');

/** 트랜잭션 안팎에서 같은 repository 코드를 쓴다. */
export type Db = Prisma.TransactionClient;

function parseUrl(value: string): URL {
  try {
    return new URL(value);
  } catch {
    // Node의 Invalid URL 오류는 입력 원문(비밀번호 포함)을 출력한다. cause를 붙이지 않는다.
    throw new Error('DATABASE_URL 형식이 올바르지 않습니다.');
  }
}

/** 로그에 남길 원인 분류. 오류 메시지에는 계정과 주소가 있어 분류만 돌려준다. */
export function classifyDbError(error: unknown): 'AUTHENTICATION' | 'TLS' | 'NETWORK' | 'UNKNOWN' {
  const cause = (
    error as { meta?: { driverAdapterError?: { cause?: { kind?: string; cause?: unknown } } } }
  )?.meta?.driverAdapterError?.cause;
  const detail = `${cause?.kind ?? ''} ${String(cause?.cause ?? '')}`;
  if (/AuthenticationFailed|DatabaseAccessDenied|Access denied/i.test(detail)) {
    return 'AUTHENTICATION';
  }
  if (/certificate|\bTLS\b|\bSSL\b/i.test(detail)) return 'TLS';
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH/.test(detail)) {
    return 'NETWORK';
  }
  return 'UNKNOWN';
}

export function poolOptions(config: DatabaseConfig) {
  const url = parseUrl(config.url);
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.slice(1),
    ssl: config.ssl,
    connectionLimit: config.poolSize,
    // 초 단위. TiDB 공개 엔드포인트의 유휴 종료(340초)보다 짧게 둔다.
    idleTimeout: 300,
    // 기본값(풀 크기)이면 유휴 연결을 폐기하지 않는다.
    minimumIdle: 0,
    connectTimeout: 5_000,
    acquireTimeout: 5_000,
    allowPublicKeyRetrieval: config.allowPublicKeyRetrieval,
  };
}

export function createClient(options: ReturnType<typeof poolOptions>): PrismaClient {
  return new PrismaClient({ adapter: new PrismaMariaDb(options) });
}

@Injectable()
export class Database implements OnApplicationShutdown {
  private readonly client: PrismaClient | null;
  private readonly logger = new Logger(Database.name);

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = config.database ? createClient(poolOptions(config.database)) : null;
  }

  /** repository만 쓴다. */
  get prisma(): PrismaClient {
    if (!this.client) throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
    return this.client;
  }

  async isReachable(): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      this.logger.warn({ reason: classifyDbError(error) });
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client?.$disconnect();
  }
}
