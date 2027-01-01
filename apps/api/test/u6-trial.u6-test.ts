// U6: 시험 테이블에서 트랜잭션·동시성·외래키를 확인한다. erp_dev로만 실행하며 DDL은 하지 않는다.
// 쓰는 행은 실행마다 새 테넌트에 만들고, 테이블 삭제(cleanup-tables.sql)로 함께 없앤다.
// 절차: docs/architecture/10-verification-plan.md의 U6 실행 절차.
//   상태 확인만: -t state
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { loadConfig } from '../src/common/config.js';
import { createClient, poolOptions } from '../src/common/database.js';
import { assertDevAccount } from './db-account.js';

const config = loadConfig({ ...process.env, NODE_ENV: 'test' });
if (!config.database?.ssl) throw new Error('DATABASE_URL과 DATABASE_SSL=true가 필요합니다.');
assertDevAccount(config.database.url);
// 동시성 시나리오가 풀 대기로 직렬화되지 않게 동시 트랜잭션보다 크게 둔다.
const options = { ...poolOptions(config.database), connectionLimit: 12, acquireTimeout: 20_000 };

type Client = ReturnType<typeof createClient>;
type Tx = Parameters<Parameters<Client['$transaction']>[0]>[0];

let client: Client;
const run = randomUUID().slice(0, 8);

/** DB 오류 번호. Prisma의 raw 쿼리 오류에 담긴다. */
const errno = (error: unknown): string | undefined =>
  (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })?.meta
    ?.driverAdapterError?.cause?.originalCode;

// 드라이버 오류에는 계정과 주소가 섞일 수 있어 번호와 Prisma 코드만 남긴다.
const safe = (body: () => Promise<void>) => async () => {
  try {
    await body();
  } catch (error) {
    if ((error as { matcherResult?: unknown }).matcherResult) throw error;
    const code = (error as { code?: string }).code ?? (error as Error).name;
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`DB 오류 errno=${errno(error) ?? '-'} code=${code}`);
  }
};

const transaction = <T>(work: (tx: Tx) => Promise<T>) =>
  client.$transaction(work, { maxWait: 20_000, timeout: 30_000 });

const addItem = (db: Client | Tx, tenant: string, code: string, id: string = randomUUID()) =>
  db.$executeRaw`INSERT INTO u6_trial_item (tenant_id, id, code, name)
    VALUES (${tenant}, ${id}, ${code}, ${code})`;

const countItems = async (db: Client | Tx, tenant: string) => {
  const [row] = await db.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*) AS n FROM u6_trial_item WHERE tenant_id = ${tenant}`;
  return Number(row?.n);
};

const newItem = async (tenant: string, label: string) => {
  const id = randomUUID();
  await addItem(client, tenant, `TEST-${run}-${label}`, id);
  return id;
};

const failsWith = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return errno(error);
  }
  return 'no error';
};

beforeAll(() => {
  client = createClient(options);
});

afterAll(async () => {
  await client?.$disconnect();
});

describe('state: 상태(읽기 전용)', () => {
  it(
    '테이블, 이력, 행 수',
    safe(async () => {
      const tables = await client.$queryRaw<{ name: string }[]>`
        SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = DATABASE() ORDER BY table_name`;
      const names = tables.map((table) => table.name);
      const history = names.includes('_prisma_migrations')
        ? await client.$queryRaw<unknown[]>`
            SELECT migration_name, finished_at, rolled_back_at, applied_steps_count,
              LEFT(logs, 600) AS logs
            FROM _prisma_migrations ORDER BY started_at`
        : [];
      const rows: Record<string, number> = {};
      // 이름이 고정된 시험 테이블만 센다.
      for (const name of names.filter((n) => /^u6_trial_[a-z]+$/.test(n))) {
        const [row] = await client.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT COUNT(*) AS n FROM ${name}`,
        );
        rows[name] = Number(row?.n);
      }
      // 이력의 applied_steps_count는 BigInt로 온다.
      const text = (_: string, value: unknown) =>
        typeof value === 'bigint' ? Number(value) : value;
      const columns = await client.$queryRaw<{ name: string }[]>`
        SELECT CONCAT(table_name, '.', column_name) AS name FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name LIKE 'u6\_trial\_%'
        ORDER BY table_name, ordinal_position`;
      const indexes = await client.$queryRaw<{ name: string }[]>`
        SELECT DISTINCT CONCAT(table_name, '.', index_name) AS name
        FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name LIKE 'u6\_trial\_%'
        ORDER BY name`;
      const schema = {
        columns: columns.map((c) => c.name).join(' '),
        indexes: indexes.map((i) => i.name).join(' '),
      };
      console.log(JSON.stringify({ tables: names, history, rows, ...schema }, text, 2));
    }),
  );
});

