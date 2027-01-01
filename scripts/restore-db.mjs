// 논리 백업 복원과 대조. 절차는 docs/architecture/09-operations.md 8절, 방식은 ADR-0013.
//   node scripts/restore-db.mjs plan <백업>     DB에 접속하지 않고 실행할 문장을 검사한다.
//   node scripts/restore-db.mjs apply <백업>    빈 DB에만 적재한다. root 비밀번호를 숨겨 입력받는다.
//   node scripts/restore-db.mjs verify <백업>   erp_dev로 스키마·데이터·행 수·참조를 대조한다(읽기 전용).
// DATABASE_URL은 sops exec-env로, ERP_AGE_IDENTITY는 이 PC의 age 개인키 파일 위치를 넣는다.
// 복호화 결과와 비밀번호는 이 프로세스의 메모리에만 둔다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { pathToFileURL } from 'node:url';

import * as mariadb from 'mariadb';

import {
  BackupError,
  childEnv,
  decryptBackup,
  dumpArgs,
  findTools,
  finished,
  parseDatabaseUrl,
} from './backup-db.mjs';
import { MigrateError, migrationTarget, readHidden } from './migrate.mjs';

export class RestoreError extends Error {}
const fail = (message) => {
  throw new RestoreError(message);
};

// ---- 덤프 해석 ----

// 문자열, 식별자, 줄 주석, 블록 주석, 문장 끝. 이 밖의 글자는 그대로 지나간다.
const TOKEN =
  /'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`(?:[^`]|``)*`|(?:--(?=\s)|#)[^\n]*|\/\*[\s\S]*?\*\/|;|['"`]|\/\*/g;

