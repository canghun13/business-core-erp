// 대역 DB 서버와 더미 덤프·비밀번호만 쓴다. 실제 DB에 접속하지 않고 실제 백업을 읽지 않는다.
// 인증서를 만들 openssl이 없으면 접속 항목은 건너뛴다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { fakeServer, INTEGER, STRING } from './migrate.fake-db.mjs';
import {
  applyRestore,
  classify,
  compareDumps,
  devConnect,
  planRestore,
  RestoreError,
  splitStatements,
  verifyRestore,
} from './restore-db.mjs';
import { concurrency, judge, probe, snapshotState } from './u1-trial.mjs';

const ROOT_PASSWORD = `R00t p@ss:'"\\한글-${randomBytes(6).toString('hex')}`;
const DEV_PASSWORD = `dev-${randomBytes(6).toString('hex')}`;
const url = (host, port) => `mysql://dummyprefix.erp_dev:${DEV_PASSWORD}@${host}:${port}/test`;

const CHILD = [
  'CREATE TABLE `child` (',
  '  `id` int NOT NULL,',
  '  `parent_id` int NOT NULL,',
  '  PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,',
  '  CONSTRAINT `fk` FOREIGN KEY (`parent_id`) REFERENCES `parent` (`id`) ON DELETE RESTRICT',
  ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
].join('\n');
const PARENT =
  'CREATE TABLE `parent` (\n  `id` int NOT NULL,\n  `name` varchar(100) DEFAULT NULL,\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB';
const ROW = "INSERT INTO `parent` VALUES (1,'가; -- /* \\' \\\\')";

// mysqldump 8.4의 출력 모양. 자식 테이블이 부모보다 먼저 온다.
const DUMP = `-- MySQL dump 10.13
--
-- Host: db.invalid    Database: test
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;

DROP TABLE IF EXISTS \`child\`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
${CHILD};
/*!40101 SET character_set_client = @saved_cs_client */;
LOCK TABLES \`child\` WRITE;
/*!40000 ALTER TABLE \`child\` DISABLE KEYS */;
INSERT INTO \`child\` VALUES (10,1);
/*!40000 ALTER TABLE \`child\` ENABLE KEYS */;
UNLOCK TABLES;
DROP TABLE IF EXISTS \`parent\`;
${PARENT};
${ROW};
/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;

-- Dump completed on 2027-01-01  0:00:00
`;
const plan = planRestore(DUMP);

describe('덤프 해석', () => {
  test('문자열 안의 ;와 주석 기호를 문장 끝으로 보지 않는다', () => {
    assert.deepEqual(splitStatements(`-- x;\n${ROW};\n`), [ROW]);
    assert.deepEqual(
      [...plan.tables],
      [
        ['child', 1],
        ['parent', 1],
      ],
    );
    assert.equal(
      plan.statements.find((s) => s.table === 'parent' && s.kind === 'insert').text,
      ROW,
    );
  });

  test('DROP, LOCK, KEYS는 실행 목록에 넣지 않는다', () => {
    assert.equal(plan.skipped, 6);
    assert.ok(plan.statements.every((s) => ['set', 'create', 'insert'].includes(s.kind)));
    assert.ok(!plan.statements.some((s) => /DROP|LOCK|KEYS *\*/.test(s.text)));
  });

  test('허용 목록 밖의 문장은 거부한다', () => {
    for (const statement of [
      'DROP TABLE `parent`',
      'DROP DATABASE `test`',
      'TRUNCATE `parent`',
      'DELETE FROM `parent`',
      "GRANT ALL ON *.* TO 'x'",
      "SET PASSWORD = 'x'",
      'SET GLOBAL foreign_key_checks=0',
      'SET @@GLOBAL.sql_mode=1',
      'SET foreign_key_checks=0, GLOBAL max_connections=1',
      'USE `mysql`',
      '/*!40000 DROP TABLE `parent` */',
      "INSERT INTO `mysql`.`user` VALUES ('x')",
      'INSERT INTO `parent` VALUES ((SELECT 1),2)',
      'INSERT INTO `parent` VALUES (1) ON DUPLICATE KEY UPDATE id=2',
      'INSERT INTO `parent` VALUES (1 /*! + SLEEP(1) */)',
      'CREATE TABLE `x` (`id` int) AS SELECT * FROM mysql.user',
      'CREATE TABLE `x` (`id` int) /*!50000 SELECT 1 */',
      'CREATE TABLE `x` (`id` int, FOREIGN KEY (`id`) REFERENCES `other`.`t` (`id`))',
    ]) {
      assert.throws(() => classify(statement), RestoreError, statement);
    }
  });

  test('잘린 덤프와 정의 없는 행은 거부한다', () => {
    for (const sql of [
      DUMP.slice(0, DUMP.indexOf('-- Dump completed')),
      "INSERT INTO `a` VALUES ('x\n-- Dump completed\n",
      'INSERT INTO `a` VALUES (1);\n-- Dump completed\n',
      'SET NAMES utf8mb4\n-- Dump completed\n',
    ]) {
      assert.throws(() => planRestore(sql), RestoreError);
    }
  });
});