describe('서버 설정과 스키마', () => {
  it(
    '외래키 검사와 비관적 트랜잭션이 켜져 있다',
    safe(async () => {
      const [row] = await client.$queryRaw<Record<string, unknown>[]>`
        SELECT @@foreign_key_checks AS checks, @@tidb_enable_foreign_key AS enabled,
          @@tidb_txn_mode AS mode, @@transaction_isolation AS isolation`;
      expect(String(row?.checks)).toMatch(/^(1|ON|true)$/i);
      expect(String(row?.enabled)).toMatch(/^(1|ON|true)$/i);
      expect(row?.mode).toBe('pessimistic');
      expect(row?.isolation).toBe('REPEATABLE-READ');
    }),
  );

  it(
    '콜레이션은 utf8mb4_bin, 외래키는 RESTRICT다',
    safe(async () => {
      const tables = await client.$queryRaw<{ collation: string }[]>`
        SELECT table_collation AS collation FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_name LIKE 'u6\\_trial\\_%'`;
      expect(tables.map((t) => t.collation)).toEqual(Array(3).fill('utf8mb4_bin'));
      const keys = await client.$queryRaw<{ onDelete: string; onUpdate: string }[]>`
        SELECT delete_rule AS onDelete, update_rule AS onUpdate
        FROM information_schema.referential_constraints
        WHERE constraint_schema = DATABASE() AND table_name LIKE 'u6\\_trial\\_%'`;
      expect(keys).toEqual(Array(2).fill({ onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }));
    }),
  );
});

describe('트랜잭션', () => {
  it(
    '커밋 전에는 다른 연결에서 보이지 않고 커밋 후에 보인다',
    safe(async () => {
      const tenant = randomUUID();
      await transaction(async (tx) => {
        await addItem(tx, tenant, `TEST-${run}-commit`);
        expect(await countItems(tx, tenant)).toBe(1);
        expect(await countItems(client, tenant)).toBe(0);
      });
      expect(await countItems(client, tenant)).toBe(1);
    }),
  );

  it(
    '중간 예외가 나면 앞서 넣은 행이 남지 않는다',
    safe(async () => {
      const tenant = randomUUID();
      const work = transaction(async (tx) => {
        await addItem(tx, tenant, `TEST-${run}-throw`);
        throw new Error('intended');
      });
      await expect(work).rejects.toThrow('intended');
      expect(await countItems(client, tenant)).toBe(0);
    }),
  );

  it(
    '외래키 위반이 나면 앞서 넣은 행이 남지 않는다',
    safe(async () => {
      const tenant = randomUUID();
      const work = transaction(async (tx) => {
        await addItem(tx, tenant, `TEST-${run}-fk`);
        await tx.$executeRaw`INSERT INTO u6_trial_line (tenant_id, id, item_id, qty)
          VALUES (${tenant}, ${randomUUID()}, ${randomUUID()}, 1)`;
      });
      expect(await failsWith(work)).toBe('1452');
      expect(await countItems(client, tenant)).toBe(0);
    }),
  );
});