/** 문장 목록. 줄 주석은 버리고, 실행되는 주석(/*! … *\/)은 남긴다. */
export function splitStatements(sql) {
  const statements = [];
  let current = '';
  let end = 0;
  for (const match of sql.matchAll(TOKEN)) {
    const [token] = match;
    current += sql.slice(end, match.index);
    end = match.index + token.length;
    if (['"', "'", '`', '/*'].includes(token)) fail('덤프의 따옴표나 주석이 닫히지 않았습니다.');
    if (token === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else if (!token.startsWith('--') && !token.startsWith('#')) {
      current += token;
    }
  }
  if ((current + sql.slice(end)).trim()) fail('덤프가 문장 중간에서 끝났습니다.');
  return statements;
}

/** 검사용 모양. 서버가 실행하는 주석은 풀고, 문자열 내용은 비운다. */
function skeleton(statement) {
  return statement
    .replace(TOKEN, (token) => {
      if (token.startsWith('`')) return token;
      if (token.startsWith("'") || token.startsWith('"')) return "''";
      if (!token.startsWith('/*')) return token;
      const inner = /^\/\*(?:!\d*|T!(?:\[[\w,]+\])?)([\s\S]*)\*\/$/.exec(token)?.[1];
      return inner === undefined ? ' ' : ` ${skeleton(inner)} `;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const SET_TARGET =
  /^(?:NAMES \w+|(?:@\w+|character_set_client|character_set_results|collation_connection|time_zone|unique_checks|foreign_key_checks|sql_mode|sql_notes) ?= ?(?:@@\w+|@\w+|''|\w+))$/i;
const LITERAL = String.raw`(?:NULL|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|0x[0-9A-F]+|(?:_binary )?'')`;
const VALUES = new RegExp(
  `^INSERT INTO \`([^\`]+)\` VALUES \\(${LITERAL}(?:,${LITERAL})*\\)$`,
  'i',
);

/**
 * 실행할 문장인지 분류한다. 허용 목록 밖이면 거부한다.
 * skip: 빈 DB에는 필요 없고, DROP은 어떤 경우에도 실행하지 않는다.
 */
export function classify(statement) {
  const text = skeleton(statement);
  if (/^SET /i.test(text)) {
    const parts = text.slice(4).split(/ ?, ?/);
    if (parts.every((part) => SET_TARGET.test(part))) return { kind: 'set' };
  }
  if (/^(DROP TABLE IF EXISTS `[^`]+`|LOCK TABLES `[^`]+` WRITE|UNLOCK TABLES)$/i.test(text)) {
    return { kind: 'skip' };
  }
  if (/^ALTER TABLE `[^`]+` (DISABLE|ENABLE) KEYS$/i.test(text)) return { kind: 'skip' };
  const create = /^CREATE TABLE `([^`]+)` \(/i.exec(text);
  // 다른 DB를 가리키거나 조회 결과로 만드는 형태는 받지 않는다.
  const bare = text.replace(/`(?:[^`]|``)*`/g, '`x`');
  if (create && !/\b(SELECT|LIKE|AS|DIRECTORY)\b|`x` ?\./i.test(bare)) {
    return { kind: 'create', table: create[1] };
  }
  const insert = VALUES.exec(text);
  if (insert) return { kind: 'insert', table: insert[1] };
  return fail(`허용하지 않은 문장이 있습니다: ${text.split(' ').slice(0, 2).join(' ')}`);
}

/** 덤프 전체를 검사해 실행할 문장, 테이블별 행 수를 돌려준다. */
export function planRestore(sql) {
  if (!/\n-- Dump completed[^\n]*\s*$/.test(sql)) fail('완료 표시(-- Dump completed)가 없습니다.');
  const statements = [];
  const tables = new Map();
  let skipped = 0;
  for (const text of splitStatements(sql)) {
    const { kind, table } = classify(text);
    if (kind === 'skip') {
      skipped += 1;
      continue;
    }
    if (kind === 'create') {
      if (tables.has(table)) fail(`테이블 정의가 두 번 있습니다: ${table}`);
      tables.set(table, 0);
    }
    if (kind === 'insert') {
      if (!tables.has(table)) fail(`정의보다 먼저 행이 있습니다: ${table}`);
      tables.set(table, tables.get(table) + 1); // --skip-extended-insert: 한 문장에 한 행.
    }
    statements.push({ text, kind, table });
  }
  return { statements, tables, skipped };
}

export async function readBackup(file, options) {
  const chunks = [];
  await decryptBackup(file, (chunk) => chunks.push(chunk), options);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    return fail('덤프가 UTF-8이 아닙니다. 이진 데이터는 이 방식으로 복원하지 않습니다.');
  }
}

// ---- 접속 ----

/** 오류의 메시지에는 계정과 주소가 있어 번호만 남긴다. */
export const errorCode = (error) => String(error?.errno ?? error?.code ?? error?.name ?? 'unknown');

/** 인증서와 호스트 이름을 검증한 TLS로만 접속한다. ca는 시험에서 바꾼다. */
export async function connect({ host, port, user, password, database, ca }) {
  try {
    return await mariadb.createConnection({
      host,
      port: Number(port),
      user,
      password,
      database,
      // 드라이버는 tls.connect에 host를 넘기지 않아, IP 주소면 'localhost'와 대조한다. 직접 넘긴다.
      ssl: {
        host,
        servername: net.isIP(host) ? undefined : host,
        ca: ca ?? [...tls.rootCertificates],
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      },
      connectTimeout: 10_000,
    });
  } catch (error) {
    return fail(`DB 접속에 실패했습니다: ${errorCode(error)}`);
  }
}

export const devConnect = (env = process.env, ca) =>
  connect({ ...parseDatabaseUrl(env.DATABASE_URL), ca });

const tableNames = async (connection) =>
  (
    await connection.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()',
    )
  )
    .map((row) => row.name)
    .sort();

// ---- 적재 ----

export async function applyRestore({ plan, password, env = process.env, ca, log = console.log }) {
  const target = migrationTarget(env.DATABASE_URL);
  if (!password) fail('root 비밀번호가 비어 있습니다.');
  const connection = await connect({ ...target, password, ca });
  try {
    const existing = await tableNames(connection);
    if (existing.length) {
      fail(`대상 DB에 테이블이 있어 적재하지 않았습니다: ${existing.join(', ')}`);
    }
    for (const [index, { text, kind, table }] of plan.statements.entries()) {
      try {
        await connection.query(text);
      } catch (error) {
        const left = await tableNames(connection).catch(() => undefined);
        fail(
          [
            `${index + 1}/${plan.statements.length}번째 문장(${kind} ${table ?? ''})에서 실패했습니다: ${errorCode(error)}`,
            `남은 테이블: ${left ? left.join(', ') || '없음' : '확인하지 못함'}`,
            '자동으로 지우지 않습니다. 상태를 확인하고 승인된 정리 절차를 따릅니다.',
          ].join('\n'),
        );
      }
      if (kind === 'create') log(`생성: ${table}`);
    }
  } finally {
    await connection.end().catch(() => {});
  }
}

// ---- 대조 ----

/** 지금 DB를 백업과 같은 옵션으로 덤프해 메모리로 받는다. 파일을 만들지 않는다. */
export async function dumpToMemory({ env = process.env, snapshot = true } = {}) {
  const db = parseDatabaseUrl(env.DATABASE_URL);
  const { mysqldump } = findTools(env);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-restore-ca-'));
  try {
    const caFile = path.join(dir, 'roots.pem');
    fs.writeFileSync(caFile, `${tls.rootCertificates.join('\n')}\n`);
    const child = spawn(
      mysqldump.command,
      [...mysqldump.args, ...dumpArgs(db, caFile, { snapshot })],
      {
        env: childEnv({ MYSQL_PWD: db.password }),
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    const chunks = [];
    child.stdout?.on('data', (chunk) => chunks.push(chunk));
    const result = await finished(child);
    if (result.code !== 0) fail(`mysqldump에 실패했습니다: ${result.reason}`);
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** 테이블 정의와 행을 문장 그대로 비교한다. 다르면 문제 목록에 담는다. */
export function compareDumps(expected, actual) {
  const problems = [];
  const group = ({ statements }) => {
    const result = new Map();
    for (const { kind, table, text } of statements) {
      if (kind === 'create') result.set(table, { create: text, rows: [] });
      if (kind === 'insert') result.get(table).rows.push(text);
    }
    return result;
  };
  const before = group(expected);
  const after = group(actual);
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(name);
    const b = after.get(name);
    if (!a || !b) {
      problems.push(`${name}: ${a ? '복원한 DB에 없음' : '백업에 없는 테이블'}`);
      continue;
    }
    if (a.create !== b.create) {
      const lines = new Set(a.create.split('\n'));
      const changed = b.create.split('\n').filter((line) => !lines.has(line));
      problems.push(`${name}: 테이블 정의가 다름 ${changed.join(' ').trim()}`.trim());
    }
    if (a.rows.length !== b.rows.length || a.rows.sort().join('\n') !== b.rows.sort().join('\n')) {
      problems.push(`${name}: 행이 다름(백업 ${a.rows.length}, DB ${b.rows.length})`);
    }
  }
  return problems;
}

const quote = (name) => `\`${name.replaceAll('`', '``')}\``;

/** 외래키 검사를 끄고 적재하므로 부모 없는 행을 직접 센다. */
export async function findOrphans(connection) {
  const columns = await connection.query(
    `SELECT constraint_name AS name, table_name AS child, column_name AS col,
       referenced_table_name AS parent, referenced_column_name AS ref
     FROM information_schema.key_column_usage
     WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL
     ORDER BY table_name, constraint_name, ordinal_position`,
  );
  const keys = Map.groupBy(columns, (row) => `${row.child}.${row.name}`);
  const result = [];
  for (const [key, parts] of keys) {
    const on = parts.map((p) => `p.${quote(p.ref)} = c.${quote(p.col)}`).join(' AND ');
    const present = parts.map((p) => `c.${quote(p.col)} IS NOT NULL`).join(' AND ');
    const [row] = await connection.query(
      `SELECT COUNT(*) AS n FROM ${quote(parts[0].child)} c
       LEFT JOIN ${quote(parts[0].parent)} p ON ${on}
       WHERE ${present} AND p.${quote(parts[0].ref)} IS NULL`,
    );
    result.push({ key, orphans: Number(row.n) });
  }
  return result;
}

export async function verifyRestore({ plan, env = process.env, ca, dump = dumpToMemory }) {
  const connection = await devConnect(env, ca);
  try {
    const names = await tableNames(connection);
    const rows = {};
    for (const name of names) {
      const [row] = await connection.query(`SELECT COUNT(*) AS n FROM ${quote(name)}`);
      rows[name] = Number(row.n);
    }
    const foreignKeys = await findOrphans(connection);
    const problems = compareDumps(plan, planRestore(await dump({ env })));
    for (const [name, count] of plan.tables) {
      if (rows[name] !== count) {
        problems.push(`${name}: 행 수 ${rows[name] ?? '없음'}, 백업 ${count}`);
      }
    }
    for (const { key, orphans } of foreignKeys) {
      if (orphans) problems.push(`${key}: 부모 없는 행 ${orphans}`);
    }
    return { rows, foreignKeys, problems };
  } finally {
    await connection.end().catch(() => {});
  }
}

// ---- 실행 ----

const describePlan = ({ statements, tables, skipped }) =>
  [
    `실행할 문장 ${statements.length}개, 실행하지 않는 문장(DROP·LOCK·KEYS) ${skipped}개`,
    `테이블 ${tables.size}개, 행 ${[...tables.values()].reduce((a, b) => a + b, 0)}개`,
    ...[...tables].map(([name, rows]) => `  ${name}: ${rows}`),
  ].join('\n');

async function main([command, file, ...rest]) {
  if (!['plan', 'apply', 'verify'].includes(command) || !file || rest.length) {
    fail('사용법: restore-db.mjs plan|apply|verify <백업 파일>');
  }
  const plan = planRestore(await readBackup(file));
  console.log(describePlan(plan));
  if (command === 'apply') {
    const target = migrationTarget(process.env.DATABASE_URL);
    console.log(`대상 DB: ${target.database}. 테이블이 하나라도 있으면 적재하지 않습니다.`);
    await applyRestore({ plan, password: await readHidden('root 비밀번호: ') });
    console.log('적재를 마쳤습니다. verify로 대조합니다.');
  }
  if (command === 'verify') {
    const { rows, foreignKeys, problems } = await verifyRestore({ plan });
    console.log(`DB의 행 수 ${JSON.stringify(rows)}`);
    console.log(`외래키 ${foreignKeys.map((k) => `${k.key}=${k.orphans}`).join(', ') || '없음'}`);
    if (problems.length) fail(`백업과 다릅니다.\n${problems.join('\n')}`);
    console.log('테이블 정의, 행 내용, 행 수가 백업과 같고 부모 없는 행이 없습니다.');
  }
}

export function report(error) {
  console.error(
    error instanceof RestoreError || error instanceof BackupError || error instanceof MigrateError
      ? error.message
      : `복원 실행 오류: ${errorCode(error)}`,
  );
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(report);
}
