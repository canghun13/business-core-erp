// DB 논리 백업: mysqldump → age. 평문은 파일로 쓰지 않는다. 절차는 docs/architecture/09-operations.md 8절.
//   node scripts/backup-db.mjs --check            도구 탐색과 버전 확인. 접속 정보를 읽지 않는다.
//   node scripts/backup-db.mjs --kind weekly --writes-stopped   주간 백업. DATABASE_URL은 sops exec-env로 주입한다.
//   node scripts/backup-db.mjs --kind pre-change --label <이름> --writes-stopped   위험 변경 전 백업
//   node scripts/backup-db.mjs --inspect <파일>   복호화해 체크섬·완료 표시·테이블별 행 수 확인
//   node scripts/backup-db.mjs --retention        보존 대상과 정리 후보 조회. 지우지 않는다.
//
// 환경 설정(상대 경로는 저장소 루트 기준)
//   ERP_BACKUP_DIR         Git 작업 폴더 밖의 기존 폴더. 필수이며 기본값이 없다.
//   ERP_BACKUP_RECIPIENTS  age 공개키 둘 이상(쉼표 구분). 백업에만 쓴다.
//   ERP_AGE_IDENTITY       이 PC의 age 개인키 파일 위치. --inspect에만 쓴다.
//   ERP_MYSQLDUMP, ERP_AGE 실행 파일 위치. 없으면 ../erp-tools/와 PATH에서 찾는다.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import tls from 'node:tls';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

// 백업은 업무 계정으로만 한다(ADR-0011). TiDB Cloud의 계정 이름은 `<접두어>.<이름>`이다.
const ACCOUNT = 'erp_dev';
const KEEP_WEEKLY = 4;
const KEEP_DAYS_AFTER_VERIFIED = 30;
const BACKUP_NAME = /^erp-(\d{8}T\d{6}Z)-(weekly|pre-change-[A-Za-z0-9_-]{1,80})\.sql\.age$/;
const COMPLETED = '-- Dump completed';
// MySQL 호환 서버에 공통인 덤프 옵션.
const COMMON_DUMP_ARGS = [
  '--ssl-mode=VERIFY_IDENTITY',
  '--no-tablespaces',
  '--skip-lock-tables',
  '--skip-triggers',
  '--set-gtid-purged=OFF',
  '--column-statistics=0',
  '--skip-extended-insert', // 한 줄에 한 행. --inspect가 행 수를 센다.
];
// TiDB 전용: 접속 직후 세션의 읽기 시점을 고정한다. TiDB에서는 --single-transaction이 성립하지 않는다.
// 설정이 거부되면 접속이 실패하므로 스냅샷 없이 덤프하지 않는다. MySQL 서버에서도 실패한다.
// 서버를 옮기면 이 목록만 바꾼다(09 8절).
const TIDB_SNAPSHOT_ARGS = [
  '--init-command=SET SESSION tidb_snapshot = NOW(6) - INTERVAL 1 SECOND',
];
const LOCK_NAME = 'erp-backup.lock';
const CA_PREFIX = 'erp-backup-ca-';
const PARTIAL = /^erp-.*\.(age|sha256)\.partial$/;

/** 메시지에 접속값을 넣지 않는 오류. */
export class BackupError extends Error {}

const fail = (message) => {
  throw new BackupError(message);
};

