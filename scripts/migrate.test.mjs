// 대역 DB 서버와 더미 비밀번호만 쓴다. 실제 DB에 접속하지 않는다.
// schema engine은 설치된 실제 Prisma를 쓴다. 인증서를 만들 openssl이 없으면 TLS 항목은 건너뛴다.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as mariadb from 'mariadb';

import { fakeServer as fakeDb, migrationDb } from './migrate.fake-db.mjs';
import {
  childEnv,
  MigrateError,
  migrationTarget,
  prismaArgs,
  readHidden,
  runMigration,
  startRelay,
} from './migrate.mjs';
import { familyOf, ownedBy, socketInode } from './migrate.peer.mjs';

const ROOT_PASSWORD = `R00t p@ss:'"\\한글-${randomBytes(6).toString('hex')}`;
const DEV_PASSWORD = `dev-${randomBytes(6).toString('hex')}`;
const url = (host, port = 4000, user = 'pre.erp_dev') =>
  `mysql://${user}:${DEV_PASSWORD}@${host}:${port}/test`;

// Windows의 CMD·PowerShell PATH에는 openssl이 없을 수 있어 Git 설치 폴더에서도 찾는다.
const gitRoot = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim();
const openssl = [
  'openssl',
  ...(gitRoot
    ? ['ucrt64/bin', 'mingw64/bin', 'usr/bin'].map((dir) =>
        path.resolve(gitRoot, '../../..', dir, 'openssl.exe'),
      )
    : []),
].find((command) => spawnSync(command, ['version']).status === 0);

const fakeServer = (options) => fakeDb({ password: ROOT_PASSWORD, ...options });

function commandLines() {
  if (process.platform === 'win32') {
    return execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }',
      ],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
  }
  return fs
    .readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .map((pid) => {
      try {
        return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
      } catch {
        return '';
      }
    })
    .join('\n');
}