describe('대조', () => {
  test('정의와 행이 같으면 순서가 달라도 문제가 없다', () => {
    assert.deepEqual(compareDumps(plan, planRestore(DUMP)), []);
  });

  test('제약이 빠지거나 값이 다르면 알린다', () => {
    const changed = DUMP.replace(/,\n {2}CONSTRAINT[^\n]*/, '').replace('(10,1)', '(10,2)');
    const problems = compareDumps(plan, planRestore(changed));
    assert.equal(problems.length, 2);
    assert.match(problems[0], /child: 테이블 정의가 다름/);
    assert.match(problems[1], /child: 행이 다름/);
  });

  test('덤프가 테이블마다 balance, item, line의 불일치를 잡는다', () => {
    const table = (name, rows) =>
      [
        `CREATE TABLE \`${name}\` (\n  \`a\` int\n);`,
        ...rows.map((r) => `INSERT INTO \`${name}\` VALUES ${r};`),
      ].join('\n');
    const dump = (qty) =>
      [
        table('u6_trial_balance', [`('t','i',${qty}.000000)`, "('other','i',9.000000)"]),
        table('u6_trial_item', ["('t','i','c','n')", "('t','j','d','n')"]),
        table('u6_trial_line', ["('t','l','j',1.000000)"]),
        '-- Dump completed\n',
      ].join('\n');
    assert.deepEqual(snapshotState(dump(1), 't'), { qty: 1, items: 1, lines: 1, consistent: true });
    assert.equal(snapshotState(dump(0), 't').consistent, false);
  });

  test('판정: 어긋남은 실패, 대조군이 어긋나지 않거나 덤프 중 커밋이 없으면 판단 보류', () => {
    const run = (snapshot, consistent, before = 1, after = 3, lines = 2) => ({
      snapshot,
      consistent,
      before,
      after,
      lines,
    });
    assert.equal(judge([run(true, true), run(false, false)]), 'PASS');
    assert.equal(judge([run(true, false), run(false, false)]), 'FAIL');
    assert.equal(judge([run(true, true), run(false, true)]), 'INCONCLUSIVE');
    assert.equal(judge([run(true, true, 3, 3), run(false, false)]), 'INCONCLUSIVE');
  });

  test('동시 쓰기: 스냅샷 시점의 상태만 담은 덤프는 통과한다', async () => {
    let committed = 0;
    let tenant;
    const connection = {
      async query(sql, values) {
        if (sql === 'COMMIT') committed += 1;
        else if (values) tenant = values[0];
      },
    };
    const dump = async ({ snapshot }) => {
      const seen = committed;
      await new Promise((r) => setTimeout(r, 20));
      // 스냅샷이 없으면 balance를 읽은 뒤의 커밋이 line에 섞인다.
      const lines = snapshot ? seen : committed;
      const sql = (name, rows) =>
        [
          `CREATE TABLE \`${name}\` (\n \`a\` int\n);`,
          ...rows.map((r) => `INSERT INTO \`${name}\` VALUES ${r};`),
        ].join('\n');
      return [
        sql('u6_trial_balance', [`('${tenant}','i',${seen}.000000)`]),
        sql('u6_trial_item', Array(seen + 1).fill(`('${tenant}','i')`)),
        sql('u6_trial_line', Array(lines).fill(`('${tenant}','l')`)),
        '-- Dump completed\n',
      ].join('\n');
    };
    const result = await concurrency({
      connection,
      dump,
      wait: () => new Promise((r) => setTimeout(r, 1)),
    });
    assert.equal(result.verdict, 'PASS');
  });
});

