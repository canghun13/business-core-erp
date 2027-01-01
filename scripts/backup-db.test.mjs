// 더미 도구와 더미 접속값만 쓴다. DB에 접속하지 않는다.
// 실제 age·sops·mysqldump가 있으면 추가 항목을 실행하고, 없으면 건너뛴다.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BackupError,
  findTools,
  inspectBackup,
  parseDatabaseUrl,
  retention,
  runBackup as run,
} from './backup-db.mjs';

const runBackup = (options) => run({ kind: 'weekly', writesStopped: true, ...options });
const SCRIPT = fileURLToPath(new URL('./backup-db.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PASSWORD = `p@ss:${randomBytes(6).toString('hex')}`;
const RECIPIENTS = [`age1${'q'.repeat(58)}`, `age1${'p'.repeat(58)}`].join(',');
const HAS_MARKER = '-- Dump completed on 2027-01-01  0:00:00';

// 동작은 DB 이름으로 고른다. 받은 인자와 환경 변수 이름을 덤프 내용에 적는다.
const FAKE_DUMP = `
const args = process.argv.slice(2);
const mode = args.at(-1);
const ca = args.find((a) => a.startsWith('--ssl-ca=')).slice('--ssl-ca='.length);
const fs = await import('node:fs');
process.stdout.write('-- ARGS ' + JSON.stringify(args) + '\\n');
process.stdout.write('-- ENV ' + JSON.stringify(Object.keys(process.env)) + '\\n');
process.stdout.write('-- PWD_OK ' + (process.env.MYSQL_PWD !== undefined) + '\\n');
process.stdout.write('-- CA ' + (fs.readFileSync(ca, 'utf8').match(/BEGIN CERTIFICATE/g) ?? []).length + '\\n');
const line = "INSERT INTO t VALUES ('가나다 😀 " + 'x'.repeat(200) + "');\\n";
for (let i = 0; i < 20000; i++) {
  if (!process.stdout.write(line)) await new Promise((r) => process.stdout.once('drain', r));
}
if (mode === 'leak') {
  const arg = (name) => args.find((a) => a.startsWith(name)).slice(name.length);
  process.stderr.write('user ' + arg('--user=') + ' host ' + arg('--host=') + ' from 203.0.113.7\\n');
  process.stderr.write('Access denied for ' + process.env.MYSQL_PWD + ' / ' + encodeURIComponent(process.env.MYSQL_PWD) + '\\n');
  process.exitCode = 2;
} else if (mode === 'exit2') {
  process.exitCode = 2;
} else if (mode === 'hang') {
  // 계속 써야 실행기가 강제 종료됐을 때 파이프 오류로 함께 끝난다(Linux).
  setInterval(() => process.stdout.write('-- .\\n'), 100);
} else if (mode !== 'nomarker') {
  process.stderr.write('Warning: host ' + args.find((a) => a.startsWith('--host=')).slice(7) + '\\n');
  process.stdout.write('${HAS_MARKER}\\n');
}
`;

// 암호화하지 않고 옮겨 적기만 하는 age 대역. 라벨이 agefail이면 중간에 실패한다.
const FAKE_AGE = `
import fs from 'node:fs';
const out = process.argv[process.argv.indexOf('-o') + 1] ?? '';
if (process.env.MYSQL_PWD !== undefined || process.env.DATABASE_URL !== undefined) process.exit(9);
if (process.argv.includes('-d')) {
  process.stdout.write(fs.readFileSync(process.argv.at(-1)));
} else if (out.includes('agefail')) {
  process.stdin.once('data', () => process.exit(3));
} else {
  process.stdin.pipe(fs.createWriteStream(out));
}
`;

let work, dir, fakeDump, fakeAge;

const dummyUrl = (database = 'ok') =>
  `mysql://dummyprefix.erp_dev:${encodeURIComponent(PASSWORD)}@db.invalid:4000/${database}?sslaccept=strict`;

const environment = (database, extra = {}) => ({
  ...process.env,
  DATABASE_URL: dummyUrl(database),
  ERP_BACKUP_DIR: dir,
  ERP_BACKUP_RECIPIENTS: RECIPIENTS,
  ERP_MYSQLDUMP: fakeDump,
  ERP_AGE: fakeAge,
  MUST_NOT_LEAK: 'x',
  ...extra,
});

const files = () => fs.readdirSync(dir).sort();
const caDirs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('erp-backup-ca-'));
const backupFiles = (file) => [path.basename(file), `${path.basename(file)}.sha256`];
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

async function rejects(promise, pattern) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof BackupError, error.stack);
    assert.match(error.message, pattern);
    assert.ok(!error.message.includes(PASSWORD), '비밀번호 노출');
    assert.ok(!error.message.includes(encodeURIComponent(PASSWORD)), '비밀번호 노출');
    return true;
  });
}

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-backup-test-'));
  fakeDump = path.join(work, 'fake-dump.mjs');
  fakeAge = path.join(work, 'fake-age.mjs');
  fs.writeFileSync(fakeDump, FAKE_DUMP);
  fs.writeFileSync(fakeAge, FAKE_AGE);
});
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(work, '백업 폴더-'));
});
after(() => fs.rmSync(work, { recursive: true, force: true }));