export function parseDatabaseUrl(value) {
  if (!value) fail('DATABASE_URL이 없습니다. sops exec-env로 주입합니다.');
  let url, user, password, database;
  try {
    url = new URL(value);
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {
    // 원래 오류는 입력값을 담고 있어 버린다.
    fail('DATABASE_URL의 형식이 올바르지 않습니다.');
  }
  if (url.protocol !== 'mysql:' || !url.hostname || !user || !password) {
    fail('DATABASE_URL에 mysql 프로토콜, 호스트, 계정, 비밀번호가 있어야 합니다.');
  }
  if (!/^[A-Za-z0-9_]+$/.test(database)) fail('DATABASE_URL의 DB 이름이 올바르지 않습니다.');
  if (user.split('.').pop() !== ACCOUNT)
    fail(`백업은 ${ACCOUNT} 계정으로만 합니다. 접속하지 않았습니다.`);
  return { host: url.hostname, port: url.port || '3306', user, password, database };
}

function parseRecipients(value) {
  const keys = [...new Set((value ?? '').split(',').map((key) => key.trim()))].filter(Boolean);
  // X25519 키는 62자, 양자내성(age1pq1…) 키는 약 2,000자다. 체크섬은 age가 확인한다.
  // 개인키를 잘못 넣었을 수 있으므로 값을 출력하지 않는다.
  if (keys.length < 2 || !keys.every((key) => /^age1[0-9a-z]{58,4000}$/.test(key))) {
    fail('ERP_BACKUP_RECIPIENTS에 서로 다른 age 공개키(age1…)가 둘 이상 있어야 합니다.');
  }
  return keys;
}

const isFile = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

/** 실행 파일을 { command, args }로 돌려준다. .mjs는 지금의 Node로 실행한다(대역 도구). */
function tool(file, label) {
  if (!file || !isFile(file)) fail(`${label} 실행 파일을 찾지 못했습니다.`);
  return file.endsWith('.mjs')
    ? { command: process.execPath, args: [file] }
    : { command: file, args: [] };
}

const findOnPath = (name, env) =>
  (env.PATH ?? env.Path ?? '')
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, exe(name)))
    .find(isFile);

export function findTools(env = process.env, root = REPO_ROOT) {
  const configured = (value) => value && path.resolve(root, value);
  const onPath = findOnPath('age', env);
  return {
    mysqldump: tool(
      configured(env.ERP_MYSQLDUMP) ||
        path.resolve(root, '..', 'erp-tools', 'mysql-8.4', 'bin', exe('mysqldump')),
      'mysqldump',
    ),
    age: tool(configured(env.ERP_AGE) || onPath, 'age'),
  };
}

function resolveBackupDir(value, root = REPO_ROOT) {
  if (!value) fail('ERP_BACKUP_DIR가 없습니다.');
  let dir;
  try {
    dir = fs.realpathSync.native(path.resolve(root, value));
  } catch {
    fail('ERP_BACKUP_DIR 폴더가 없습니다.');
  }
  if (!fs.statSync(dir).isDirectory()) fail('ERP_BACKUP_DIR가 폴더가 아닙니다.');
  // 이 저장소나 erp-secrets처럼 커밋·푸시될 수 있는 곳에는 두지 않는다.
  for (let current = dir; ; current = path.dirname(current)) {
    if (fs.existsSync(path.join(current, '.git'))) {
      fail('ERP_BACKUP_DIR는 Git 작업 폴더 밖이어야 합니다.');
    }
    if (current === path.dirname(current)) return dir;
  }
}

// 자식에게는 필요한 변수만 넘긴다. DATABASE_URL, SOPS_*, MYSQL_* 등은 상속되지 않는다.
const childEnv = (extra) => ({
  ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
  ...extra,
});

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** 한 폴더에서 동시에 하나만 실행한다. 잠금을 얻은 뒤에야 남은 .partial을 지운다. */
function acquireLock(dir) {
  const file = path.join(dir, LOCK_NAME);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, `${process.pid}\n`, { flag: 'wx' });
      return file;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const [first, caDir = ''] = fs.readFileSync(file, 'utf8').split('\n');
      const pid = Number(first);
      if (!Number.isInteger(pid) || pid <= 0 || isAlive(pid)) break;
      // 강제 종료된 실행이 남긴 CA 임시 폴더. 잠금 파일의 값이 이 형식일 때만 지운다.
      if (path.dirname(caDir) === os.tmpdir() && path.basename(caDir).startsWith(CA_PREFIX)) {
        fs.rmSync(caDir, { recursive: true, force: true });
      }
      fs.rmSync(file, { force: true });
    }
  }
  return fail(
    `다른 백업이 실행 중입니다. 실행 중이 아니면 백업 폴더의 ${LOCK_NAME}을 확인해 지웁니다.`,
  );
}