describe('입력과 명령', () => {
  test('root 계정 이름은 접두어에서 만들고 erp_dev 비밀번호는 쓰지 않는다', () => {
    const target = migrationTarget(url('db.invalid'));
    assert.deepEqual(target, {
      host: 'db.invalid',
      port: 4000,
      database: 'test',
      user: 'pre.root',
    });
    assert.ok(!JSON.stringify(target).includes(DEV_PASSWORD));
    for (const value of [
      url('h.invalid', 1, 'pre.root'),
      url('h.invalid', 1, 'pre.erp_app'),
      `not a url ${DEV_PASSWORD}`,
      '',
    ]) {
      assert.throws(
        () => migrationTarget(value),
        (e) => e instanceof MigrateError && !e.message.includes(DEV_PASSWORD),
      );
    }
  });

  test('허용한 명령만 만든다', () => {
    assert.deepEqual(prismaArgs(['status']), ['migrate', 'status']);
    assert.deepEqual(prismaArgs(['deploy']), ['migrate', 'deploy']);
    assert.deepEqual(prismaArgs(['resolve', '--rolled-back', '2027_x']), [
      'migrate',
      'resolve',
      '--rolled-back',
      '2027_x',
    ]);
    assert.equal(prismaArgs(['execute', '--file', 'a.sql'])[3], path.resolve('a.sql'));
    assert.equal(prismaArgs(['status', '--schema', 's.prisma'])[3], path.resolve('s.prisma'));
    for (const argv of [
      [],
      ['reset'],
      ['dev'],
      ['push'],
      ['deploy', '--force'],
      ['status', '--url', 'mysql://x'],
      ['resolve', 'x'],
      ['resolve', '--applied', '--schema'],
      ['resolve', '--applied', 'a', '--rolled-back', 'b'],
      ['execute'],
      ['execute', '--stdin'],
    ]) {
      assert.throws(() => prismaArgs(argv), MigrateError, argv.join(' '));
    }
  });

  test('root 비밀번호가 비어 있으면 아무 데도 접속하지 않는다', async () => {
    await assert.rejects(
      runMigration({ argv: ['status'], password: '', env: { DATABASE_URL: url('db.invalid') } }),
      /비어 있습니다/,
    );
  });

  test('engine에 넘기는 환경에서 접속값과 실행 파일 변경 설정을 뺀다', () => {
    const names = ['DATABASE_POOL_SIZE', 'SHADOW_DATABASE_URL', 'MYSQL_PWD', 'SOPS_AGE_KEY_FILE'];
    names.push('PRISMA_SCHEMA_ENGINE_BINARY', 'NODE_OPTIONS', 'DEBUG');
    const result = childEnv(
      Object.fromEntries([...names, 'PATH'].map((n) => [n, 'x'])),
      'mysql://r',
    );
    assert.deepEqual(result, {
      PATH: 'x',
      DATABASE_URL: 'mysql://r',
      DATABASE_SSL: 'false',
      CHECKPOINT_DISABLE: '1',
    });
  });

  test('비밀번호는 터미널에서만 받고 화면에 쓰지 않는다', async () => {
    const output = { text: '', write: (chunk) => (output.text += chunk) };
    assert.throws(() => readHidden('p: ', { isTTY: false }, output), /터미널/);
    const input = Object.assign(new EventEmitter(), {
      isTTY: true,
      raw: [],
      setRawMode: (value) => input.raw.push(value),
      setEncoding() {},
      resume() {},
      pause() {},
    });
    const typed = readHidden('p: ', input, output);
    input.emit('data', 'ab한x\u007f');
    input.emit('data', 'c\r');
    assert.equal(await typed, 'ab한c');
    assert.equal(output.text, 'p: \n');
    assert.deepEqual(input.raw, [true, false]);

    const cancelled = readHidden('p: ', input, output);
    input.emit('data', '\u0003');
    await assert.rejects(cancelled, /취소/);

    const closed = readHidden('p: ', input, output);
    input.emit('end');
    await assert.rejects(closed, /끊겼/);
    assert.equal(input.raw.at(-1), false);

    const emoji = readHidden('p: ', input, output);
    input.emit('data', 'a😀\b\r');
    assert.equal(await emoji, 'a');
    assert.equal(input.listenerCount('data') + input.listenerCount('end'), 0);
  });

  // Linux의 의사 터미널(util-linux script)에서 실제 raw 모드를 확인한다. Windows는 콘솔에서 따로 확인했다.
  test(
    'Linux 터미널에서 입력이 화면에 남지 않는다',
    { skip: process.platform !== 'linux' && 'Linux 전용' },
    async () => {
      const module = new URL('./migrate.mjs', import.meta.url).href;
      const code = `import('${module}').then(async (m) => console.log('LEN=' + (await m.readHidden('PROMPT')).length))`;
      const child = spawn('script', ['-qec', 'node -e "$CODE"', '/dev/null'], {
        env: { ...process.env, CODE: code },
      });
      let screen = '';
      let typed = false;
      child.stdout.on('data', (chunk) => {
        screen += chunk;
        // 프롬프트를 쓴 직후 raw 모드가 켜진다.
        if (!typed && screen.includes('PROMPT')) {
          typed = true;
          setTimeout(() => child.stdin.write('hidden-value\r'), 300);
        }
      });
      const timer = setTimeout(() => child.kill(), 20_000);
      await new Promise((resolve) => child.once('close', resolve));
      clearTimeout(timer);
      assert.match(screen, /LEN=12/);
      assert.ok(!screen.includes('hidden-value'));
    },
  );
});

test('U6 시험: 단계의 공통 마이그레이션은 같고 정리 SQL은 시험 테이블만 지운다', () => {
  const root = fileURLToPath(new URL('../apps/api/test/u6-trial/', import.meta.url));
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const base = 'migrations/20270102000000_u6_trial_base/migration.sql';
  const note = 'migrations/20270102000100_u6_trial_note/migration.sql';
  // 체크섬은 파일 바이트 기준이다. 다르면 뒤 단계의 deploy가 이력과 어긋난다.
  for (const stage of [2, 3, 4])
    assert.equal(read(`stage${stage}/${base}`), read(`stage1/${base}`));
  assert.equal(read(`stage4/${note}`), read(`stage3/${note}`));
  assert.notEqual(read(`stage2/${note}`), read(`stage3/${note}`));
  const dropped = ['cleanup-tables.sql', 'cleanup-history.sql'].flatMap((file) =>
    [...read(file).matchAll(/^DROP TABLE (?:IF EXISTS )?`(\w+)`;$/gm)].map((match) => match[1]),
  );
  assert.deepEqual(dropped, [
    'u6_trial_line',
    'u6_trial_balance',
    'u6_trial_item',
    '_prisma_migrations',
  ]);
});