const gitRoot = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
const openssl = [
  'openssl',
  ...(gitRoot
    ? ['ucrt64/bin', 'mingw64/bin', 'usr/bin'].map((dir) =>
        path.resolve(gitRoot, '../../..', dir, 'openssl.exe'),
      )
    : []),
].find((command) => spawnSync(command, ['version']).status === 0);

describe('접속과 적재', { skip: !openssl && 'openssl 없음' }, () => {
  let work, key, cert;

  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-restore-test-'));
    const keyFile = path.join(work, 'key.pem');
    const certFile = path.join(work, 'cert.pem');
    const made = spawnSync(openssl, [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
      ...['-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'],
      ...['-keyout', keyFile, '-out', certFile],
    ]);
    assert.equal(made.status, 0, String(made.stderr));
    key = fs.readFileSync(keyFile);
    cert = fs.readFileSync(certFile);
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  /** 만든 테이블을 기억하는 대역 DB. */
  async function database({ password = ROOT_PASSWORD, existing = [], respond, ...options } = {}) {
    const tables = new Set(existing);
    const server = await fakeServer({
      key,
      cert,
      password,
      ...options,
      respond: (sql, values) => {
        const custom = respond?.(sql, values);
        if (custom) return custom;
        if (sql.includes('information_schema.tables')) {
          return { columns: [['name', STRING]], rows: [...tables].map((t) => [t]) };
        }
        if (sql.includes('key_column_usage')) {
          return {
            columns: ['name', 'child', 'col', 'parent', 'ref'].map((n) => [n, STRING]),
            rows: [['fk', 'child', 'parent_id', 'parent', 'id']],
          };
        }
        if (sql.includes('LEFT JOIN')) return { columns: [['n', INTEGER]], rows: [[0]] };
        if (sql.startsWith('SELECT COUNT(*)')) return { columns: [['n', INTEGER]], rows: [[1]] };
        const created = /^CREATE TABLE `(\w+)`/.exec(sql);
        if (created && values !== null) tables.add(created[1]);
        return undefined;
      },
    });
    return server;
  }

  const apply = (server, options = {}) =>
    applyRestore({
      plan,
      password: ROOT_PASSWORD,
      env: { DATABASE_URL: url('localhost', server.port) },
      ca: cert,
      log: () => {},
      ...options,
    });

  const failure = async (work) => {
    const error = await work.then(
      () => assert.fail('성공하면 안 된다'),
      (e) => e,
    );
    assert.ok(error instanceof RestoreError, String(error));
    for (const secret of [ROOT_PASSWORD, DEV_PASSWORD, 'dummyprefix']) {
      assert.ok(!error.message.includes(secret));
    }
    return error.message;
  };

  test('root로 접속해 허용한 문장만 순서대로 보낸다', async () => {
    const server = await database();
    try {
      await apply(server);
      assert.deepEqual(server.log.users, ['dummyprefix.root']);
      const sent = server.log.queries.filter((q) => plan.statements.some((s) => s.text === q));
      assert.deepEqual(
        sent,
        plan.statements.map((s) => s.text),
      );
      assert.ok(!server.log.queries.some((q) => /^(DROP|TRUNCATE|DELETE)|LOCK TABLES/.test(q)));
    } finally {
      await server.close();
    }
  });

  test('테이블이 하나라도 있으면 아무 문장도 보내지 않는다', async () => {
    const server = await database({ existing: ['other'] });
    try {
      assert.match(await failure(apply(server)), /테이블이 있어.*other/);
      assert.ok(!server.log.queries.some((q) => /CREATE|INSERT/.test(q)));
    } finally {
      await server.close();
    }
  });

  test('중간에 실패하면 멈추고 남은 테이블을 알리며 지우지 않는다', async () => {
    const server = await database({
      respond: (sql, values) =>
        values !== null && sql.startsWith('CREATE TABLE `parent`')
          ? { error: [1064, 'fake dummyprefix'] }
          : undefined,
    });
    try {
      const message = await failure(apply(server));
      assert.match(message, /create parent\)에서 실패했습니다: 1064/);
      assert.match(message, /남은 테이블: child/);
      assert.ok(!server.log.queries.includes(ROW));
      assert.ok(!server.log.queries.some((q) => q.startsWith('DROP')));
    } finally {
      await server.close();
    }
  });

  test('신뢰하지 않는 인증서, 다른 호스트 이름, TLS 없는 서버에는 인증값을 보내지 않는다', async () => {
    for (const [options, host, ca] of [
      [{}, 'localhost', undefined],
      [{}, '127.0.0.1', 'cert'],
      [{ offerTls: false }, 'localhost', 'cert'],
    ]) {
      const server = await database(options);
      try {
        const env = { DATABASE_URL: url(host, server.port) };
        await failure(apply(server, { env, ca: ca && cert }));
        assert.deepEqual(server.log.users, []);
        assert.equal(server.log.authBytes, 0);
      } finally {
        await server.close();
      }
    }
  });

  test('대조: erp_dev로 읽기만 하고 같은 덤프면 통과한다', async () => {
    const server = await database({ password: DEV_PASSWORD, existing: ['child', 'parent'] });
    try {
      const env = { DATABASE_URL: url('localhost', server.port) };
      const result = await verifyRestore({ plan, env, ca: cert, dump: async () => DUMP });
      assert.deepEqual(result.problems, []);
      assert.deepEqual(result.foreignKeys, [{ key: 'child.fk', orphans: 0 }]);
      assert.deepEqual(server.log.users, ['dummyprefix.erp_dev']);
      assert.ok(server.log.queries.every((q) => !/^\s*(CREATE|INSERT|UPDATE|DELETE|DROP)/.test(q)));
    } finally {
      await server.close();
    }
  });

  test('제약 확인: 위반 번호를 돌려주고 모두 되돌린다', async () => {
    const server = await database({
      password: DEV_PASSWORD,
      respond: (sql, values) => {
        if (sql.startsWith('SELECT tenant_id')) {
          return {
            columns: [
              ['tenant', STRING],
              ['item', STRING],
            ],
            rows: [['t', 'i']],
          };
        }
        if (sql.startsWith('SELECT code')) return { columns: [['code', STRING]], rows: [['c']] };
        if (values !== null && sql.startsWith('INSERT INTO u6_trial_item')) {
          return { error: [1062, 'dup'] };
        }
        if (sql.startsWith('INSERT INTO u6_trial_')) return { error: [1452, 'fk'] };
        if (sql.startsWith('DELETE')) return { error: [1451, 'restrict'] };
        return undefined;
      },
    });
    const env = { DATABASE_URL: url('localhost', server.port) };
    const connection = await devConnect(env, cert);
    try {
      const results = await probe(connection);
      assert.deepEqual(
        results.map((r) => r.actual),
        results.map((r) => r.expected),
      );
      const count = (text) => server.log.queries.filter((q) => q === text).length;
      assert.equal(count('ROLLBACK'), 4);
      assert.equal(count('COMMIT'), 0);
    } finally {
      await connection.end();
      await server.close();
    }
  });

  test('U1 시험 스크립트는 DDL을 만들지 않는다', () => {
    const source = fs.readFileSync(
      fileURLToPath(new URL('./u1-trial.mjs', import.meta.url)),
      'utf8',
    );
    assert.ok(!/\b(CREATE|ALTER|DROP|TRUNCATE) /.test(source));
  });
});
