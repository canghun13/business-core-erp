// 인증 업무 테이블의 스키마·제약·동시성·권한을 실제 TiDB에서 확인한다. erp_dev로만 실행하며
// 스키마를 바꾸지 않는다. 제약 확인은 트랜잭션을 롤백한다. 커밋이 필요한 동시성 확인의 행은
// 이번 실행이 만든 ID만, TEST 유형·TEST-<실행 ID>를 확인한 뒤 지운다(09의 선택 정리).
//   sops exec-env ../erp-secrets/dev.env "npm run test:db -- identity-schema"
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

const NAME = '20270102120000_identity_base';
const sql = readFileSync(`prisma/migrations/${NAME}/migration.sql`);
const run = randomUUID().slice(0, 8);
const CODE = `TEST-${run}`;
const ENV = `test-${run}`;
const email = (label: string) => `test-${run}-${label}@example.invalid`;
const hash = () => createHash('sha256').update(randomUUID()).digest('hex');
const later = () => new Date(Date.now() + 3_600_000);

// ---- 마이그레이션 SQL에서 읽는 기대값 ----

const text = sql.toString('utf8');
const columnList = (list: string) => [...list.matchAll(/`(\w+)`/g)].map((m) => m[1]!);
const expectedColumns: string[] = [];
const expectedIndexes: string[] = [];
for (const [, table, body] of text.matchAll(/CREATE TABLE `(\w+)` \(([\s\S]*?)\n\)/g)) {
  for (const [, column, type, rest] of body!.matchAll(/^ {4}`(\w+)` (\w+(?:\([^)]*\))?)(.*)$/gm)) {
    const normalized = type === 'INTEGER' ? 'int' : type!.replaceAll(', ', ',');
    const nullable = rest!.includes('NOT NULL') ? 'NO' : 'YES';
    expectedColumns.push(`${table}.${column} ${normalized.toLowerCase()} ${nullable}`);
  }
  const primary = /PRIMARY KEY \(([^)]*)\)/.exec(body!)![1]!;
  expectedIndexes.push(`${table}.PRIMARY unique(${columnList(primary)})`);
  for (const [, unique, name, list] of body!.matchAll(/(UNIQUE )?INDEX `(\w+)`\(([^)]*)\)/g)) {
    expectedIndexes.push(`${table}.${name} ${unique ? 'unique' : 'index'}(${columnList(list!)})`);
  }
}
const expectedForeignKeys = [
  ...text.matchAll(
    /ALTER TABLE `(\w+)` ADD CONSTRAINT `(\w+)` FOREIGN KEY \(([^)]*)\) REFERENCES `(\w+)`\(([^)]*)\)/g,
  ),
].map(
  ([, table, name, from, target, to]) =>
    `${table}.${name} (${columnList(from!)})->${target}(${columnList(to!)}) RESTRICT/RESTRICT`,
);
const tableNames = [...text.matchAll(/CREATE TABLE `(\w+)`/g)].map((m) => m[1]!).sort();

// ---- DB 오류 ----

const errno = (error: unknown): string | undefined =>
  (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })?.meta
    ?.driverAdapterError?.cause?.originalCode;

/** DB 오류 번호(1062 중복, 1451 참조 중, 1452 참조 대상 없음). 번호가 없으면 Prisma 코드. */
const codeOf = async (work: PromiseLike<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    return errno(error) ?? (error as { code?: string }).code ?? (error as Error).name;
  }
  return 'no error';
};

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

let client: Client;
const transaction = <T>(work: (tx: Tx) => Promise<T>) =>
  client.$transaction(work, { maxWait: 20_000, timeout: 60_000 });