const finished = (child) =>
  new Promise((resolve) => {
    child.once('error', (error) => resolve({ code: null, reason: error.code ?? 'spawn error' }));
    child.once('close', (code, signal) => resolve({ code, reason: signal ?? `종료 코드 ${code}` }));
  });

/** 오류 출력의 끝부분. 접속값을 가린 뒤 자른다. */
function captureStderr(child, secrets) {
  let text = '';
  child.stderr?.setEncoding('utf8').on('data', (chunk) => {
    text = (text + chunk).slice(-65536);
  });
  return () =>
    secrets
      .reduce((result, secret) => result.replaceAll(secret, '***'), text)
      // 접속 오류에는 클라이언트 IP도 들어간다.
      .replace(/\b(\d{1,3}\.){3}\d{1,3}\b/g, '***')
      .trim()
      .slice(-2000);
}

export async function runBackup({
  env = process.env,
  root = REPO_ROOT,
  kind,
  label,
  writesStopped,
  now,
  signal,
} = {}) {
  const db = parseDatabaseUrl(env.DATABASE_URL);
  if (kind !== 'weekly' && kind !== 'pre-change') fail('--kind는 weekly 또는 pre-change입니다.');
  if (kind === 'weekly' && label !== undefined) fail('--label은 pre-change에만 씁니다.');
  if (kind === 'pre-change' && !/^[A-Za-z0-9_-]{1,80}$/.test(label ?? '')) {
    fail('pre-change에는 --label(영문, 숫자, _, - 80자까지)이 필요합니다.');
  }
  // 스냅샷 읽기가 덤프 중의 쓰기를 실제로 배제하는지는 아직 확인하지 않았다(U1).
  // 확인할 때까지 실행자가 쓰기를 멈췄다고 밝혀야 한다.
  if (writesStopped !== true) {
    fail('DB 쓰기를 멈춘 것을 확인하고 --writes-stopped를 지정합니다.');
  }
  const recipients = parseRecipients(env.ERP_BACKUP_RECIPIENTS);
  const dir = resolveBackupDir(env.ERP_BACKUP_DIR, root);
  const tools = findTools(env, root);
  signal?.throwIfAborted();

  const stamp = (now ?? new Date()).toISOString().replace(/[-:]|\.\d+/g, '');
  const name = `erp-${stamp}-${kind}${label ? `-${label}` : ''}.sql.age`;
  const target = path.join(dir, name);
  const unique = randomBytes(4).toString('hex');
  const partial = `${target.slice(0, -'.age'.length)}.${unique}.age.partial`;
  const checksum = `${target}.sha256`;
  const checksumPartial = `${target}.${unique}.sha256.partial`;
  let published = false;
  let wroteChecksum = false;

  const lock = acquireLock(dir);
  const children = [];
  const killAll = () => children.forEach((child) => child.kill('SIGKILL'));
  let caDir;
  try {
    for (const entry of fs.readdirSync(dir)) {
      if (PARTIAL.test(entry)) fs.rmSync(path.join(dir, entry), { force: true });
    }
    if (fs.existsSync(target)) fail(`같은 이름의 백업이 있습니다: ${name}`);

    // 공개 루트 인증서다. 비밀이 아니지만 실행이 끝나면 지운다.
    caDir = fs.mkdtempSync(path.join(os.tmpdir(), CA_PREFIX));
    fs.writeFileSync(lock, `${process.pid}\n${caDir}`);
    const caFile = path.join(caDir, 'roots.pem');
    fs.writeFileSync(caFile, `${tls.rootCertificates.join('\n')}\n`);

    const age = spawn(
      tools.age.command,
      [...tools.age.args, ...recipients.flatMap((key) => ['-r', key]), '-o', partial],
      { env: childEnv(), stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true },
    );
    children.push(age);
    const dump = spawn(
      tools.mysqldump.command,
      [
        ...tools.mysqldump.args,
        '--no-defaults', // 맨 앞이어야 한다.
        '--no-login-paths',
        `--host=${db.host}`,
        `--port=${db.port}`,
        `--user=${db.user}`,
        `--ssl-ca=${caFile}`,
        ...COMMON_DUMP_ARGS,
        ...TIDB_SNAPSHOT_ARGS,
        db.database,
      ],
      {
        env: childEnv({ MYSQL_PWD: db.password }),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    children.push(dump);
    signal?.addEventListener('abort', killAll, { once: true });

    // 계정 접두어와 호스트도 공개하지 않는다(09 11절). 긴 값부터 가린다.
    const prefix = db.user.includes('.') ? db.user.slice(0, db.user.indexOf('.')) : '';
    const secrets = [
      env.DATABASE_URL,
      db.password,
      encodeURIComponent(db.password),
      db.host,
      prefix,
    ].filter(Boolean);
    const dumpStderr = captureStderr(dump, secrets);
    const ageStderr = captureStderr(age, secrets);
    const dumpDone = finished(dump);
    const ageDone = finished(age);
    // 한쪽이 실패하면 다른 쪽이 기다리며 남지 않게 끝낸다.
    dumpDone.then((result) => result.code !== 0 && age.kill('SIGKILL'));
    ageDone.then((result) => result.code !== 0 && dump.kill('SIGKILL'));

    const hash = createHash('sha256');
    let tail = Buffer.alloc(0);
    let bytes = 0;
    const tap = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        bytes += chunk.length;
        tail = Buffer.concat([tail, chunk.subarray(-256)]).subarray(-256);
        done(null, chunk);
      },
    });
    let pipeError;
    if (dump.stdout && age.stdin) {
      await pipeline(dump.stdout, tap, age.stdin).catch((error) => {
        pipeError = error.code ?? 'pipe error';
        killAll();
      });
    } else {
      killAll();
    }
    const [dumpResult, ageResult] = await Promise.all([dumpDone, ageDone]);

    if (signal?.aborted) fail('중단했습니다. 백업 파일을 남기지 않았습니다.');
    const completed = tail.toString('utf8').trimEnd().split('\n').pop().startsWith(COMPLETED);
    if (dumpResult.code !== 0 || ageResult.code !== 0 || pipeError || !completed) {
      fail(
        [
          '백업에 실패했습니다. 백업 파일을 남기지 않았습니다.',
          `mysqldump: ${dumpResult.reason}`,
          dumpStderr(),
          `age: ${ageResult.reason}`,
          ageStderr(),
          pipeError && `파이프: ${pipeError}`,
          !completed && `완료 표시(${COMPLETED}) 없음`,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }

    const result = {
      file: target,
      bytes,
      plainSha256: hash.digest('hex'),
      sha256: await fileSha256(partial),
      // 성공해도 경고가 있을 수 있다. 접속값은 가린 상태다.
      warnings: [dumpStderr(), ageStderr()].filter(Boolean).join('\n'),
    };
    if (fs.existsSync(target) || fs.existsSync(checksum)) {
      fail(`같은 이름의 백업이 있습니다: ${name}`);
    }
    // 체크섬 파일을 먼저 놓는다. 최종 이름의 백업에는 항상 체크섬 파일이 있다.
    fs.writeFileSync(
      checksumPartial,
      `${result.sha256}  ${name}\n# plain-sha256 ${result.plainSha256}\n`,
    );
    fs.renameSync(checksumPartial, checksum);
    wroteChecksum = true;
    fs.renameSync(partial, target);
    published = true;
    return result;
  } finally {
    signal?.removeEventListener('abort', killAll);
    // 끝나지 않은 자식이 있으면 종료를 기다린 뒤 지운다(Windows는 열린 파일을 지우지 못한다).
    await Promise.all(
      children.map((child) => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
        const closed = new Promise((resolve) => child.once('close', resolve));
        child.kill('SIGKILL');
        return closed;
      }),
    );
    fs.rmSync(partial, { force: true });
    fs.rmSync(checksumPartial, { force: true });
    if (wroteChecksum && !published) fs.rmSync(checksum, { force: true });
    if (caDir) fs.rmSync(caDir, { recursive: true, force: true });
    fs.rmSync(lock, { force: true });
  }
}

