// V2: Prisma 모델 API와 TiDB. erp_dev로만 실행하며 DDL은 하지 않는다.
// 행은 실행마다 새 테넌트에 수십 건 이내로 만들고, 테이블 삭제(cleanup-tables.sql)로 함께 없앤다.
// 트랜잭션 가시성·FOR UPDATE·동시 삽입은 U6에서 확인해 다시 하지 않는다.
//   상태 확인만: -t state
import { randomUUID } from 'node:crypto';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { loadConfig } from '../../src/common/config.js';
import { poolOptions } from '../../src/common/database.js';
import { assertDevAccount } from '../db-account.js';
import { Prisma, PrismaClient } from './generated/client.js';

const config = loadConfig({ ...process.env, NODE_ENV: 'test' });
if (!config.database?.ssl) throw new Error('DATABASE_URL과 DATABASE_SSL=true가 필요합니다.');
assertDevAccount(config.database.url);
const options = { ...poolOptions(config.database), connectionLimit: 6, acquireTimeout: 20_000 };

const TABLES = ['test_balance', 'test_item', 'test_line', 'test_warehouse'];
const run = randomUUID().slice(0, 8);
let client: PrismaClient;

beforeAll(() => {
  client = new PrismaClient({ adapter: new PrismaMariaDb(options) });
});

afterAll(async () => {
  await client?.$disconnect();
});

// 드라이버 오류에는 계정과 주소가 섞일 수 있어 코드와 분류만 남긴다.
const codeOf = (error: unknown) => {
  const { code, name, meta } = error as {
    code?: string;
    name?: string;
    meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
  };
  return `${code ?? name} errno=${meta?.driverAdapterError?.cause?.originalCode ?? '-'}`;
};

const safe = (body: () => Promise<void>) => async () => {
  try {
    await body();
  } catch (error) {
    if ((error as { matcherResult?: unknown }).matcherResult) throw error;
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`DB 오류 ${codeOf(error)}`);
  }
};

const prismaCode = async (work: PromiseLike<unknown>) => {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return codeOf(error);
    return error.code;
  }
  return 'no error';
};

const newItem = (tenantId: string, label: string) =>
  client.item.create({ data: { tenantId, code: `TEST-${run}-${label}`, name: label } });

const newWarehouse = (tenantId: string, label: string) =>
  client.warehouse.create({ data: { tenantId, code: `TEST-${run}-${label}` } });

const byId = (tenantId: string, id: string) => ({ tenantId_id: { tenantId, id } });

describe('state: 상태(읽기 전용)', () => {
  it(
    '테이블, 이력, 행 수',
    safe(async () => {
      const tables = await client.$queryRaw<{ name: string; collation: string }[]>`
        SELECT table_name AS name, table_collation AS collation FROM information_schema.tables
        WHERE table_schema = DATABASE() ORDER BY table_name`;
      const names = tables.map((t) => t.name);
      const history = names.includes('_prisma_migrations')
        ? await client.$queryRaw<unknown[]>`
            SELECT migration_name, finished_at, rolled_back_at, LEFT(logs, 600) AS logs
            FROM _prisma_migrations ORDER BY started_at`
        : [];
      const rows: Record<string, number> = {};
      for (const name of names.filter((n) => TABLES.includes(n))) {
        const [row] = await client.$queryRawUnsafe<{ n: bigint }[]>(
          `SELECT COUNT(*) AS n FROM ${name}`,
        );
        rows[name] = Number(row?.n);
      }
      console.log(JSON.stringify({ tables, history, rows }, null, 2));
    }),
  );
});