const ROLLBACK = new Error('rollback');
/** 확인이 끝나면 항상 롤백한다. */
async function rolledBack(work: (tx: Tx) => Promise<void>) {
  try {
    await transaction(async (tx) => {
      await work(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
}

/** 테넌트 하나와 그 안의 멤버·기업·역할. */
async function fixture(db: Client | Tx, label: string) {
  const tenant = await db.tenant.create({
    data: { code: `${CODE}-${label}`, name: CODE, type: 'TEST' },
  });
  const user = await db.appUser.create({ data: { email: email(label), displayName: CODE } });
  const tenantId = tenant.id;
  const membership = await db.membership.create({ data: { tenantId, userId: user.id } });
  const company = await db.company.create({ data: { tenantId, code: CODE, name: CODE } });
  const role = await db.role.create({ data: { tenantId, code: CODE, name: CODE } });
  return { tenant, tenantId, user, membership, company, role };
}

const session = (db: Client | Tx, userId: string, lastTenantId?: string) =>
  db.authSession.create({
    data: {
      userId,
      lastTenantId,
      environment: ENV,
      idleExpiresAt: later(),
      absoluteExpiresAt: later(),
      lastRefreshedAt: new Date(),
    },
  });

beforeAll(() => {
  client = createClient(options);
  console.log(`실행 ID ${run}`);
});

afterAll(async () => {
  await client?.$disconnect();
});

describe('스키마와 이력(읽기 전용)', () => {
  it(
    '테이블과 collation',
    safe(async () => {
      const tables = await client.$queryRaw<{ name: string; collation: string }[]>`
        SELECT table_name AS name, table_collation AS collation FROM information_schema.tables
        WHERE table_schema = DATABASE()`;
      expect(tables.map((t) => t.name).sort()).toEqual(
        ['_prisma_migrations', ...tableNames].sort(),
      );
      const business = tables.filter((t) => t.name !== '_prisma_migrations');
      expect(business.filter((t) => t.collation !== 'utf8mb4_bin')).toEqual([]);
      const other = await client.$queryRaw<unknown[]>`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'
          AND collation_name IS NOT NULL AND collation_name <> 'utf8mb4_bin'`;
      expect(other).toEqual([]);
    }),
  );

  it(
    '열의 타입과 NULL 허용이 SQL과 같다',
    safe(async () => {
      const rows = await client.$queryRaw<{ t: string; c: string; type: string; n: string }[]>`
        SELECT table_name AS t, column_name AS c, column_type AS type, is_nullable AS n
        FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'`;
      const actual = rows.map((r) => `${r.t}.${r.c} ${r.type.toLowerCase()} ${r.n}`);
      expect(actual.sort()).toEqual([...expectedColumns].sort());
    }),
  );

  it(
    '인덱스가 SQL과 같고 추가로 생긴 것이 없다',
    safe(async () => {
      const rows = await client.$queryRaw<{ t: string; i: string; c: string; u: unknown }[]>`
        SELECT table_name AS t, index_name AS i, column_name AS c, non_unique AS u
        FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'
        ORDER BY table_name, index_name, seq_in_index`;
      const indexes = new Map<string, { unique: boolean; columns: string[] }>();
      for (const row of rows) {
        const key = `${row.t}.${row.i}`;
        const index = indexes.get(key) ?? { unique: Number(row.u) === 0, columns: [] };
        index.columns.push(row.c);
        indexes.set(key, index);
      }
      const actual = [...indexes].map(
        ([key, i]) => `${key} ${i.unique ? 'unique' : 'index'}(${i.columns})`,
      );
      expect(actual.sort()).toEqual([...expectedIndexes].sort());
    }),
  );

  it(
    '외래키 21개의 열·대상·RESTRICT가 SQL과 같다',
    safe(async () => {
      const rows = await client.$queryRaw<
        { t: string; name: string; c: string; rt: string; rc: string; d: string; u: string }[]
      >`
        SELECT k.table_name AS t, k.constraint_name AS name, k.column_name AS c,
          k.referenced_table_name AS rt, k.referenced_column_name AS rc,
          r.delete_rule AS d, r.update_rule AS u
        FROM information_schema.key_column_usage k
        JOIN information_schema.referential_constraints r
          ON r.constraint_schema = k.constraint_schema AND r.constraint_name = k.constraint_name
          AND r.table_name = k.table_name
        WHERE k.table_schema = DATABASE() AND k.referenced_table_name IS NOT NULL
        ORDER BY k.table_name, k.constraint_name, k.ordinal_position`;
      const keys = new Map<string, { from: string[]; to: string[]; rt: string; rules: string }>();
      for (const row of rows) {
        const id = `${row.t}.${row.name}`;
        const key = keys.get(id) ?? { from: [], to: [], rt: row.rt, rules: `${row.d}/${row.u}` };
        key.from.push(row.c);
        key.to.push(row.rc);
        keys.set(id, key);
      }
      const actual = [...keys].map(([id, k]) => `${id} (${k.from})->${k.rt}(${k.to}) ${k.rules}`);
      expect(actual).toHaveLength(21);
      expect(actual.sort()).toEqual([...expectedForeignKeys].sort());
    }),
  );

  it(
    '적용 이력이 하나이고 체크섬이 저장소 파일과 같다',
    safe(async () => {
      const rows = await client.$queryRaw<
        { name: string; checksum: string; finished: Date | null; rolledBack: Date | null }[]
      >`SELECT migration_name AS name, checksum, finished_at AS finished,
          rolled_back_at AS rolledBack FROM _prisma_migrations`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        name: NAME,
        checksum: createHash('sha256').update(sql).digest('hex'),
        rolledBack: null,
      });
      expect(rows[0]?.finished).not.toBeNull();
    }),
  );
});

describe('권한(U4)', () => {
  it(
    'erp_dev는 DML만 가진다',
    safe(async () => {
      const rows = await client.$queryRaw<Record<string, unknown>[]>`SHOW GRANTS`;
      const privileges = rows.flatMap((row) =>
        String(Object.values(row)[0])
          .replace(/^GRANT /, '')
          .split(' ON ')[0]!
          .split(','),
      );
      expect([...new Set(privileges.map((p) => p.trim()))].sort()).toEqual(
        expect.arrayContaining(['DELETE', 'INSERT', 'SELECT', 'UPDATE']),
      );
      expect(
        privileges
          .map((p) => p.trim())
          .filter((p) => !/^(SELECT|INSERT|UPDATE|DELETE|USAGE)$/.test(p)),
      ).toEqual([]);
    }),
  );

  // 조건이 거짓이라 행은 바뀌지 않고 권한 검사만 받는다.
  it(
    '업무 테이블 18개에 SELECT·INSERT·UPDATE·DELETE를 실행할 수 있다',
    safe(async () => {
      const refused: string[] = [];
      for (const table of tableNames) {
        const column = expectedColumns.find((c) => c.startsWith(`${table}.`))!.split(/[. ]/)[1]!;
        for (const statement of [
          `SELECT * FROM \`${table}\` WHERE 1 = 0`,
          `INSERT INTO \`${table}\` SELECT * FROM \`${table}\` WHERE 1 = 0`,
          `UPDATE \`${table}\` SET \`${column}\` = \`${column}\` WHERE 1 = 0`,
          `DELETE FROM \`${table}\` WHERE 1 = 0`,
        ]) {
          const code = await codeOf(client.$executeRawUnsafe(statement));
          if (code !== 'no error') refused.push(`${table} ${statement.split(' ')[0]} ${code}`);
        }
      }
      expect(tableNames).toHaveLength(18);
      expect(refused).toEqual([]);
    }),
  );

  // 없는 이름만 쓴다. 권한이 잘못돼 있어도 바뀌는 것이 없다. TiDB는 DROP 말고는 테이블이 있는지를
  // 권한보다 먼저 봐서 1146을 돌려준다. 이 셋의 권한 차단은 위의 SHOW GRANTS로만 확인된다.
  it(
    'DDL은 실행되지 않는다',
    safe(async () => {
      const probe = `u4_probe_${run}`;
      const codes: string[] = [];
      for (const statement of [
        `DROP TABLE IF EXISTS ${probe}`,
        `ALTER TABLE ${probe} ADD COLUMN x INT`,
        `CREATE INDEX x ON ${probe} (x)`,
        `TRUNCATE TABLE ${probe}`,
      ]) {
        codes.push(await codeOf(client.$executeRawUnsafe(statement)));
      }
      console.log(`DDL 거부 코드 ${codes.join(',')}`);
      expect(codes).toEqual(['1142', '1146', '1146', '1146']);
    }),
  );

  // WHERE 1 = 0이라 이력은 바뀌지 않는다. 권한 검사만 받는다.
  it(
    '마이그레이션 이력에 대한 권한',
    safe(async () => {
      const codes = {
        select: await codeOf(client.$queryRaw`SELECT id FROM _prisma_migrations WHERE 1 = 0`),
        update: await codeOf(
          client.$executeRaw`UPDATE _prisma_migrations SET checksum = checksum WHERE 1 = 0`,
        ),
        delete: await codeOf(client.$executeRaw`DELETE FROM _prisma_migrations WHERE 1 = 0`),
      };
      console.log(`이력 테이블 접근 ${JSON.stringify(codes)}`);
      expect(codes.select).toBe('no error');
    }),
  );
});

describe('제약과 격리(롤백)', () => {
  it(
    '다른 테넌트의 행을 참조할 수 없다',
    safe(async () => {
      await rolledBack(async (tx) => {
        const a = await fixture(tx, 'a');
        const b = await fixture(tx, 'b');
        const { tenantId } = a;
        const assignment = {
          tenantId,
          membershipId: a.membership.id,
          roleId: a.role.id,
          scopeType: 'COMPANY' as const,
          companyId: a.company.id,
          scopeKey: `COMPANY:${a.company.id}`,
        };
        const invitation = {
          tenantId,
          email: email('invite'),
          tokenHash: hash(),
          grants: [],
          expiresAt: later(),
        };
        const audit = { tenantId, action: 'TEST', targetType: 'TEST', targetId: a.user.id };
        const codes = [
          tx.roleAssignment.create({ data: { ...assignment, membershipId: b.membership.id } }),
          tx.roleAssignment.create({ data: { ...assignment, roleId: b.role.id } }),
          tx.roleAssignment.create({ data: { ...assignment, companyId: b.company.id } }),
          tx.rolePermission.create({
            data: { tenantId, roleId: b.role.id, permissionCode: 'test:read' },
          }),
          tx.auditLog.create({ data: { ...audit, companyId: b.company.id } }),
          tx.userInvitation.create({ data: { ...invitation, invitedBy: b.membership.id } }),
          tx.idempotencyRecord.create({
            data: {
              tenantId,
              userId: b.user.id,
              idempotencyKey: randomUUID(),
              requestHash: hash(),
              statusCode: 201,
            },
          }),
        ];
        // 한 트랜잭션은 연결 하나라 차례로 확인한다.
        for (const work of codes) expect(await codeOf(work)).toBe('1452');
        // 같은 테넌트의 값은 들어간다.
        await tx.roleAssignment.create({ data: assignment });
        await tx.userInvitation.create({ data: { ...invitation, invitedBy: a.membership.id } });
        await tx.auditLog.create({ data: { ...audit, companyId: a.company.id } });
      });
    }),
  );

  it(
    '중복을 거부하고 NULL과 대소문자·테넌트가 다른 값은 허용한다',
    safe(async () => {
      await rolledBack(async (tx) => {
        const a = await fixture(tx, 'a');
        const b = await fixture(tx, 'b');
        const { tenantId } = a;
        const userId = a.user.id;
        const first = await session(tx, userId);
        const token = { sessionId: first.id, tokenHash: hash() };
        await tx.authRefreshToken.create({ data: token });
        const reset = { userId, activeUserId: userId, tokenHash: hash(), expiresAt: later() };
        await tx.passwordResetToken.create({ data: reset });
        const invitation = () => ({
          tenantId,
          email: email('invite'),
          pendingEmail: email('invite'),
          tokenHash: hash(),
          grants: [],
          expiresAt: later(),
        });
        const pending = invitation();
        await tx.userInvitation.create({ data: pending });
        const assignment = {
          tenantId,
          membershipId: a.membership.id,
          roleId: a.role.id,
          scopeType: 'TENANT' as const,
          scopeKey: 'TENANT',
        };
        await tx.roleAssignment.create({ data: assignment });

        const duplicates = [
          () => tx.appUser.create({ data: { email: email('a'), displayName: CODE } }),
          () => tx.authRefreshToken.create({ data: token }),
          () => tx.passwordResetToken.create({ data: { ...reset, tokenHash: hash() } }),
          () => tx.passwordResetToken.create({ data: { ...reset, activeUserId: null } }),
          () => tx.userInvitation.create({ data: invitation() }),
          () =>
            tx.userInvitation.create({
              data: { ...invitation(), pendingEmail: null, tokenHash: pending.tokenHash },
            }),
          () => tx.roleAssignment.create({ data: assignment }),
          () => tx.membership.create({ data: { tenantId, userId } }),
          () => tx.company.create({ data: { tenantId, code: CODE, name: CODE } }),
          () => tx.tenant.create({ data: { code: a.tenant.code, name: CODE, type: 'TEST' } }),
        ];
        for (const work of duplicates) expect(await codeOf(work())).toBe('1062');

        for (let i = 0; i < 2; i += 1) {
          await tx.passwordResetToken.create({
            data: { userId, activeUserId: null, tokenHash: hash(), expiresAt: later() },
          });
          await tx.userInvitation.create({ data: { ...invitation(), pendingEmail: null } });
        }
        await tx.company.create({ data: { tenantId, code: CODE.toLowerCase(), name: CODE } });
        await tx.userInvitation.create({ data: { ...invitation(), tenantId: b.tenantId } });
      });
    }),
  );

  it(
    '참조 중인 부모는 지우거나 키를 바꿀 수 없다',
    safe(async () => {
      await rolledBack(async (tx) => {
        const a = await fixture(tx, 'a');
        const { tenantId } = a;
        const first = await session(tx, a.user.id, tenantId);
        await tx.authRefreshToken.create({ data: { sessionId: first.id, tokenHash: hash() } });
        await tx.roleAssignment.create({
          data: {
            tenantId,
            membershipId: a.membership.id,
            roleId: a.role.id,
            scopeType: 'COMPANY',
            companyId: a.company.id,
            scopeKey: `COMPANY:${a.company.id}`,
          },
        });
        const key = (id: string) => ({ tenantId_id: { tenantId, id } });
        const blocked = [
          () => tx.tenant.delete({ where: { id: tenantId } }),
          () => tx.appUser.delete({ where: { id: a.user.id } }),
          () => tx.authSession.delete({ where: { id: first.id } }),
          () => tx.membership.delete({ where: key(a.membership.id) }),
          () => tx.role.delete({ where: key(a.role.id) }),
          () => tx.company.delete({ where: key(a.company.id) }),
          () => tx.company.update({ where: key(a.company.id), data: { id: randomUUID() } }),
          () => tx.appUser.update({ where: { id: a.user.id }, data: { id: randomUUID() } }),
        ];
        for (const work of blocked) expect(await codeOf(work())).toBe('1451');
      });
    }),
  );

  it(
    '플랫폼 테이블의 제약',
    safe(async () => {
      await rolledBack(async (tx) => {
        const admin = await tx.platformAdmin.create({
          data: { email: email('admin'), passwordHash: CODE },
        });
        const first = await tx.platformSession.create({
          data: {
            adminId: admin.id,
            environment: ENV,
            idleExpiresAt: later(),
            absoluteExpiresAt: later(),
            lastRefreshedAt: new Date(),
          },
        });
        const token = { sessionId: first.id, tokenHash: hash() };
        await tx.platformRefreshToken.create({ data: token });
        const record = {
          platformAdminId: admin.id,
          idempotencyKey: randomUUID(),
          requestHash: hash(),
          statusCode: 201,
        };
        await tx.platformIdempotencyRecord.create({ data: record });
        expect(await codeOf(tx.platformIdempotencyRecord.create({ data: record }))).toBe('1062');
        expect(await codeOf(tx.platformRefreshToken.create({ data: token }))).toBe('1062');
        expect(await codeOf(tx.platformSession.delete({ where: { id: first.id } }))).toBe('1451');
        expect(await codeOf(tx.platformAdmin.delete({ where: { id: admin.id } }))).toBe('1451');
      });
    }),
  );

  it(
    'JSON·ENUM·DATETIME을 드라이버로 읽고 쓴다',
    safe(async () => {
      await rolledBack(async (tx) => {
        const a = await fixture(tx, 'a');
        const grants = [{ roleId: a.role.id, scope: 'TENANT', 이름: '한글 "따옴표" \\ 😀' }];
        const expiresAt = new Date('2027-03-04T05:06:07.891Z');
        const created = await tx.userInvitation.create({
          data: { tenantId: a.tenantId, email: email('t'), tokenHash: hash(), grants, expiresAt },
        });
        const read = await tx.userInvitation.findUniqueOrThrow({
          where: { tenantId_id: { tenantId: a.tenantId, id: created.id } },
        });
        expect(read.grants).toEqual(grants);
        expect(read.status).toBe('PENDING');
        expect(read.expiresAt.toISOString()).toBe(expiresAt.toISOString());
        const event = await tx.authEvent.create({
          data: { type: 'TEST', environment: ENV, detail: { n: 1 } },
        });
        expect(event.detail).toEqual({ n: 1 });
        // DB 기본값도 UTC여야 한다.
        const id = randomUUID();
        await tx.$executeRaw`INSERT INTO auth_event (id, type, environment)
          VALUES (${id}, 'TEST', ${ENV})`;
        const raw = await tx.authEvent.findUniqueOrThrow({ where: { id } });
        expect(Math.abs(raw.occurredAt.getTime() - Date.now())).toBeLessThan(5 * 60_000);
        const invalid = await codeOf(
          tx.$executeRaw`UPDATE tenant SET type = 'BOGUS' WHERE id = ${a.tenantId}`,
        );
        console.log(`정의 밖 ENUM 거부 코드 ${invalid}`);
        expect(invalid).not.toBe('no error');
      });
    }),
  );
});

describe('동시성(커밋 후 선택 정리)', () => {
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  let a: Awaited<ReturnType<typeof fixture>>;

  beforeAll(async () => {
    a = await transaction((tx) => fixture(tx, 'c'));
    tenantIds.push(a.tenantId);
    userIds.push(a.user.id);
  });

  const newToken = async () => {
    const created = await session(client, a.user.id);
    const token = await client.authRefreshToken.create({
      data: { sessionId: created.id, tokenHash: hash() },
    });
    return { sessionId: created.id, id: token.id };
  };
  const tokensOf = (sessionId: string) =>
    client.authRefreshToken.findMany({ where: { sessionId } });

  it(
    '세션→토큰 잠금: 같은 토큰의 동시 갱신 8건 중 1건만 회전한다',
    safe(async () => {
      const { sessionId, id } = await newToken();
      const rotate = () =>
        transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM auth_session WHERE id = ${sessionId} FOR UPDATE`;
          const [row] = await tx.$queryRaw<{ rotatedAt: Date | null }[]>`
            SELECT rotated_at AS rotatedAt FROM auth_refresh_token
            WHERE session_id = ${sessionId} AND id = ${id} FOR UPDATE`;
          if (row?.rotatedAt) return false;
          const { count } = await tx.authRefreshToken.updateMany({
            where: { sessionId, id, rotatedAt: null },
            data: { rotatedAt: new Date() },
          });
          if (count !== 1) return false;
          await tx.authRefreshToken.create({ data: { sessionId, tokenHash: hash() } });
          return true;
        });
      const results = await Promise.all(Array.from({ length: 8 }, rotate));
      expect(results.filter(Boolean)).toHaveLength(1);
      const tokens = await tokensOf(sessionId);
      expect(tokens).toHaveLength(2);
      expect(tokens.filter((t) => t.rotatedAt === null)).toHaveLength(1);
    }),
  );

  it(
    '잠금 없이 조건부 갱신만으로도 1건만 성공한다',
    safe(async () => {
      const { sessionId, id } = await newToken();
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          client.authRefreshToken.updateMany({
            where: { sessionId, id, rotatedAt: null },
            data: { rotatedAt: new Date() },
          }),
        ),
      );
      expect(results.map((r) => r.count).sort()).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    }),
  );

  it(
    '같은 대기 초대·활성 재설정의 동시 삽입은 1건만 성공한다',
    safe(async () => {
      const invite = () =>
        codeOf(
          client.userInvitation.create({
            data: {
              tenantId: a.tenantId,
              email: email('race'),
              pendingEmail: email('race'),
              tokenHash: hash(),
              grants: [],
              expiresAt: later(),
              invitedBy: a.membership.id,
            },
          }),
        );
      const reset = () =>
        codeOf(
          client.passwordResetToken.create({
            data: {
              userId: a.user.id,
              activeUserId: a.user.id,
              tokenHash: hash(),
              expiresAt: later(),
            },
          }),
        );
      for (const work of [invite, reset]) {
        const codes = await Promise.all(Array.from({ length: 5 }, work));
        expect(codes.sort()).toEqual(['1062', '1062', '1062', '1062', 'no error']);
      }
    }),
  );

  it(
    '실패한 트랜잭션은 세션을 남기지 않는다',
    safe(async () => {
      const used = hash();
      const existing = await session(client, a.user.id);
      await client.authRefreshToken.create({ data: { sessionId: existing.id, tokenHash: used } });
      const before = await client.authSession.count({ where: { userId: a.user.id } });
      const code = await codeOf(
        transaction(async (tx) => {
          const created = await session(tx, a.user.id);
          await tx.authRefreshToken.create({ data: { sessionId: created.id, tokenHash: used } });
        }),
      );
      expect(code).toBe('1062');
      expect(await client.authSession.count({ where: { userId: a.user.id } })).toBe(before);
    }),
  );

  it(
    '잠금 순서가 엇갈리면 한쪽만 1213으로 실패한다',
    safe(async () => {
      const first = await session(client, a.user.id);
      const second = await session(client, a.user.id);
      let arrived = 0;
      let release!: () => void;
      const both = new Promise<void>((resolve) => (release = resolve));
      const lock = (x: string, y: string) =>
        codeOf(
          transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM auth_session WHERE id = ${x} FOR UPDATE`;
            arrived += 1;
            if (arrived === 2) release();
            await both;
            await tx.$queryRaw`SELECT id FROM auth_session WHERE id = ${y} FOR UPDATE`;
          }),
        );
      const codes = await Promise.all([lock(first.id, second.id), lock(second.id, first.id)]);
      expect(codes.sort()).toEqual(['1213', 'no error']);
    }),
  );

  it(
    '테스트 행만 정리한다',
    safe(async () => {
      // 선택 정리 조건: 이번 실행이 만든 ID이고 TEST 유형과 실행 ID가 모두 맞아야 한다.
      const tenants = await client.tenant.findMany({ where: { id: { in: tenantIds } } });
      expect(tenants.map((t) => [t.type, t.code.startsWith(CODE)])).toEqual([['TEST', true]]);
      const users = await client.appUser.findMany({ where: { id: { in: userIds } } });
      expect(users.every((u) => u.email.startsWith(`test-${run}-`))).toBe(true);
      const elsewhere = await client.membership.count({
        where: { userId: { in: userIds }, tenantId: { notIn: tenantIds } },
      });
      expect(elsewhere).toBe(0);
      const sessions = await client.authSession.findMany({
        where: { userId: { in: userIds }, environment: ENV },
        select: { id: true },
      });
      const sessionIds = sessions.map((s) => s.id);

      const inTenants = { tenantId: { in: tenantIds } };
      // 외래키의 자식부터.
      const targets = [
        ['auth_refresh_token', client.authRefreshToken, { sessionId: { in: sessionIds } }],
        ['auth_session', client.authSession, { id: { in: sessionIds } }],
        ['password_reset_token', client.passwordResetToken, { userId: { in: userIds } }],
        ['user_invitation', client.userInvitation, inTenants],
        ['role', client.role, inTenants],
        ['company', client.company, inTenants],
        ['membership', client.membership, inTenants],
        ['tenant', client.tenant, { id: { in: tenantIds } }],
        ['app_user', client.appUser, { id: { in: userIds } }],
      ] as const;
      type Table = {
        count(args: { where: object }): Promise<number>;
        deleteMany(args: { where: object }): Promise<{ count: number }>;
      };
      const planned: string[] = [];
      for (const [name, table, where] of targets) {
        planned.push(`${name}=${await (table as unknown as Table).count({ where })}`);
      }
      console.log(`정리 대상 ${planned.join(' ')}`);
      const deleted: string[] = [];
      for (const [name, table, where] of targets) {
        const { count } = await (table as unknown as Table).deleteMany({ where });
        deleted.push(`${name}=${count}`);
      }
      console.log(`삭제 ${deleted.join(' ')}`);
      expect(deleted).toEqual(planned);

      // 이번 실행의 행만 확인한다. 다른 데이터가 있는지는 보지 않는다.
      const left: string[] = [];
      for (const [name, table, where] of targets) {
        const count = await (table as unknown as Table).count({ where });
        if (count > 0) left.push(`${name}=${count}`);
      }
      console.log(`정리 후 남은 이번 실행의 행: ${left.join(' ') || '없음'}`);
      expect(left).toEqual([]);
    }),
  );
});
