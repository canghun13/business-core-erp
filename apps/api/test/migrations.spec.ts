// 업무 마이그레이션 SQL의 검토 항목. DB에 접속하지 않는다.
import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const NAME = '20270102120000_identity_base';
const sql = readFileSync(`prisma/migrations/${NAME}/migration.sql`, 'utf8');
const statements = sql
  .replace(/^--.*$/gm, '')
  .split(';')
  .map((statement) => statement.trim())
  .filter(Boolean);

const columns = (list: string) => [...list.matchAll(/`(\w+)`/g)].map((match) => match[1]!);

const tables = new Map(
  statements
    .filter((statement) => statement.startsWith('CREATE TABLE'))
    .map((body) => {
      const name = /^CREATE TABLE `(\w+)`/.exec(body)![1]!;
      const keys = (pattern: RegExp) => [...body.matchAll(pattern)].map((m) => columns(m[1]!));
      return [
        name,
        {
          body,
          columns: [...body.matchAll(/^ {4}`(\w+)` /gm)].map((match) => match[1]!),
          primary: keys(/PRIMARY KEY \(([^)]*)\)/g)[0]!,
          unique: keys(/UNIQUE INDEX `\w+`\(([^)]*)\)/g),
          indexes: keys(/INDEX `\w+`\(([^)]*)\)/g),
        },
      ];
    }),
);

const foreignKeys = statements
  .filter((statement) => statement.startsWith('ALTER TABLE'))
  .map((statement) => {
    const match =
      /^ALTER TABLE `(\w+)` ADD CONSTRAINT `\w+` FOREIGN KEY \(([^)]*)\) REFERENCES `(\w+)`\(([^)]*)\) ON DELETE RESTRICT ON UPDATE RESTRICT$/.exec(
        statement,
      );
    if (!match) throw new Error(`RESTRICT 외래키가 아닌 ALTER 문: ${statement}`);
    const [, table, from, target, to] = match;
    return { table: table!, from: columns(from!), target: target!, to: columns(to!) };
  });

const TENANT_TABLES = [...tables].filter(([, table]) => table.columns.includes('tenant_id'));
// 전역 기록. 테넌트 격리 대상이 아니며 FK를 두지 않는다.
const GLOBAL_LOG = 'auth_event';