describe('입력 검사', () => {
  test('형식 오류 메시지에 접속값을 담지 않는다', () => {
    for (const value of [`not a url ${PASSWORD}`, `mysql://u:%E0%A4%A@h.invalid/test`]) {
      assert.throws(
        () => parseDatabaseUrl(value),
        (error) => error instanceof BackupError && !error.message.includes(PASSWORD),
      );
    }
  });

  test('erp_dev가 아닌 계정과 이상한 DB 이름을 거부한다', () => {
    for (const value of [
      'mysql://root:x@h.invalid/test',
      'mysql://abc.root:x@h.invalid/test',
      'mysql://abc.erp_app:x@h.invalid/test',
      'mysql://erp_dev.admin:x@h.invalid/test',
      'mysql://a.erp_dev:x@h.invalid/--all-databases',
      'mysql://a.erp_dev:x@h.invalid/',
      'postgres://a.erp_dev:x@h.invalid/test',
    ]) {
      assert.throws(() => parseDatabaseUrl(value), BackupError, value);
    }
    assert.equal(parseDatabaseUrl('mysql://erp_dev:x@h.invalid/test').user, 'erp_dev');
  });

  test('수신자, 라벨, 보관 폴더를 검사한다', async () => {
    const bad = (extra, pattern, options) =>
      rejects(runBackup({ env: environment('ok', extra), ...options }), pattern);
    await bad({ ERP_BACKUP_RECIPIENTS: RECIPIENTS.split(',')[0] }, /둘 이상/);
    await bad({ ERP_BACKUP_RECIPIENTS: `AGE-SECRET-KEY-1AAAA,${RECIPIENTS}` }, /age 공개키/);
    await bad({}, /--label/, { kind: 'pre-change', label: '../x' });
    await bad({}, /--label/, { kind: 'pre-change' });
    await bad({}, /pre-change에만/, { label: 'x' });
    await bad({}, /--kind/, { kind: 'daily' });
    await bad({}, /--writes-stopped/, { writesStopped: false });
    fs.mkdirSync(path.join(work, 'repo', '.git'), { recursive: true });
    fs.mkdirSync(path.join(work, 'repo', 'sub'), { recursive: true });
    await bad({ ERP_BACKUP_DIR: path.join(work, 'repo', 'sub') }, /Git 작업 폴더 밖/);
    await bad({ ERP_BACKUP_DIR: '' }, /ERP_BACKUP_DIR가 없/);
    await bad({ ERP_BACKUP_DIR: path.join(dir, 'none') }, /폴더가 없/);
    await bad({ ERP_BACKUP_DIR: ROOT }, /Git 작업 폴더 밖/);
    await bad({ ERP_BACKUP_DIR: 'scripts' }, /Git 작업 폴더 밖/);
    await bad({ ERP_MYSQLDUMP: path.join(dir, 'none') }, /mysqldump 실행 파일/);
    assert.deepEqual(files(), []);
  });

  test('긴 양자내성 공개키를 받는다', async () => {
    const long = ['q', 'p'].map((c) => `age1pq1${c.repeat(1952)}`).join(',');
    await runBackup({ env: environment('ok', { ERP_BACKUP_RECIPIENTS: long }) });
    assert.equal(files().length, 2);
  });

  test('상대 경로는 저장소 루트 기준이다', () => {
    const relative = path.relative(ROOT, fakeDump);
    const tools = findTools({ ERP_MYSQLDUMP: relative, ERP_AGE: path.relative(ROOT, fakeAge) });
    // 임시 폴더가 다른 드라이브면 relative는 절대 경로가 되며 그대로 해석된다.
    assert.equal(tools.mysqldump.args[0], path.resolve(ROOT, relative));
  });
});