test('V2 시험: SQL은 test_ 테이블만 만들고 정리 SQL은 그 테이블만 지운다', () => {
  const root = fileURLToPath(new URL('../apps/api/test/v2-trial/', import.meta.url));
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const sql = ['20270103000000_v2_trial_base', '20270103000100_v2_trial_memo']
    .map((name) => read(`migrations/${name}/migration.sql`).replace(/^--.*$/gm, ''))
    .join('\n');
  const names = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]).sort();
  const created = names(sql, /CREATE TABLE `(\w+)`/g);
  assert.equal(created.length, 4);
  assert.ok(created.every((name) => name.startsWith('test_')));
  assert.ok(
    !/\b(DROP|TRUNCATE|DELETE FROM|RENAME|CHECK|TRIGGER)\b|ON (DELETE|UPDATE) (?!RESTRICT)/.test(
      sql,
    ),
  );
  assert.equal(sql.match(/COLLATE utf8mb4_bin;/g).length, 4);
  assert.deepEqual(names(read('cleanup-tables.sql'), /DROP TABLE IF EXISTS `(\w+)`;/g), created);
  assert.deepEqual(names(read('cleanup-history.sql'), /DROP TABLE `(\w+)`;/g), [
    '_prisma_migrations',
  ]);
});

test('프로세스 계보와 소켓 표 해석', () => {
  const parents = [
    [20, 10],
    [30, 20],
    [40, 1],
  ];
  assert.deepEqual([...familyOf(10, parents)], [10, 20, 30]);
  // pid 10이 재사용됐다. 90은 옛 10이 남긴 고아라 10보다 먼저 만들어졌고, 그 자손도 제외한다.
  const created = [
    [10, 1, 500],
    [20, 10, 600],
    [90, 10, 100],
    [91, 90, 700],
  ];
  assert.deepEqual([...familyOf(10, created)], [10, 20]);
  const table = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:1F90 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000 0 111 1',
    '   1: 0100007F:C350 0100007F:1F90 01 00000000:00000000 00:00000000 00000000  1000 0 222 1',
  ].join('\n');
  assert.equal(socketInode(table, 50000, 8080), '222');
  assert.equal(socketInode(table, 50001, 8080), undefined);
});

