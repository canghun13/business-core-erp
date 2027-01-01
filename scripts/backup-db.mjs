// DB 논리 백업: mysqldump → age. 평문은 파일로 쓰지 않는다. 절차는 docs/architecture/09-operations.md 8절.
//   node scripts/backup-db.mjs --check            도구 탐색과 버전 확인. 접속 정보를 읽지 않는다.
//   node scripts/backup-db.mjs [--label <이름>]   백업. DATABASE_URL은 sops exec-env로 주입한다.
//
// 환경 설정(상대 경로는 저장소 루트 기준)
//   ERP_BACKUP_DIR         저장소 밖의 기존 폴더. 필수이며 기본값이 없다.
//   ERP_BACKUP_RECIPIENTS  age 공개키 둘 이상(쉼표 구분)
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

// MYSQL_PWD 사용은 승인 전이다. 승인 전에는 해석되지 않는 예약 도메인(.invalid)의 더미 접속값만 받는다.
// 환경 변수나 인자로 풀 수 없게 코드에 둔다.
const CREDENTIAL_USE_APPROVED = false;

const COMPLETED = '-- Dump completed';
const LOCK_NAME = 'erp-backup.lock';
const CA_PREFIX = 'erp-backup-ca-';
const PARTIAL = /^erp-.*\.age\.partial$/;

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
  if (/(^|\.)root$/i.test(user)) fail('root 계정으로는 백업하지 않습니다.');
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

export function findTools(env = process.env, root = REPO_ROOT) {
  const configured = (value) => value && path.resolve(root, value);
  const onPath = (env.PATH ?? env.Path ?? '')
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, exe('age')))
    .find(isFile);
  return {
    mysqldump: tool(
      configured(env.ERP_MYSQLDUMP) ||
        path.resolve(root, '..', 'erp-tools', 'mysql-8.4', 'bin', exe('mysqldump')),
      'mysqldump',
    ),
    age: tool(configured(env.ERP_AGE) || onPath, 'age'),
  };
}

function resolveBackupDir(value, root) {
  if (!value) fail('ERP_BACKUP_DIR가 없습니다.');
  let dir;
  try {
    dir = fs.realpathSync.native(path.resolve(root, value));
  } catch {
    fail('ERP_BACKUP_DIR 폴더가 없습니다.');
  }
  if (!fs.statSync(dir).isDirectory()) fail('ERP_BACKUP_DIR가 폴더가 아닙니다.');
  const relative = path.relative(fs.realpathSync.native(root), dir);
  const outside =
    relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (!outside) fail('ERP_BACKUP_DIR는 저장소 밖이어야 합니다.');
  return dir;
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
      .trim()
      .slice(-2000);
}

export async function runBackup({ env = process.env, root = REPO_ROOT, label, now, signal } = {}) {
  const db = parseDatabaseUrl(env.DATABASE_URL);
  if (!CREDENTIAL_USE_APPROVED && !db.host.endsWith('.invalid')) {
    fail(
      '실제 인증정보 사용은 승인 전입니다(MYSQL_PWD 미승인). .invalid 호스트의 더미 값만 받습니다.',
    );
  }
  if (label !== undefined && !/^[A-Za-z0-9_-]{1,80}$/.test(label)) {
    fail('--label은 영문, 숫자, _, -로 80자까지입니다.');
  }
  const recipients = parseRecipients(env.ERP_BACKUP_RECIPIENTS);
  const dir = resolveBackupDir(env.ERP_BACKUP_DIR, root);
  const tools = findTools(env, root);
  signal?.throwIfAborted();

  const stamp = (now ?? new Date()).toISOString().replace(/[-:]|\.\d+/g, '');
  const name = `erp-${stamp}${label ? `-${label}` : ''}.sql.age`;
  const target = path.join(dir, name);
  const partial = `${target.slice(0, -'.age'.length)}.${randomBytes(4).toString('hex')}.age.partial`;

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
        '--ssl-mode=VERIFY_IDENTITY',
        `--ssl-ca=${caFile}`,
        '--single-transaction',
        '--no-tablespaces',
        '--skip-lock-tables',
        '--skip-triggers',
        '--set-gtid-purged=OFF',
        '--column-statistics=0',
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

    const secrets = [env.DATABASE_URL, db.password, encodeURIComponent(db.password)];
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

    const cipher = createHash('sha256');
    for await (const chunk of fs.createReadStream(partial)) cipher.update(chunk);
    if (fs.existsSync(target)) fail(`같은 이름의 백업이 있습니다: ${name}`);
    fs.renameSync(partial, target);
    return { file: target, bytes, plainSha256: hash.digest('hex'), sha256: cipher.digest('hex') };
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
    if (caDir) fs.rmSync(caDir, { recursive: true, force: true });
    fs.rmSync(lock, { force: true });
  }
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
  if (argv.length !== 0 && !(argv.length === 2 && argv[0] === '--label')) {
    fail('사용법: backup-db.mjs [--check | --label <이름>]');
  }
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    process.on(name, () => controller.abort());
  }
  const result = await runBackup({ label: argv[1], signal: controller.signal });
  console.log(`백업 파일: ${result.file}`);
  console.log(`평문 ${result.bytes}바이트, SHA-256 ${result.plainSha256}`);
  console.log(`암호문 SHA-256 ${result.sha256}`);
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