describe('실행', () => {
  test('성공: 최종 파일만 남고 해시가 맞는다', async () => {
    const before = caDirs();
    const result = await runBackup({
      env: environment('ok'),
      kind: 'pre-change',
      label: 'add_item',
    });
    const name = path.basename(result.file);
    assert.deepEqual(files(), [name, `${name}.sha256`]);
    assert.match(path.basename(result.file), /^erp-\d{8}T\d{6}Z-pre-change-add_item\.sql\.age$/);
    const content = fs.readFileSync(result.file);
    assert.equal(result.warnings, 'Warning: host ***');
    assert.equal(content.length, result.bytes);
    assert.equal(sha256(content), result.plainSha256);
    assert.equal(sha256(content), result.sha256);
    assert.equal(
      fs.readFileSync(`${result.file}.sha256`, 'utf8'),
      `${result.sha256}  ${name}\n# plain-sha256 ${result.plainSha256}\n`,
    );
    assert.deepEqual(caDirs(), before);

    const text = content.toString('utf8');
    const args = JSON.parse(text.match(/^-- ARGS (.*)$/m)[1]);
    const envNames = JSON.parse(text.match(/^-- ENV (.*)$/m)[1]).map((n) => n.toUpperCase());
    assert.deepEqual(args.slice(0, 2), ['--no-defaults', '--no-login-paths']);
    assert.ok(args.includes('--ssl-mode=VERIFY_IDENTITY'));
    assert.ok(!args.includes('--single-transaction'));
    assert.ok(!args.some((arg) => /^--(lock-|single-)/.test(arg)));
    assert.ok(args.includes('--skip-lock-tables'));
    // 인자 하나로 전달돼야 하며(셸 없음), 접속할 때 한 번 읽기 시점을 고정한다.
    assert.deepEqual(
      args.filter((arg) => arg.startsWith('--init-command')),
      ['--init-command=SET SESSION tidb_snapshot = NOW(6) - INTERVAL 1 SECOND'],
    );
    assert.ok(!args.some((arg) => arg.includes(PASSWORD) || arg.startsWith('--password')));
    assert.ok(envNames.includes('MYSQL_PWD'));
    for (const name of ['DATABASE_URL', 'MUST_NOT_LEAK', 'ERP_BACKUP_DIR']) {
      assert.ok(!envNames.includes(name), name);
    }
    assert.match(text, /^-- CA [1-9]\d+$/m);
  });

  for (const [database, label, pattern] of [
    ['exit2', undefined, /mysqldump: 종료 코드 2/],
    ['nomarker', undefined, /완료 표시/],
    ['ok', 'agefail', /age: 종료 코드 3/],
    [
      'leak',
      undefined,
      /user \*\*\*\.erp_dev host \*\*\* from \*\*\*\nAccess denied for \*\*\* \/ \*\*\*/,
    ],
  ]) {
    test(`실패(${label ?? database}): 파일을 남기지 않는다`, async () => {
      const before = caDirs();
      const kind = label ? 'pre-change' : 'weekly';
      await rejects(runBackup({ env: environment(database), kind, label }), pattern);
      assert.deepEqual(files(), []);
      assert.deepEqual(caDirs(), before);
    });
  }

  test('중단하면 프로세스를 끝내고 파일을 지운다', async () => {
    const controller = new AbortController();
    const running = runBackup({ env: environment('hang'), signal: controller.signal });
    setTimeout(() => controller.abort(), 1500);
    await rejects(running, /중단/);
    assert.deepEqual(files(), []);
  });

  test('같은 이름의 백업을 덮어쓰지 않는다', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const { file } = await runBackup({ env: environment('ok'), now });
    const original = fs.readFileSync(file);
    await rejects(runBackup({ env: environment('ok'), now }), /같은 이름/);
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual(files(), backupFiles(file));
  });

  test('실행 중인 잠금은 거부하고 .partial을 건드리지 않는다', async () => {
    fs.writeFileSync(path.join(dir, 'erp-backup.lock'), String(process.pid));
    fs.writeFileSync(path.join(dir, 'erp-x.sql.aaaa.age.partial'), 'x');
    await rejects(runBackup({ env: environment('ok') }), /다른 백업/);
    assert.deepEqual(files(), ['erp-backup.lock', 'erp-x.sql.aaaa.age.partial']);
  });

  test('죽은 실행의 잠금과 .partial만 정리한다', async () => {
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    fs.writeFileSync(path.join(dir, 'erp-backup.lock'), String(dead));
    fs.writeFileSync(path.join(dir, 'erp-x.sql.aaaa.age.partial'), 'x');
    fs.writeFileSync(path.join(dir, 'keep.partial'), 'x');
    const { file } = await runBackup({ env: environment('ok') });
    assert.deepEqual(files(), [...backupFiles(file), 'keep.partial'].sort());
  });

  test('CLI: 성공과 실패의 종료 코드, 출력에 접속값 없음', () => {
    for (const [database, status] of [
      ['ok', 0],
      ['leak', 1],
    ]) {
      const result = spawnSync(process.execPath, [SCRIPT, '--kind', 'weekly', '--writes-stopped'], {
        env: environment(database),
        encoding: 'utf8',
        cwd: work,
      });
      assert.equal(result.status, status, result.stderr);
      const output = result.stdout + result.stderr;
      assert.ok(!output.includes(PASSWORD) && !output.includes(encodeURIComponent(PASSWORD)));
    }
  });

  // Windows에서는 다른 프로세스가 신호를 보낼 수 없어(강제 종료가 된다) 건너뛴다.
  for (const name of ['SIGINT', 'SIGTERM']) {
    test(`CLI: ${name}를 받으면 정리한다`, { skip: process.platform === 'win32' }, async () => {
      const child = spawn(process.execPath, [SCRIPT, '--kind', 'weekly', '--writes-stopped'], {
        env: environment('hang'),
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      child.kill(name);
      const code = await new Promise((resolve) => child.once('close', resolve));
      assert.equal(code, 1);
      assert.deepEqual(files(), []);
    });
  }

  test('CLI: 강제 종료로 남은 파일은 다음 실행이 지운다', async () => {
    const before = caDirs();
    const child = spawn(process.execPath, [SCRIPT, '--kind', 'weekly', '--writes-stopped'], {
      env: environment('hang'),
      stdio: 'ignore',
    });
    await new Promise((resolve) => setTimeout(resolve, 2000));
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('close', resolve));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.ok(files().every((n) => n === 'erp-backup.lock' || n.endsWith('.age.partial')));
    const { file } = await runBackup({ env: environment('ok') });
    assert.deepEqual(files(), backupFiles(file));
    assert.deepEqual(caDirs(), before);
  });
});