async function fileSha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function readChecksum(file) {
  let text;
  try {
    text = fs.readFileSync(`${file}.sha256`, 'utf8');
  } catch {
    return undefined;
  }
  const cipher = text.match(/^([0-9a-f]{64}) [ *]/m)?.[1];
  const plain = text.match(/^# plain-sha256 ([0-9a-f]{64})$/m)?.[1];
  return cipher && plain ? { cipher, plain } : undefined;
}

/** 복호화 결과는 메모리에서만 읽고 파일로 쓰지 않는다. */
export async function inspectBackup(file, { env = process.env, root = REPO_ROOT } = {}) {
  const target = path.resolve(root, file);
  if (!isFile(target)) fail('백업 파일이 없습니다.');
  const expected = readChecksum(target);
  if (!expected) fail('체크섬 파일(.sha256)이 없거나 형식이 다릅니다.');
  if ((await fileSha256(target)) !== expected.cipher) fail('암호문의 SHA-256이 다릅니다.');
  const identity = env.ERP_AGE_IDENTITY && path.resolve(root, env.ERP_AGE_IDENTITY);
  if (!identity || !isFile(identity)) fail('ERP_AGE_IDENTITY에 개인키 파일 위치가 필요합니다.');
  const { command, args } = tool(
    (env.ERP_AGE && path.resolve(root, env.ERP_AGE)) || findOnPath('age', env),
    'age',
  );
  const age = spawn(command, [...args, '-d', '-i', identity, target], {
    env: childEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const done = finished(age);
  const hash = createHash('sha256');
  const tables = new Map();
  let rest = '';
  let last = '';
  const read = (line) => {
    if (line.trim()) last = line;
    const match = line.match(/^(CREATE TABLE|INSERT INTO) `((?:[^`]|``)+)`/);
    if (!match) return;
    const [, statement, name] = match;
    tables.set(name, (tables.get(name) ?? 0) + (statement === 'INSERT INTO' ? 1 : 0));
  };
  // latin1은 바이트를 그대로 옮긴다. 이름은 마지막에 UTF-8로 되돌린다.
  for await (const chunk of age.stdout ?? []) {
    hash.update(chunk);
    const lines = (rest + chunk.toString('latin1')).split('\n');
    rest = lines.pop();
    lines.forEach(read);
  }
  read(rest);
  const result = await done;
  if (result.code !== 0) fail(`복호화에 실패했습니다: age ${result.reason}`);
  if (hash.digest('hex') !== expected.plain) fail('복호화 결과의 SHA-256이 다릅니다.');
  if (!last.startsWith(COMPLETED)) fail(`완료 표시(${COMPLETED}) 없음`);
  return [...tables].map(([name, rows]) => ({
    name: Buffer.from(name, 'latin1').toString('utf8'),
    rows,
  }));
}

/**
 * 보존 정책에 따른 분류만 한다. 어떤 파일도 지우거나 바꾸지 않는다.
 * 위험 변경 전 백업의 검증일은 `<백업 파일>.verified`에 YYYY-MM-DD로 사람이 적는다.
 */
export async function retention({ env = process.env, root = REPO_ROOT, now = new Date() } = {}) {
  const dir = resolveBackupDir(env.ERP_BACKUP_DIR, root);
  const report = [];
  let weekly = 0;
  // 이름이 UTC 시각으로 시작하므로 역순이 최신순이다.
  for (const name of fs.readdirSync(dir).sort().reverse()) {
    const match = name.match(BACKUP_NAME);
    if (!match) continue;
    const file = path.join(dir, name);
    let status;
    if (readChecksum(file)?.cipher !== (await fileSha256(file))) {
      // 손상된 파일은 최근 4개에 세지 않고 정리 후보로도 올리지 않는다.
      status = '확인 필요: 체크섬 없음 또는 불일치';
    } else if (match[2] === 'weekly') {
      status = ++weekly <= KEEP_WEEKLY ? '보관: 주간 최근 4개' : '정리 후보: 주간 4개 초과';
    } else {
      let verified = NaN;
      try {
        const text = fs.readFileSync(`${file}.verified`, 'utf8').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) verified = Date.parse(text);
      } catch {
        // 검증일 파일이 없으면 보관한다.
      }
      const expired = now.getTime() >= verified + (KEEP_DAYS_AFTER_VERIFIED + 1) * 86_400_000;
      status = Number.isNaN(verified)
        ? '보관: 검증일 기록 없음'
        : expired
          ? '정리 후보: 검증 후 30일 경과'
          : '보관: 검증 후 30일 이내';
    }
    report.push({ name, status });
  }
  return report;
}

async function check() {
  const tools = findTools();
  const versionArgs = {
    mysqldump: ['--no-defaults', '--no-login-paths', '--version'],
    age: ['--version'],
  };
  for (const [name, { command, args }] of Object.entries(tools)) {
    const child = spawn(command, [...args, ...versionArgs[name]], {
      env: childEnv(),
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    const result = await finished(child);
    if (result.code !== 0) fail(`${name} 실행에 실패했습니다: ${result.reason}`);
    console.log(`${name}: ${output.trim()}`);
  }
}

async function main(argv) {
  if (argv.length === 1 && argv[0] === '--check') return check();
  const usage =
    '사용법: backup-db.mjs --check | --kind weekly --writes-stopped | --kind pre-change --label <이름> --writes-stopped | --inspect <파일> | --retention';
  if (argv.length === 1 && argv[0] === '--retention') {
    for (const { name, status } of await retention()) console.log(`${status}  ${name}`);
    return;
  }
  if (argv.length === 2 && argv[0] === '--inspect') {
    const tables = await inspectBackup(argv[1]);
    console.log('체크섬(암호문·평문)과 완료 표시 확인');
    console.log(`테이블 ${tables.length}개, 행 ${tables.reduce((sum, t) => sum + t.rows, 0)}개`);
    for (const { name, rows } of tables) console.log(`  ${name}: ${rows}`);
    return;
  }
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--writes-stopped' && !options.writesStopped) {
      options.writesStopped = true;
      i -= 1;
      continue;
    }
    const key = { '--kind': 'kind', '--label': 'label' }[argv[i]];
    if (!key || key in options || argv[i + 1] === undefined) fail(usage);
    options[key] = argv[i + 1];
  }
  if (!options.kind) fail(usage);
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    process.on(name, () => controller.abort());
  }
  const result = await runBackup({ ...options, signal: controller.signal });
  console.log(`백업 파일: ${result.file}`);
  console.log(`평문 ${result.bytes}바이트, SHA-256 ${result.plainSha256}`);
  console.log(`암호문 SHA-256 ${result.sha256}`);
  if (result.warnings) console.log(`경고:\n${result.warnings}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    // 예상하지 못한 오류의 메시지는 접속값을 담을 수 있어 코드만 출력한다.
    console.error(
      error instanceof BackupError
        ? error.message
        : `백업 실행 오류: ${error.code ?? error.name ?? 'unknown'}`,
    );
    process.exitCode = 1;
  });
}