describe('외래키와 유일 제약', () => {
  it(
    '다른 테넌트의 행은 참조할 수 없다',
    safe(async () => {
      const owner = randomUUID();
      const other = randomUUID();
      const item = await newItem(owner, 'scope');
      const line = client.$executeRaw`INSERT INTO u6_trial_line (tenant_id, id, item_id, qty)
        VALUES (${other}, ${randomUUID()}, ${item}, 1)`;
      expect(await failsWith(line)).toBe('1452');
    }),
  );

  it(
    '참조 중인 행은 삭제하거나 키를 바꿀 수 없다',
    safe(async () => {
      const tenant = randomUUID();
      const item = await newItem(tenant, 'restrict');
      const qty = '1234567890123.456789';
      await client.$executeRaw`INSERT INTO u6_trial_line (tenant_id, id, item_id, qty)
        VALUES (${tenant}, ${randomUUID()}, ${item}, ${qty})`;
      const remove = client.$executeRaw`
        DELETE FROM u6_trial_item WHERE tenant_id = ${tenant} AND id = ${item}`;
      expect(await failsWith(remove)).toBe('1451');
      const rename = client.$executeRaw`
        UPDATE u6_trial_item SET id = ${randomUUID()} WHERE tenant_id = ${tenant} AND id = ${item}`;
      expect(await failsWith(rename)).toBe('1451');
      const [row] = await client.$queryRaw<{ qty: { toString(): string } }[]>`
        SELECT qty FROM u6_trial_line WHERE tenant_id = ${tenant}`;
      expect(row?.qty.toString()).toBe(qty);
    }),
  );

  it(
    '같은 코드의 동시 삽입은 1건만 성공하고, 범위나 대소문자가 다르면 성공한다',
    safe(async () => {
      const tenant = randomUUID();
      const code = `TEST-${run}-same`;
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () => addItem(client, tenant, code)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const errors = results.flatMap((r) => (r.status === 'rejected' ? [errno(r.reason)] : []));
      expect(errors).toEqual(Array(4).fill('1062'));
      await addItem(client, randomUUID(), code);
      await addItem(client, tenant, code.toLowerCase());
    }),
  );
});

describe('동시성', () => {
  const lock = (tx: Tx, tenant: string, item: string) =>
    tx.$queryRaw<{ qty: { toString(): string } }[]>`
      SELECT qty FROM u6_trial_balance WHERE tenant_id = ${tenant} AND item_id = ${item} FOR UPDATE`;
  const take = (tx: Tx, tenant: string, item: string) =>
    tx.$executeRaw`UPDATE u6_trial_balance SET qty = qty - 1
      WHERE tenant_id = ${tenant} AND item_id = ${item}`;
  const balance = async (tenant: string, label: string, qty: number) => {
    const item = await newItem(tenant, label);
    await client.$executeRaw`INSERT INTO u6_trial_balance (tenant_id, item_id, qty)
      VALUES (${tenant}, ${item}, ${qty})`;
    return item;
  };
  const quantity = async (tenant: string, item: string) => {
    const [row] = await client.$queryRaw<{ qty: { toString(): string } }[]>`
      SELECT qty FROM u6_trial_balance WHERE tenant_id = ${tenant} AND item_id = ${item}`;
    return row?.qty.toString();
  };

  it(
    '재고 5에 10건이 동시에 차감하면 5건만 성공한다',
    safe(async () => {
      const tenant = randomUUID();
      const item = await balance(tenant, 'deduct', 5);
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          transaction(async (tx) => {
            const [row] = await lock(tx, tenant, item);
            if (Number(row?.qty.toString()) < 1) return false;
            await take(tx, tenant, item);
            return true;
          }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(5);
      expect(await quantity(tenant, item)).toBe('0');
    }),
  );

  it(
    '반대 순서의 잠금은 교착 오류가 되고 트랜잭션 전체를 재시도하면 성공한다',
    safe(async () => {
      const tenant = randomUUID();
      const first = await balance(tenant, 'lock-a', 10);
      const second = await balance(tenant, 'lock-b', 10);
      // 두 트랜잭션이 각자 첫 행을 잠근 뒤에 다음 행으로 간다.
      let arrived = 0;
      let open: () => void = () => {};
      const both = new Promise<void>((resolve) => (open = resolve));
      const errors: (string | undefined)[] = [];

      const move = async (from: string, to: string) => {
        for (let attempt = 1; ; attempt += 1) {
          try {
            return await transaction(async (tx) => {
              await lock(tx, tenant, from);
              if (attempt === 1) {
                if ((arrived += 1) === 2) open();
                await both;
              }
              await lock(tx, tenant, to);
              await take(tx, tenant, from);
              await take(tx, tenant, to);
            });
          } catch (error) {
            errors.push(errno(error));
            open();
            if (errno(error) !== '1213' || attempt >= 3) throw error;
          }
        }
      };
      await Promise.all([move(first, second), move(second, first)]);
      expect(errors).toEqual(['1213']);
      expect(await quantity(tenant, first)).toBe('8');
      expect(await quantity(tenant, second)).toBe('8');
    }),
  );
});