describe('확인과 보존', () => {
  const inspectEnv = () => ({ ERP_AGE: fakeAge, ERP_AGE_IDENTITY: fakeAge });

  test('inspect: 체크섬을 확인하고 테이블별 행 수를 센다', async () => {
    const plain = [
      'CREATE TABLE `빈_표` (',
      'CREATE TABLE `t` (',
      "INSERT INTO `t` VALUES (1,'a\\nINSERT INTO `x`');",
      "INSERT INTO `t` VALUES (2,'가');",
      HAS_MARKER,
      '',
    ].join('\n');
    const file = path.join(dir, 'erp-20270101T000000Z-weekly.sql.age');
    const write = (content, checksum = content) => {
      fs.writeFileSync(file, content);
      const hash = sha256(Buffer.from(checksum));
      fs.writeFileSync(`${file}.sha256`, `${hash}  x\n# plain-sha256 ${hash}\n`);
    };
    write(plain);
    assert.deepEqual(await inspectBackup(file, { env: inspectEnv() }), [
      { name: '빈_표', rows: 0 },
      { name: 't', rows: 2 },
    ]);
    write('-- empty\n' + HAS_MARKER + '\n');
    assert.deepEqual(await inspectBackup(file, { env: inspectEnv() }), []);
    write(plain, 'other');
    await rejects(inspectBackup(file, { env: inspectEnv() }), /SHA-256/);
    write('-- cut\n');
    await rejects(inspectBackup(file, { env: inspectEnv() }), /완료 표시/);
    fs.rmSync(`${file}.sha256`);
    await rejects(inspectBackup(file, { env: inspectEnv() }), /체크섬 파일/);
  });

  test('retention: 분류만 하고 지우지 않는다', async () => {
    const add = (name, { content = name, verified } = {}) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, content);
      fs.writeFileSync(
        `${file}.sha256`,
        `${sha256(name)}  ${name}\n# plain-sha256 ${sha256('')}\n`,
      );
      if (verified) fs.writeFileSync(`${file}.verified`, `${verified}\n`);
    };
    for (let day = 1; day <= 5; day++) add(`erp-2027010${day}T000000Z-weekly.sql.age`);
    add('erp-20270106T000000Z-weekly.sql.age', { content: 'damaged' });
    add('erp-20270101T000000Z-pre-change-none.sql.age');
    add('erp-20270101T000000Z-pre-change-old.sql.age', { verified: '2027-01-01' });
    add('erp-20270101T000000Z-pre-change-new.sql.age', { verified: '2027-01-02' });
    const before = files();
    const report = await retention({
      env: { ERP_BACKUP_DIR: dir },
      now: new Date('2027-02-01T00:00:00Z'),
    });
    const status = Object.fromEntries(report.map((r) => [r.name.slice(4, -8), r.status]));
    assert.match(status['20270106T000000Z-weekly'], /^확인 필요/);
    assert.match(status['20270102T000000Z-weekly'], /^보관/);
    assert.match(status['20270101T000000Z-weekly'], /^정리 후보/);
    assert.match(status['20270101T000000Z-pre-change-none'], /^보관/);
    assert.match(status['20270101T000000Z-pre-change-old'], /^정리 후보/);
    assert.match(status['20270101T000000Z-pre-change-new'], /^보관/);
    assert.deepEqual(files(), before);
  });
});