describe('생성 SQL의 적용 결과', () => {
  it(
    '콜레이션은 utf8mb4_bin, 외래키 3개는 RESTRICT, memo 열과 인덱스가 있다',
    safe(async () => {
      const tables = await client.$queryRaw<{ name: string; collation: string }[]>`
        SELECT table_name AS name, table_collation AS collation FROM information_schema.tables
        WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations' ORDER BY table_name`;
      expect(tables).toEqual(TABLES.map((name) => ({ name, collation: 'utf8mb4_bin' })));
      const keys = await client.$queryRaw<{ onDelete: string; onUpdate: string }[]>`
        SELECT delete_rule AS onDelete, update_rule AS onUpdate
        FROM information_schema.referential_constraints WHERE constraint_schema = DATABASE()`;
      expect(keys).toEqual(Array(3).fill({ onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }));
      const [index] = await client.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(*) AS n FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND index_name = 'test_line_tenant_id_memo_idx'`;
      expect(Number(index?.n)).toBe(2);
    }),
  );
});

describe('모델 CRUD와 uuid(7)', () => {
  it(
    'id는 UUIDv7이고 생성 순서대로 커진다',
    safe(async () => {
      const tenantId = randomUUID();
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        ids.push((await newItem(tenantId, `uuid-${i}`)).id);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      for (const id of ids) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      }
      const sorted = await client.item.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
        take: 10,
      });
      expect(sorted.map((item) => item.id)).toEqual(ids);
    }),
  );

  it(
    '조회, 수정, upsert, 개수, 삭제',
    safe(async () => {
      const tenantId = randomUUID();
      await client.item.createMany({
        data: ['a', 'b'].map((label) => ({
          tenantId,
          code: `TEST-${run}-${label}`,
          name: label,
        })),
      });
      const where = { tenantId_code: { tenantId, code: `TEST-${run}-a` } };
      const item = await client.item.findUniqueOrThrow({ where });
      await client.item.update({ where: byId(tenantId, item.id), data: { name: 'changed' } });
      const upsert = (name: string) =>
        client.item.upsert({
          where: { tenantId_code: { tenantId, code: `TEST-${run}-c` } },
          create: { tenantId, code: `TEST-${run}-c`, name },
          update: { name },
        });
      expect((await upsert('first')).id).toBe((await upsert('second')).id);
      const changed = await client.item.updateMany({
        where: { tenantId, id: item.id, version: 0 },
        data: { version: { increment: 1 } },
      });
      const stale = await client.item.updateMany({
        where: { tenantId, id: item.id, version: 0 },
        data: { version: { increment: 1 } },
      });
      expect([changed.count, stale.count]).toEqual([1, 0]);
      expect((await client.item.findUniqueOrThrow({ where })).name).toBe('changed');
      await client.item.delete({ where: byId(tenantId, item.id) });
      expect(await client.item.count({ where: { tenantId } })).toBe(2);
      expect((await client.item.deleteMany({ where: { tenantId } })).count).toBe(2);
    }),
  );
});

// 첫 시험은 모델 increment·decrement의 정밀도 손실 때문에 실패한다(ADR-0014로 금지). 한계의 기록으로
// 기대값을 바꾸지 않고 남긴다.
describe('DECIMAL', () => {
  it(
    '자릿수를 잃지 않고 저장, 증감, 합계를 낸다',
    safe(async () => {
      const tenantId = randomUUID();
      const item = await newItem(tenantId, 'decimal');
      const where = { tenantId_itemId: { tenantId, itemId: item.id } };
      const big = '1234567890123.456789';
      await client.balance.create({ data: { tenantId, itemId: item.id, qty: big } });
      const stored = await client.balance.findUniqueOrThrow({ where });
      expect(stored.qty).toBeInstanceOf(Prisma.Decimal);
      expect(stored.qty.toFixed(6)).toBe(big);
      await client.balance.update({
        where,
        data: { qty: { decrement: new Prisma.Decimal('0.000001') } },
      });
      await client.balance.update({ where, data: { qty: { increment: '-1234567890123' } } });
      expect((await client.balance.findUniqueOrThrow({ where })).qty.toFixed(6)).toBe('0.456788');
      for (const qty of ['0.1', '0.2']) {
        await client.line.create({ data: { tenantId, itemId: item.id, qty } });
      }
      const sum = await client.line.aggregate({ where: { tenantId }, _sum: { qty: true } });
      expect(sum._sum.qty?.toString()).toBe('0.3');
    }),
  );

  it(
    '소수 7자리는 반올림하고 정수부 초과는 거부한다',
    safe(async () => {
      const tenantId = randomUUID();
      const item = await newItem(tenantId, 'scale');
      const line = await client.line.create({
        data: { tenantId, itemId: item.id, qty: '0.0000005' },
      });
      const stored = await client.line.findUniqueOrThrow({ where: byId(tenantId, line.id) });
      expect(stored.qty.toFixed(6)).toBe('0.000001');
      const over = client.line.create({
        data: { tenantId, itemId: item.id, qty: '10000000000000' },
      });
      expect(await prismaCode(over)).toBe('P2020');
    }),
  );
});

// 실패 원인과 대안 확인. 위 DECIMAL 시험의 기대값은 바꾸지 않는다. `-t dec` 로만 실행한다.
// 기대값은 모두 Prisma.Decimal로 계산하고 문자열로 비교한다. number로 바꾸지 않는다.
describe('DECIMAL 원인과 대안 [dec]', () => {
  const D = Prisma.Decimal;
  const big = '1234567890123.456789';
  const small = '0.000001';
  const large = '1234567890123';
  const exact = new D(big).minus(small).minus(large).toFixed(6); // 0.456788

  const balance = async (label: string, qty: string) => {
    const tenantId = randomUUID();
    const item = await newItem(tenantId, label);
    await client.balance.create({ data: { tenantId, itemId: item.id, qty } });
    const where = { tenantId_itemId: { tenantId, itemId: item.id } };
    const read = async () => (await client.balance.findUniqueOrThrow({ where })).qty.toFixed(6);
    return { tenantId, itemId: item.id, where, read };
  };
  type Row = Awaited<ReturnType<typeof balance>>;
  type Tx = Prisma.TransactionClient;

  /** 행을 잠그고 Decimal로 계산해 값을 넣는다. 결과가 음수면 바꾸지 않는다. */
  const lockAndSet = (row: Row, delta: string) =>
    client.$transaction(
      async (tx: Tx) => {
        const [locked] = await tx.$queryRaw<{ qty: Prisma.Decimal }[]>`
          SELECT qty FROM test_balance
          WHERE tenant_id = ${row.tenantId} AND item_id = ${row.itemId} FOR UPDATE`;
        const next = new D(locked!.qty).plus(delta);
        if (next.isNegative()) return false;
        await tx.balance.update({ where: row.where, data: { qty: next } });
        return true;
      },
      { maxWait: 20_000, timeout: 30_000 },
    );

  /** 매개변수를 DECIMAL로 바꾼 한 문장. 음수가 되는 갱신은 조건으로 막는다. */
  const castUpdate = async (row: Row, delta: string) =>
    (await client.$executeRaw`UPDATE test_balance
      SET qty = qty + CAST(${delta} AS DECIMAL(19,6))
      WHERE tenant_id = ${row.tenantId} AND item_id = ${row.itemId}
        AND qty + CAST(${delta} AS DECIMAL(19,6)) >= 0`) === 1;

  it(
    '원인: 문자열 매개변수 연산과 CAST한 연산을 단계별로 비교한다',
    safe(async () => {
      const row = await balance('cause', big);
      const step1 = new D(big).minus(small).toFixed(6);
      const [sql] = await client.$queryRaw<Record<string, string>[]>`
        SELECT CAST(qty - ${small} AS CHAR) AS bareStep1,
          CAST(qty - CAST(${small} AS DECIMAL(19,6)) AS CHAR) AS castStep1,
          CAST(CAST(${step1} AS DECIMAL(19,6)) + ${`-${large}`} AS CHAR) AS bareStep2,
          CAST(CAST(${step1} AS DECIMAL(19,6)) + CAST(${`-${large}`} AS DECIMAL(19,6)) AS CHAR)
            AS castStep2
        FROM test_balance WHERE tenant_id = ${row.tenantId} AND item_id = ${row.itemId}`;
      await client.balance.update({ where: row.where, data: { qty: { decrement: small } } });
      const modelStep1 = await row.read();
      await client.balance.update({
        where: row.where,
        data: { qty: { increment: new D(`-${large}`) } },
      });
      const modelStep2 = await row.read();
      console.log(JSON.stringify({ step1, exact, ...sql, modelStep1, modelStep2 }));
      expect(new D(sql!.castStep1!).toFixed(6)).toBe(step1);
      expect(new D(sql!.castStep2!).toFixed(6)).toBe(exact);
    }),
  );

  it(
    '대안: 잠금 후 set과 CAST 갱신은 큰 값, 작은 값, 한계값에서 정확하다',
    safe(async () => {
      const max = '9999999999999.999999';
      const cases: [string, string[]][] = [
        [big, [`-${small}`, `-${large}`]],
        ['0.100000', ['0.2', '-0.3']],
        [max, [`-${small}`, small, '-9999999999999.999998']],
      ];
      for (const [name, apply] of [
        ['lockAndSet', lockAndSet],
        ['castUpdate', castUpdate],
      ] as const) {
        for (const [start, deltas] of cases) {
          const row = await balance(`${name}-${start.slice(0, 5)}`, start);
          expect(await row.read()).toBe(new D(start).toFixed(6));
          let expected = new D(start);
          for (const delta of deltas) {
            expect(await apply(row, delta)).toBe(true);
            expected = expected.plus(delta);
            expect(await row.read()).toBe(expected.toFixed(6));
          }
        }
      }
    }),
  );

  it(
    '대안: 동시 차감 10건 중 5건만 성공하고, 순차 10건의 시간을 잰다',
    safe(async () => {
      const unit = '0.000001';
      for (const [name, apply] of [
        ['lockAndSet', lockAndSet],
        ['castUpdate', castUpdate],
      ] as const) {
        const limited = await balance(`${name}-limit`, '1234567890.000005');
        // 5단위를 넘게 빼지 못하도록 먼저 바닥까지 내린다.
        await client.balance.update({ where: limited.where, data: { qty: '0.000005' } });
        const startConcurrent = performance.now();
        const results = await Promise.all(
          Array.from({ length: 10 }, () => apply(limited, `-${unit}`)),
        );
        const concurrentMs = Math.round(performance.now() - startConcurrent);
        expect(results.filter(Boolean)).toHaveLength(5);
        expect(await limited.read()).toBe('0.000000');

        const serial = await balance(`${name}-serial`, big);
        const startSerial = performance.now();
        for (let i = 0; i < 10; i += 1) await apply(serial, `-${unit}`);
        const serialMs = Math.round(performance.now() - startSerial);
        expect(await serial.read()).toBe(new D(big).minus('0.000010').toFixed(6));
        console.log(JSON.stringify({ name, concurrent10Ms: concurrentMs, serial10Ms: serialMs }));
      }
    }),
  );

  it(
    '비교: 모델 조건의 결과(관찰)와 CAST 조건의 정확성',
    safe(async () => {
      const row = await balance('compare', big);
      const below = new D(big).minus(small).toFixed(6);
      const above = new D(big).plus(small).toFixed(6);
      const model = (qty: Prisma.DecimalFilter) =>
        client.balance.count({ where: { tenantId: row.tenantId, qty } });
      const cast = async (op: 'eq' | 'gte' | 'lt', value: string) => {
        const condition = {
          eq: Prisma.sql`qty = CAST(${value} AS DECIMAL(19,6))`,
          gte: Prisma.sql`qty >= CAST(${value} AS DECIMAL(19,6))`,
          lt: Prisma.sql`qty < CAST(${value} AS DECIMAL(19,6))`,
        }[op];
        const [found] = await client.$queryRaw<{ n: bigint }[]>(Prisma.sql`
          SELECT COUNT(*) AS n FROM test_balance
          WHERE tenant_id = ${row.tenantId} AND ${condition}`);
        return String(found!.n);
      };
      console.log(
        JSON.stringify({
          exactAnswers: { eqStored: 1, eqBelow: 0, gteAbove: 0, ltAbove: 1, inBelow: 0 },
          model: {
            eqStored: await model({ equals: big }),
            eqBelow: await model({ equals: below }),
            gteAbove: await model({ gte: above }),
            ltAbove: await model({ lt: above }),
            inBelow: await model({ in: [below] }),
          },
        }),
      );
      expect([
        await cast('eq', big),
        await cast('eq', below),
        await cast('gte', above),
        await cast('lt', above),
      ]).toEqual(['1', '0', '0', '1']);
    }),
  );

  it(
    '합계: 서버의 SUM은 Decimal로 정확하고, having 조건의 결과를 본다',
    safe(async () => {
      const row = await balance('sum', '0');
      const { tenantId, itemId } = row;
      const values = [big, small, small, '0.1', '0.2'];
      for (const qty of values) await client.line.create({ data: { tenantId, itemId, qty } });
      const expected = values.reduce((sum, value) => sum.plus(value), new D(0));
      const result = await client.line.aggregate({ where: { tenantId }, _sum: { qty: true } });
      expect(result._sum.qty).toBeInstanceOf(D);
      expect(result._sum.qty?.toFixed(6)).toBe(expected.toFixed(6));
      const groups = await client.line.groupBy({
        by: ['itemId'],
        where: { tenantId },
        _sum: { qty: true },
        having: { qty: { _sum: { gte: expected.plus(small).toFixed(6) } } },
        orderBy: { itemId: 'asc' },
        take: 10,
      });
      console.log(JSON.stringify({ sum: expected.toFixed(6), havingAboveSum: groups.length }));
    }),
  );
});

describe('선택 복합 외래키', () => {
  it(
    'warehouse는 비울 수 있고, 값이 있으면 같은 테넌트여야 한다',
    safe(async () => {
      const tenantId = randomUUID();
      const other = randomUUID();
      const item = await newItem(tenantId, 'optional');
      const mine = await newWarehouse(tenantId, 'mine');
      const theirs = await newWarehouse(other, 'theirs');
      const data = { tenantId, itemId: item.id, qty: 1 };
      const line = await client.line.create({ data });
      expect(line.warehouseId).toBeNull();
      const where = byId(tenantId, line.id);
      const set = (warehouseId: string | null) =>
        client.line.update({ where, data: { warehouseId }, include: { warehouse: true } });
      expect((await set(mine.id)).warehouse?.code).toBe(mine.code);
      expect(await prismaCode(set(theirs.id))).toBe('P2003');
      expect(await prismaCode(set(randomUUID()))).toBe('P2003');
      expect(await prismaCode(client.warehouse.delete({ where: byId(tenantId, mine.id) }))).toBe(
        'P2003',
      );
      expect((await set(null)).warehouseId).toBeNull();
      await client.warehouse.delete({ where: byId(tenantId, mine.id) });
    }),
  );
});

describe('오류 코드 매핑', () => {
  it(
    'UNIQUE P2002, 외래키 P2003, 대상 없음 P2025, 길이 초과 P2000',
    safe(async () => {
      const tenantId = randomUUID();
      const item = await newItem(tenantId, 'errors');
      expect(await prismaCode(newItem(tenantId, 'errors'))).toBe('P2002');
      const orphan = client.line.create({ data: { tenantId, itemId: randomUUID(), qty: 1 } });
      expect(await prismaCode(orphan)).toBe('P2003');
      // 다른 테넌트의 범위로는 같은 id를 고치거나 지울 수 없다(404에 대응).
      const where = byId(randomUUID(), item.id);
      expect(await prismaCode(client.item.update({ where, data: { name: 'x' } }))).toBe('P2025');
      expect(await prismaCode(client.item.delete({ where }))).toBe('P2025');
      expect(await prismaCode(newItem(tenantId, 'x'.repeat(60)))).toBe('P2000');
    }),
  );

  it(
    '반대 순서의 모델 갱신은 P2034가 되고 다시 실행하면 성공한다',
    safe(async () => {
      const tenantId = randomUUID();
      const ids = [
        (await newItem(tenantId, 'dead-a')).id,
        (await newItem(tenantId, 'dead-b')).id,
      ] as const;
      let arrived = 0;
      let open: () => void = () => {};
      const both = new Promise<void>((resolve) => (open = resolve));
      const errors: string[] = [];
      const move = async (from: string, to: string) => {
        for (let attempt = 1; ; attempt += 1) {
          try {
            return await client.$transaction(
              async (tx) => {
                const bump = (id: string) =>
                  tx.item.update({
                    where: byId(tenantId, id),
                    data: { version: { increment: 1 } },
                  });
                await bump(from);
                if (attempt === 1) {
                  if ((arrived += 1) === 2) open();
                  await both;
                }
                await bump(to);
              },
              { maxWait: 20_000, timeout: 30_000 },
            );
          } catch (error) {
            const code = (error as { code?: string }).code;
            errors.push(code ?? codeOf(error));
            open();
            if (code !== 'P2034' || attempt >= 3) throw error;
          }
        }
      };
      await Promise.all([move(ids[0], ids[1]), move(ids[1], ids[0])]);
      expect(errors).toEqual(['P2034']);
      const items = await client.item.findMany({ where: { tenantId }, take: 2 });
      expect(items.map((item) => item.version)).toEqual([2, 2]);
    }),
  );
});

describe('롤백', () => {
  const counts = async (tenantId: string) => [
    await client.item.count({ where: { tenantId } }),
    await client.line.count({ where: { tenantId } }),
  ];

  it(
    '대화형 트랜잭션의 예외와 외래키 위반은 앞선 생성을 남기지 않는다',
    safe(async () => {
      for (const fail of ['throw', 'fk']) {
        const tenantId = randomUUID();
        const work = client.$transaction(async (tx) => {
          const item = await tx.item.create({
            data: { tenantId, code: `TEST-${run}-${fail}`, name: fail },
          });
          await tx.line.create({ data: { tenantId, itemId: item.id, qty: 1 } });
          if (fail === 'throw') throw new Error('intended');
          await tx.line.create({ data: { tenantId, itemId: randomUUID(), qty: 1 } });
        });
        await expect(work).rejects.toThrow();
        expect(await counts(tenantId)).toEqual([0, 0]);
      }
    }),
  );

  it(
    '중첩 생성이 실패하면 부모도 남지 않는다',
    safe(async () => {
      const tenantId = randomUUID();
      // 중첩 생성의 tenantId는 부모에서 온다.
      const work = client.item.create({
        data: {
          tenantId,
          code: `TEST-${run}-nested`,
          name: 'nested',
          lines: { create: [{ qty: 1 }, { qty: '10000000000000' }] },
        },
      });
      expect(await prismaCode(work)).toBe('P2020');
      expect(await counts(tenantId)).toEqual([0, 0]);
    }),
  );
});
