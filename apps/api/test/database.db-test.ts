// 공용 TiDB에 접속하는 읽기 전용 검증. 데이터·스키마·권한을 바꾸지 않으며 `npm run test:db`로만 실행한다.
// 출력에 접속 정보가 섞이지 않도록 드라이버 오류는 코드만 남긴다.
import { existsSync, readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/common/config.js';
import { createClient, poolOptions } from '../src/common/database.js';
import { assertDevAccount } from './db-account.js';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const fileEnv = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const config = loadConfig({ ...fileEnv, ...process.env, NODE_ENV: 'test' });
if (!config.database) throw new Error('DATABASE_URL이 필요합니다.');
const database = config.database;
assertDevAccount(database.url);
const options = poolOptions(database);

type Client = ReturnType<typeof createClient>;

async function sanitized<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    // 원본 오류를 cause로 붙이면 접속 정보가 출력될 수 있어 코드만 남긴다.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`DB 오류 코드:${(error as { code?: string }).code ?? '알 수 없음'}`);
  }
}

const select = (client: Client, sql: string) =>
  sanitized(client.$queryRawUnsafe<Record<string, unknown>[]>(sql));

async function connects(overrides: Partial<typeof options>): Promise<boolean> {
  const client = createClient({ ...options, ...overrides });
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  } finally {
    await client.$disconnect();
  }
}

// 드라이버는 disconnect 직후가 아니라 잠시 뒤에 소켓을 닫는다.
const settle = () => new Promise((resolve) => setTimeout(resolve, 1000));

const openSockets = () =>
  process.getActiveResourcesInfo().filter((name) => name === 'TCPSocketWrap').length;

describe('TiDB 연결(읽기 전용)', () => {
  let client: Client;

  beforeAll(() => {
    client = createClient(options);
  });

  afterAll(async () => {
    await client.$disconnect();
  });

  it('TLS 1.2 이상으로 암호화된 세션이다', async () => {
    expect(database.ssl).toBe(true);
    const rows = await select(client, "SHOW SESSION STATUS LIKE 'Ssl_version'");
    expect(rows[0]?.Value).toMatch(/^TLSv1\.[23]$/);
  });

  it('신뢰하지 않는 CA의 인증서를 거부한다', async () => {
    await expect(connects({ ssl: { ca: rootCertificates[0] } as never })).resolves.toBe(false);
  });

  it('인증서의 이름과 다른 주소를 거부한다', async () => {
    const { address } = await lookup(options.host);
    await expect(connects({ host: address })).resolves.toBe(false);
  });

  it('TiDB 8.5 이상이다', async () => {
    const [row] = await select(client, 'SELECT VERSION() AS version');
    const match = /TiDB-v(\d+)\.(\d+)/.exec(String(row?.version));
    expect(match).not.toBeNull();
    expect(Number(match?.[1]) * 100 + Number(match?.[2])).toBeGreaterThanOrEqual(805);
  });

  it('설정한 논리 DB에 접근한다', async () => {
    const [row] = await select(client, 'SELECT DATABASE() AS name');
    expect(row?.name).toBe(options.database);
  });

  // 권한은 조회만 한다. 런타임 계정에 DDL·관리 권한이 있으면 분리 미충족을 경고한다.
  it('런타임 계정의 권한을 조회한다', async () => {
    const rows = await select(client, 'SHOW GRANTS');
    expect(rows.length).toBeGreaterThan(0);
    const privileges = rows.map((row) => String(Object.values(row)[0]).split(' ON ')[0]).join(',');
    const excessive = ['ALL PRIVILEGES', 'SUPER', 'CREATE USER', 'CREATE', 'DROP', 'ALTER'].filter(
      (name) => new RegExp(`(GRANT |,)${name}(,|$)`).test(privileges),
    );
    if (excessive.length > 0) {
      console.warn(`계정 분리 미충족: 런타임 계정 권한에 ${excessive.join(', ')} 포함`);
    }
  });

  it('Prisma raw 쿼리의 바인딩과 타입이 보존된다', async () => {
    const code = "a'b\\c 한글";
    const [row] = await sanitized(
      client.$queryRaw<
        { text: string; amount: { toString(): string }; at: Date }[]
      >`SELECT ${code} AS text, CAST('1234567890123.456789' AS DECIMAL(19,6)) AS amount,
          CAST('2026-01-02 03:04:05' AS DATETIME) AS at`,
    );
    expect(row?.text).toBe(code);
    expect(row?.amount.toString()).toBe('1234567890123.456789');
    expect(row?.at.toISOString()).toBe('2026-01-02T03:04:05.000Z');
  });

  it('SQL 오류는 Prisma 오류 코드로 전달된다', async () => {
    await expect(select(client, 'SELECT 1 FROM no_such_table_for_check')).rejects.toThrow('P2010');
  });

  it('연결을 종료하면 소켓이 남지 않는다', async () => {
    await client.$disconnect();
    await settle();
    const before = openSockets();
    const temporary = createClient(options);
    await select(temporary, 'SELECT 1');
    expect(openSockets()).toBeGreaterThan(before);
    await temporary.$disconnect();
    await settle();
    expect(openSockets()).toBe(before);
  });
});

describe('health/ready와 오류 처리', () => {
  async function ready(url: string) {
    const app = await createApp({ ...config, database: { ...database, url } });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      const response = await app.inject({ method: 'GET', url: '/health/ready' });
      return { status: response.statusCode, body: response.body };
    } finally {
      await app.close();
    }
  }

  it('정상 설정이면 200이다', async () => {
    expect((await ready(database.url)).status).toBe(200);
  });

  it('인증에 실패하면 접속 정보 없이 503이다', async () => {
    // 실제 계정의 실패 횟수를 늘리지 않도록 없는 사용자를 쓴다. TiDB Cloud의 접두어는 유지한다.
    const url = new URL(database.url);
    const [prefix] = decodeURIComponent(url.username).split('.');
    url.username = `${prefix}.no_such_user`;
    const { status, body } = await ready(url.href);
    expect(status).toBe(503);
    const leaked = [prefix as string, url.hostname, 'no_such_user'].some((v) => body.includes(v));
    expect(leaked).toBe(false);
  });

  it('연결할 수 없으면 제한 시간 안에 503이다', async () => {
    const url = new URL(database.url);
    url.hostname = '127.0.0.1';
    url.port = '1';
    const started = Date.now();
    expect((await ready(url.href)).status).toBe(503);
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