describe('첫 업무 마이그레이션', () => {
  it('11의 10절 테이블만 만든다', () => {
    expect([...tables.keys()].sort()).toEqual(
      [
        'app_user',
        'audit_log',
        'auth_event',
        'auth_refresh_token',
        'auth_session',
        'company',
        'idempotency_record',
        'membership',
        'password_reset_token',
        'platform_admin',
        'platform_idempotency_record',
        'platform_refresh_token',
        'platform_session',
        'role',
        'role_assignment',
        'role_permission',
        'tenant',
        'user_invitation',
      ].sort(),
    );
  });

  // Prisma는 적용한 파일의 체크섬을 기록한다. 저장소(eol=lf)와 같은 바이트로 적용해야 한다.
  it('줄바꿈이 LF다', () => {
    expect(sql).not.toContain('\r');
  });

  it('테이블 생성과 외래키 추가만 있다', () => {
    expect(statements).toHaveLength(tables.size + foreignKeys.length);
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|RENAME|MODIFY|INSERT|CASCADE|SET NULL|CHECK)\b/);
  });

  it('모든 테이블이 utf8mb4_bin이고 열마다 다른 collation을 두지 않는다', () => {
    for (const [, table] of tables) {
      expect(table.body).toMatch(/DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin$/);
      expect(table.body.match(/COLLATE/g)).toHaveLength(1);
    }
  });

  it('ID 열은 CHAR(36)이고 해시 열은 CHAR(64)다', () => {
    for (const [, table] of tables) {
      expect(table.body).not.toMatch(/`(\w+_)?id` (?!CHAR\(36\))/);
      expect(table.body).not.toMatch(/`(token|request)_hash` (?!CHAR\(64\))/);
    }
  });

  it('비밀번호와 토큰은 해시 열만 있다', () => {
    const names = [...tables.values()].flatMap((table) => table.columns);
    expect(new Set(names.filter((name) => /password|token|secret|link/.test(name)))).toEqual(
      new Set(['password_hash', 'password_changed_at', 'password_min_length', 'token_hash']),
    );
  });

  it('테넌트 테이블의 PK와 UNIQUE는 tenant_id로 시작한다', () => {
    expect(TENANT_TABLES.length).toBeGreaterThan(5);
    for (const [name, table] of TENANT_TABLES) {
      if (name === GLOBAL_LOG) continue;
      expect([name, table.primary[0]]).toEqual([name, 'tenant_id']);
      // 링크 토큰은 테넌트를 알기 전에 해시로 찾으므로 전역 UNIQUE다.
      for (const key of table.unique.filter((unique) => unique.join() !== 'token_hash')) {
        expect([name, key[0]]).toEqual([name, 'tenant_id']);
      }
    }
  });

  it('테넌트 테이블 사이의 외래키는 tenant_id를 함께 참조한다', () => {
    const tenantNames = new Set(TENANT_TABLES.map(([name]) => name));
    const between = foreignKeys.filter(
      (key) => tenantNames.has(key.table) && tenantNames.has(key.target),
    );
    expect(between.length).toBeGreaterThan(5);
    for (const key of between) {
      expect([key.table, key.from[0], key.to[0]]).toEqual([key.table, 'tenant_id', 'tenant_id']);
    }
  });

  it('외래키의 열과 대상이 맞고, 양쪽 모두 선언한 인덱스가 있다', () => {
    const covered = (table: string, wanted: string[]) => {
      const { primary, indexes } = tables.get(table)!;
      return [primary, ...indexes].some((key) => wanted.every((column, i) => key[i] === column));
    };
    for (const key of foreignKeys) {
      expect(key.from).toHaveLength(key.to.length);
      // 없으면 DB가 스키마에 없는 인덱스를 만든다.
      expect([key.table, key.from, covered(key.table, key.from)]).toEqual([
        key.table,
        key.from,
        true,
      ]);
      expect(covered(key.target, key.to)).toBe(true);
    }
  });

  it('같은 열로 시작하는 인덱스를 겹쳐 두지 않는다', () => {
    for (const [name, { primary, indexes }] of tables) {
      const all = [primary, ...indexes];
      const unique = new Set(tables.get(name)!.unique.map((key) => key.join()));
      for (const key of indexes.filter((index) => !unique.has(index.join()))) {
        const duplicate = all.some(
          (other) => other !== key && key.every((column, i) => other[i] === column),
        );
        expect([name, key, duplicate]).toEqual([name, key, false]);
      }
    }
  });

  // 두 번째 마이그레이션부터는 빈 DB 기준 비교가 성립하지 않는다. 그때 이 시험의 비교 방식을 바꾼다.
  it('SQL이 schema.prisma와 일치한다(collation 수정 제외)', () => {
    const migrations = readdirSync('prisma/migrations', { withFileTypes: true });
    expect(migrations.filter((entry) => entry.isDirectory()).map((entry) => entry.name)).toEqual([
      NAME,
    ]);
    const result = spawnSync(
      process.execPath,
      [
        '../../node_modules/prisma/build/index.js',
        'migrate',
        'diff',
        '--from-empty',
        '--to-schema',
        'prisma/schema.prisma',
        '--script',
      ],
      // 접속 값을 비워 apps/api/.env가 있어도 쓰지 않는다.
      { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', CHECKPOINT_DISABLE: '1' } },
    );
    expect(result.status).toBe(0);
    const normalize = (text: string) =>
      text.slice(text.indexOf('-- CreateTable')).replace(/\r\n/g, '\n').trim();
    expect(normalize(sql)).toBe(
      normalize(result.stdout.replaceAll('utf8mb4_unicode_ci', 'utf8mb4_bin')),
    );
  }, 60_000);
});