const installed = (command) => spawnSync(command, ['--version']).status === 0;
const HAS_AGE = installed('age') && installed('age-keygen');

describe('실제 age', { skip: !HAS_AGE && 'age 없음' }, () => {
  let keys, recipients;
  before(() => {
    keys = ['a', 'b', 'c'].map((name) => {
      const file = path.join(work, `${name}.key`);
      assert.equal(spawnSync('age-keygen', ['-o', file]).status, 0);
      return {
        file,
        public: fs.readFileSync(file, 'utf8').match(/public key: (age1[0-9a-z]+)/)[1],
      };
    });
    recipients = `${keys[0].public},${keys[1].public}`;
  });

  const decrypt = (key, file) =>
    spawnSync('age', ['-d', '-i', key.file, file], { maxBuffer: 64 * 1024 * 1024 });
  const realAge = () => environment('ok', { ERP_AGE: '', ERP_BACKUP_RECIPIENTS: recipients });

  test('두 키 모두 복호화하고, 다른 키·변조·잘림은 실패한다', async () => {
    const result = await runBackup({ env: realAge() });
    const cipher = fs.readFileSync(result.file);
    assert.equal(sha256(cipher), result.sha256);
    assert.ok(!cipher.includes('INSERT INTO'), '평문 노출');
    for (const key of keys.slice(0, 2)) {
      const plain = decrypt(key, result.file);
      assert.equal(plain.status, 0, String(plain.stderr));
      assert.equal(sha256(plain.stdout), result.plainSha256);
    }
    assert.notEqual(decrypt(keys[2], result.file).status, 0);
    const env = { ...process.env, ERP_AGE: '', ERP_AGE_IDENTITY: keys[0].file };
    assert.deepEqual(await inspectBackup(result.file, { env }), []);

    const damaged = path.join(work, 'damaged.age');
    const flipped = Buffer.from(cipher);
    flipped[flipped.length - 100] ^= 1;
    for (const data of [flipped, cipher.subarray(0, cipher.length - 100)]) {
      fs.writeFileSync(damaged, data);
      assert.notEqual(decrypt(keys[0], damaged).status, 0);
    }
  });

  const HAS_SOPS = installed('sops');
  test('sops exec-env로 주입한 더미 값으로 실행한다', { skip: !HAS_SOPS && 'sops 없음' }, () => {
    const plain = path.join(work, 'dummy.env');
    const encrypted = path.join(work, 'dummy.enc.env');
    fs.writeFileSync(plain, `DATABASE_URL=${dummyUrl('ok')}\n`);
    const sops = (args, env = process.env) =>
      spawnSync('sops', args, { encoding: 'utf8', env, cwd: ROOT });
    const made = sops(['encrypt', '--age', keys[0].public, '--output', encrypted, plain]);
    assert.equal(made.status, 0, made.stderr);
    fs.rmSync(plain);

    const env = { ...realAge(), SOPS_AGE_KEY_FILE: keys[0].file };
    delete env.DATABASE_URL;
    const result = sops(
      ['exec-env', encrypted, 'node scripts/backup-db.mjs --kind weekly --writes-stopped'],
      env,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!(result.stdout + result.stderr).includes(PASSWORD));
    assert.equal(files().filter((n) => n.endsWith('.sql.age')).length, 1);
  });
});

const REAL_DUMP = path.resolve(
  ROOT,
  '..',
  'erp-tools',
  'mysql-8.4',
  'bin',
  process.platform === 'win32' ? 'mysqldump.exe' : 'mysqldump',
);

describe('실제 mysqldump', { skip: !fs.existsSync(REAL_DUMP) && 'mysqldump 없음' }, () => {
  test('해석되지 않는 호스트: 옵션을 받아들이고, 접속에 실패하면 파일이 없다', async () => {
    const env = environment('test', { ERP_MYSQLDUMP: '' });
    await rejects(runBackup({ env }), /Unknown MySQL server host/);
    assert.deepEqual(files(), []);
  });
});