describe('중계와 schema engine', { skip: !openssl && 'openssl 없음' }, () => {
  let work, key, cert;

  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-migrate-test-'));
    const keyFile = path.join(work, 'key.pem');
    const certFile = path.join(work, 'cert.pem');
    const made = spawnSync(openssl, [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
      '-keyout',
      keyFile,
      '-out',
      certFile,
    ]);
    assert.equal(made.status, 0, String(made.stderr));
    key = fs.readFileSync(keyFile);
    cert = fs.readFileSync(certFile);
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  const connect = (relay, password = relay.local.password) =>
    mariadb.createConnection({
      host: '127.0.0.1',
      port: relay.port,
      user: relay.local.user,
      password,
      database: 'test',
      connectTimeout: 5000,
    });

  async function withRelay(server, options, work) {
    const relay = await startRelay({
      upstream: { host: 'localhost', port: server.port },
      user: 'pre.root',
      password: ROOT_PASSWORD,
      ...options,
    });
    try {
      await work(relay);
    } finally {
      await relay.close();
      await server.close();
    }
  }

  test('일회용 비밀번호가 틀리면 DB에 인증하지 않는다', async () => {
    const server = await fakeServer({ key, cert });
    await withRelay(server, { ca: cert }, async (relay) => {
      await assert.rejects(connect(relay, 'wrong'), /relay/);
      await assert.rejects(connect(relay, ROOT_PASSWORD), /relay/);
      assert.equal(server.log.authBytes, 0);
    });
  });

  test('정한 수를 넘는 연결은 거부하고 재사용도 막는다', async () => {
    const server = await fakeServer({ key, cert });
    await withRelay(server, { ca: cert }, async (relay) => {
      const first = await connect(relay);
      await assert.rejects(connect(relay), /relay/);
      await first.query('DO 1');
      await first.end();
      await assert.rejects(connect(relay), /relay/);
      assert.deepEqual(server.log.users, ['pre.root']);
      assert.match(relay.errors.join(), /허용한 연결 수/);
      assert.equal(relay.rejected, true);
    });
  });

  test('신뢰하지 않는 인증서, TLS 없는 서버에는 인증값을 보내지 않는다', async () => {
    for (const [options, serverOptions, message] of [
      [{}, {}, /TLS 검증/],
      [{ ca: cert }, { offerTls: false }, /TLS를 지원하지/],
    ]) {
      const server = await fakeServer({ key, cert, ...serverOptions });
      await withRelay(server, options, async (relay) => {
        await assert.rejects(connect(relay));
        assert.match(relay.errors.join(), message);
        assert.equal(server.log.authBytes, 0);
      });
    }
  });

  test('인증서의 이름과 다른 주소를 거부한다', async () => {
    const server = await fakeServer({ key, cert });
    await withRelay(
      server,
      { ca: cert, upstream: { host: '127.0.0.1', port: server.port } },
      async (relay) => {
        await assert.rejects(connect(relay));
        assert.match(relay.errors.join(), /TLS 검증/);
        assert.equal(server.log.authBytes, 0);
      },
    );
  });

  const run = async (server, extra = {}) => {
    const script = path.join(work, 'check.sql');
    fs.writeFileSync(script, 'SELECT 1 /* erp-migrate-test */;\n');
    return runMigration({
      argv: ['execute', '--file', script],
      password: ROOT_PASSWORD,
      env: { ...process.env, DATABASE_URL: url('localhost', server.port) },
      ca: cert,
      stdio: 'pipe',
      // 멈추면 자식을 끝내 시험이 실패로 끝나게 한다.
      signal: AbortSignal.timeout(60_000),
      ...extra,
    });
  };

  test('실제 schema engine: root 비밀번호가 어느 명령줄에도 없이 실행된다', async () => {
    let lines = '';
    const db = migrationDb();
    const server = await fakeServer({
      key,
      cert,
      respond: (sql, values) => {
        if (sql.includes('erp-migrate-test')) lines = commandLines();
        return db.respond(sql, values);
      },
    });
    try {
      const result = await run(server);
      assert.equal(result.code, 0, result.output + JSON.stringify(server.log.queries));
      // 종료 코드만으로는 부족하다. 실행했다는 메시지와 서버가 받은 문장을 함께 본다.
      assert.match(result.output, /Script executed successfully/);
      assert.deepEqual([...new Set(server.log.users)], ['pre.root']);
      assert.ok(server.log.queries.some((sql) => sql.includes('erp-migrate-test')));

      // engine의 인자를 실제로 읽었는지 확인한 뒤, 비밀번호가 없는지 본다.
      assert.match(lines, /--datasource.*mysql:\/\/relay:[0-9a-f]{48}@127\.0\.0\.1/);
      assert.match(lines, /--datasource.*prefer_socket=false/);
      for (const secret of [ROOT_PASSWORD, encodeURIComponent(ROOT_PASSWORD), DEV_PASSWORD]) {
        assert.ok(!lines.includes(secret), '명령줄에 비밀번호');
        assert.ok(!result.output.includes(secret), '출력에 비밀번호');
      }
      assert.ok(!lines.includes('R00t p@ss'), '명령줄에 비밀번호 일부');
    } finally {
      await server.close();
    }
  });

  test('실제 schema engine: DB 오류와 인증 실패는 실패 코드로 전달된다', async () => {
    const db = migrationDb();
    db.failOn = 'erp-migrate-test';
    const server = await fakeServer({ key, cert, respond: db.respond });
    try {
      const failed = await run(server);
      assert.notEqual(failed.code, 0);
      assert.match(failed.output, /fake syntax error/);
      const denied = await run(server, { password: 'wrong-root' });
      assert.notEqual(denied.code, 0);
      for (const text of [failed.output, denied.output]) {
        assert.ok(!text.includes(ROOT_PASSWORD) && !text.includes(DEV_PASSWORD));
      }
    } finally {
      await server.close();
    }
  });

  // 차단을 푼 뒤 첫 실제 실행이 될 명령이다.
  test('실제 schema engine: 저장소 schema의 status는 DB에 쓰지 않는다', async () => {
    const db = migrationDb();
    const server = await fakeServer({ key, cert, respond: db.respond });
    try {
      const result = await run(server, { argv: ['status'] });
      assert.deepEqual(result.relayErrors, [], result.output);
      assert.ok(result.connections >= 1, result.output);
      assert.ok(server.log.queries.length > 0);
      for (const sql of server.log.queries) {
        assert.match(sql, /^\s*(SELECT|SHOW)\b/i, result.output);
      }
      assert.equal(db.tables.size, 0);
    } finally {
      await server.close();
    }
  });

  test('서버가 로컬 소켓 경로를 알려도 engine은 중계만 쓴다', async () => {
    const local =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\erp-migrate-${randomBytes(6).toString('hex')}`
        : path.join(work, 'decoy.sock');
    let decoyConnections = 0;
    const decoy = net.createServer((socket) => {
      decoyConnections += 1;
      socket.destroy();
    });
    await new Promise((resolve) => decoy.listen(local, resolve));
    const db = migrationDb();
    db.socket = local;
    const server = await fakeServer({ key, cert, respond: db.respond });
    try {
      const result = await run(server);
      assert.equal(result.code, 0, result.output);
      assert.match(result.output, /Script executed successfully/);
      assert.equal(decoyConnections, 0);
    } finally {
      await server.close();
      await new Promise((resolve) => decoy.close(resolve));
    }
  });

  test('Prisma의 자손이 아닌 프로세스는 일회용 비밀번호를 알아도 거부한다', async () => {
    // 아무것도 접속하지 않는 다른 프로세스를 실행기의 자식으로 본다.
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    const server = await fakeServer({ key, cert });
    try {
      await withRelay(
        server,
        { ca: cert, verifyPeer: (peer, own) => ownedBy(other.pid, peer, own) },
        async (relay) => {
          await assert.rejects(connect(relay), /relay/);
          assert.equal(relay.rejected, true);
          assert.equal(relay.connections, 0);
          assert.equal(server.log.authBytes, 0);
        },
      );
      // 같은 확인이 접속한 프로세스 자신에는 참이어야 한다.
      const again = await fakeServer({ key, cert });
      await withRelay(
        again,
        { ca: cert, verifyPeer: (peer, own) => ownedBy(process.pid, peer, own) },
        async (relay) => await (await connect(relay)).end(),
      );
    } finally {
      other.kill();
    }
  });

  const NAME = '20270101000000_trial';
  const projects = () => {
    const dir = fs.mkdtempSync(path.join(work, 'project-'));
    fs.writeFileSync(path.join(dir, 'schema.prisma'), 'datasource db {\n  provider = "mysql"\n}\n');
    fs.mkdirSync(path.join(dir, 'migrations', NAME), { recursive: true });
    fs.writeFileSync(path.join(dir, 'migrations', 'migration_lock.toml'), 'provider = "mysql"\n');
    fs.writeFileSync(
      path.join(dir, 'migrations', NAME, 'migration.sql'),
      'CREATE TABLE erp_trial (id INT PRIMARY KEY);\n',
    );
    return path.join(dir, 'schema.prisma');
  };

  test('실제 schema engine: deploy·status·resolve 전체 흐름과 연결 수', async () => {
    const db = migrationDb();
    const server = await fakeServer({ key, cert, respond: db.respond });
    const schema = projects();
    // 명령 하나가 여는 연결은 정확히 2개다. 적으면 남는 자리가 생기므로 같은지 본다.
    const command = async (argv, code, output) => {
      const result = await run(server, { argv: [...argv, '--schema', schema] });
      assert.equal(result.code === 0, code === 0, result.output);
      assert.match(result.output, output);
      assert.deepEqual(result.relayErrors, []);
      assert.equal(result.connections, 2, argv.join(' '));
      for (const secret of [ROOT_PASSWORD, DEV_PASSWORD])
        assert.ok(!result.output.includes(secret));
    };
    try {
      await command(['status'], 1, /have not yet been applied/);
      db.failOn = 'erp_trial';
      await command(['deploy'], 1, /P3018/);
      await command(['status'], 1, /have failed/);
      await command(['deploy'], 1, /P3009/);
      await command(['resolve', '--rolled-back', NAME], 0, /marked as rolled back/);
      db.failOn = undefined;
      await command(['deploy'], 0, /successfully applied/);
      await command(['deploy'], 0, /No pending migrations/);
      await command(['status'], 0, /up to date/);
      await command(['resolve', '--applied', NAME], 1, /P3008/);
      db.history.length = 0;
      await command(['resolve', '--applied', NAME], 0, /marked as applied/);
      assert.deepEqual([...new Set(server.log.users)], ['pre.root']);
    } finally {
      await server.close();
    }
  });

  const refused = (port) =>
    new Promise((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('error', (error) => resolve(error.code));
      socket.once('connect', () => {
        socket.destroy();
        resolve('connected');
      });
    });

  test('DB 연결이 중간에 끊기면 실패하고 중계를 남기지 않는다', async () => {
    const db = migrationDb();
    const server = await fakeServer({
      key,
      cert,
      respond: (sql, values) =>
        sql.startsWith('CREATE TABLE erp_trial') ? { close: true } : db.respond(sql, values),
    });
    const listeners = process.listenerCount('SIGINT') + process.listenerCount('SIGTERM');
    try {
      const result = await run(server, { argv: ['deploy', '--schema', projects()] });
      assert.notEqual(result.code, 0);
      assert.ok(!result.output.includes(ROOT_PASSWORD));
      assert.equal(await refused(result.port), 'ECONNREFUSED');
      assert.equal(process.listenerCount('SIGINT') + process.listenerCount('SIGTERM'), listeners);
    } finally {
      await server.close();
    }
  });

  test('먼저 접속한 프로세스가 있으면 실행이 실패하고 그 세션도 끊는다', async () => {
    let intruder;
    let closed = false;
    const server = await fakeServer({ key, cert, respond: migrationDb().respond });
    // engine보다 먼저 접속하려면 포트와 일회용 비밀번호를 명령줄에서 읽어야 한다.
    // 실행 순서를 고정하려고 중계를 직접 만들어 같은 상황을 만든다.
    const relay = await startRelay({
      upstream: { host: 'localhost', port: server.port },
      user: 'pre.root',
      password: ROOT_PASSWORD,
      ca: cert,
      limit: 2,
    });
    try {
      intruder = await connect(relay);
      intruder.on('error', () => (closed = true));
      await (await connect(relay)).end();
      await assert.rejects(connect(relay), /relay/);
      assert.equal(relay.rejected, true);
    } finally {
      await relay.close();
      await server.close();
    }
    await until(() => closed, '먼저 접속한 세션이 남았다');
    assert.equal(intruder.isValid(), false);
  });

  test('일회용 비밀번호는 실행마다 다르고 닫은 중계는 접속을 받지 않는다', async () => {
    const options = { upstream: { host: 'localhost', port: 1 }, user: 'u', password: 'p' };
    const first = await startRelay(options);
    const second = await startRelay(options);
    assert.notEqual(first.local.password, second.local.password);
    await first.close();
    await second.close();
    assert.equal(await refused(first.port), 'ECONNREFUSED');
  });

  test('TLS 협상 중에 끊겨도 멈추지 않는다', async () => {
    const server = await fakeServer({ key, cert, dropTls: true });
    await withRelay(server, { ca: cert }, async (relay) => {
      await assert.rejects(connect(relay));
      await until(() => relay.errors.length > 0, '오류가 없다');
      assert.equal(server.log.authBytes, 0);
    });
  });

  test('인증하지 않은 접속은 동시에 8개까지만 받는다', async () => {
    const server = await fakeServer({ key, cert });
    await withRelay(server, { ca: cert }, async (relay) => {
      const open = () =>
        new Promise((resolve) => {
          const socket = net.connect({ host: '127.0.0.1', port: relay.port });
          socket.on('error', () => resolve(false));
          socket.once('data', () => resolve(true));
          socket.once('close', () => resolve(false));
        });
      const results = [];
      for (let i = 0; i < 9; i += 1) results.push(await open());
      assert.deepEqual(results, [...Array(8).fill(true), false]);
      assert.equal(server.log.authBytes, 0);
    });
  });

  test('DB에 접속할 수 없으면 실패한다', async () => {
    const server = await fakeServer({ key, cert });
    const port = server.port;
    await server.close();
    const relay = await startRelay({
      upstream: { host: 'localhost', port },
      user: 'pre.root',
      password: ROOT_PASSWORD,
    });
    try {
      await assert.rejects(connect(relay));
      assert.match(relay.errors.join(), /DB 접속 오류/);
    } finally {
      await relay.close();
    }
  });

  test('실행기를 강제 종료하면 engine과 DB 연결이 남지 않는다', async () => {
    const db = migrationDb();
    let reached;
    const stalled = new Promise((resolve) => (reached = resolve));
    const server = await fakeServer({
      key,
      cert,
      respond: (sql, values) => {
        if (!sql.startsWith('CREATE TABLE erp_trial')) return db.respond(sql, values);
        reached();
        return new Promise(() => {}); // 응답하지 않는다.
      },
    });
    const runner = path.join(work, 'runner.mjs');
    fs.writeFileSync(
      runner,
      `import fs from 'node:fs';
import { runMigration } from ${JSON.stringify(new URL('./migrate.mjs', import.meta.url).href)};
const result = await runMigration({ argv: ['deploy', '--schema', process.argv[2]],
  password: process.env.PW, ca: fs.readFileSync(process.argv[3]), stdio: 'pipe' });
console.log(result.code, result.relayErrors, result.output);
`,
    );
    // 이 실행의 engine만 고를 수 있게 DB 이름을 새로 만든다.
    const marker = `erp_kill_${randomBytes(6).toString('hex')}`;
    const engines = () =>
      commandLines()
        .split('\n')
        .filter((line) => line.includes(marker))
        .map((line) => line.replace(/relay:[0-9a-f]+/g, 'relay:<otp>').slice(0, 300));
    const child = spawn(process.execPath, [runner, projects(), path.join(work, 'cert.pem')], {
      env: {
        ...process.env,
        PW: ROOT_PASSWORD,
        DATABASE_URL: url('localhost', server.port).replace(/test$/, marker),
      },
      stdio: 'pipe',
    });
    let runnerOutput = '';
    child.stdout.on('data', (chunk) => (runnerOutput += chunk));
    child.stderr.on('data', (chunk) => (runnerOutput += chunk));
    const exited = new Promise((resolve) => child.once('close', resolve));
    let deadline;
    try {
      await Promise.race([
        stalled,
        exited.then(() => assert.fail(`engine이 SQL에 닿기 전에 끝났다: ${runnerOutput}`)),
        new Promise((_, reject) => {
          deadline = setTimeout(
            () => reject(new Error(`SQL에 닿지 않았다: ${runnerOutput}`)),
            60_000,
          );
        }),
      ]);
      assert.ok(engines().length > 0, 'engine 실행 확인');
      child.kill('SIGKILL');
      await until(
        () => engines().length === 0,
        () => `engine이 남아 있다: ${engines().join(' | ')}`,
      );
      await until(
        () => server.log.events.filter((e) => e.startsWith('close')).length === 2,
        'DB 연결이 남아 있다',
      );
    } finally {
      clearTimeout(deadline);
      child.kill('SIGKILL');
      await server.close();
    }
  });
});

async function until(condition, message) {
  for (let i = 0; i < 60; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.fail(typeof message === 'function' ? message() : message);
}
