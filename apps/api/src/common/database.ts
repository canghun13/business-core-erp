import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client.js';
import type { AppConfig, DatabaseConfig } from './config.js';

export const APP_CONFIG = Symbol('APP_CONFIG');

export function poolOptions(config: DatabaseConfig) {
  const url = new URL(config.url);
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

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = config.database ? createClient(poolOptions(config.database)) : null;
  }

  async isReachable(): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client?.$disconnect();
  }
}
