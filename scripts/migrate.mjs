// root 수동 마이그레이션 실행기(ADR-0012). 절차는 docs/architecture/09-operations.md의 수동 마이그레이션.
//   sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- status"
//   ... deploy | resolve --rolled-back <이름> | resolve --applied <이름> | execute --file <SQL>
//   status, deploy, resolve에는 --schema <파일>을 붙일 수 있다(시험 마이그레이션).
//
// Prisma CLI는 접속 문자열을 schema engine의 명령 인자로 넘긴다. 그래서 engine에는 127.0.0.1의
// 중계 주소와 실행마다 새로 만드는 일회용 비밀번호만 주고, root 비밀번호는 이 프로세스의 메모리에만 둔다.
// 중계는 TLS(인증서·호스트 이름 검증)로 DB에 접속해 인증만 바꿔 준 뒤 바이트를 그대로 옮긴다.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ownedBy } from './migrate.peer.mjs';

const API_DIR = fileURLToPath(new URL('../apps/api/', import.meta.url));
const PRISMA_CLI = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));

// ADR-0012는 승인 전이다. 승인 전에는 이 PC의 대역 서버와 해석되지 않는 이름만 받는다.
// 환경 변수나 인자로 풀 수 없게 코드에 둔다.
const REAL_SERVER_APPROVED = false;

const CLIENT = {
  CONNECT_WITH_DB: 0x8,
  COMPRESS: 0x20,
  PROTOCOL_41: 0x200,
  SSL: 0x800,
  SECURE_CONNECTION: 0x8000,
  PLUGIN_AUTH: 0x80000,
  LENENC_AUTH: 0x200000,
  ZSTD: 0x4000000,
};
const PLUGIN = 'mysql_native_password';
const TIMEOUT_MS = 30_000;
const MAX_SOCKETS = 8;
// 자식이 끝나거나 종료를 요청받은 뒤 기다리는 한도.
const GRACE_MS = 5_000;
// schema engine(Prisma 7.10.1)이 명령 하나에 순서대로 여는 연결 수. 시험이 실제 값과 맞춰 본다.
const CONNECTIONS = { migrate: 2, db: 1 };

/** 메시지에 접속값을 넣지 않는 오류. */
export class MigrateError extends Error {}
const fail = (message) => {
  throw new MigrateError(message);
};

// ---- MySQL 패킷 ----

const packet = (sequence, body) => {
  const head = Buffer.alloc(4);
  head.writeUIntLE(body.length, 0, 3);
  head[3] = sequence;
  return Buffer.concat([head, body]);
};
const cstring = (text) => Buffer.from(`${text}\0`);
const errorPacket = (sequence, message) => {
  const head = Buffer.from([0xff, 0, 0]);
  head.writeUInt16LE(1045, 1);
  return packet(sequence, Buffer.concat([head, Buffer.from(`#28000${message}`)]));
};

/** 소켓에서 패킷을 하나씩 읽는다. release()는 읽고 남은 바이트를 돌려주고 읽기를 멈춘다. */
function packetReader(socket) {
  let buffer = Buffer.alloc(0);
  let waiting;
  let failure;
  const deliver = () => {
    if (!waiting) return;
    if (buffer.length >= 4 && buffer.length >= 4 + buffer.readUIntLE(0, 3)) {
      const length = buffer.readUIntLE(0, 3);
      const result = { sequence: buffer[3], body: buffer.subarray(4, 4 + length) };
      buffer = buffer.subarray(4 + length);
      waiting.resolve(result);
      waiting = undefined;
    } else if (failure) {
      waiting.reject(failure);
      waiting = undefined;
    }
  };
  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    deliver();
  };
  const onEnd = (error) => {
    failure = error instanceof Error ? error : new MigrateError('연결이 끊겼습니다.');
    deliver();
  };
  socket.on('data', onData).on('error', onEnd).on('close', onEnd);
  return {
    read: () =>
      new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        deliver();
      }),
    release() {
      socket.off('data', onData);
      socket.pause();
      return buffer;
    },
  };
}

const sha1 = (...parts) =>
  parts.reduce((hash, part) => hash.update(part), createHash('sha1')).digest();

export function nativePassword(password, salt) {
  const stage1 = sha1(Buffer.from(password));
  const mask = sha1(salt, sha1(stage1));
  return Buffer.from(stage1.map((byte, i) => byte ^ mask[i]));
}

function parseGreeting(body) {
  if (body[0] !== 10) fail('DB 서버가 접속을 거부했습니다.');
  let offset = body.indexOf(0, 1) + 1; // 버전
  const version = body.subarray(1, offset);
  const id = body.subarray(offset, offset + 4);
  offset += 4;
  const salt1 = body.subarray(offset, offset + 8);
  offset += 9;
  const low = body.readUInt16LE(offset);
  const charset = body[offset + 2];
  const status = body.subarray(offset + 3, offset + 5);
  const high = body.readUInt16LE(offset + 5);
  const saltLength = body[offset + 7];
  offset += 18;
  const salt2 = body.subarray(offset, offset + Math.max(13, saltLength - 8) - 1);
  return {
    version,
    id,
    charset,
    status,
    capabilities: (low | (high << 16)) >>> 0,
    salt: Buffer.concat([salt1, salt2]),
  };
}

function greetingPacket(server, salt) {
  const capabilities = (server.capabilities & ~(CLIENT.SSL | CLIENT.COMPRESS | CLIENT.ZSTD)) >>> 0;
  const flags = Buffer.alloc(4);
  flags.writeUInt32LE(capabilities);
  return packet(
    0,
    Buffer.concat([
      Buffer.from([10]),
      server.version,
      server.id,
      salt.subarray(0, 8),
      Buffer.from([0]),
      flags.subarray(0, 2),
      Buffer.from([server.charset]),
      server.status,
      flags.subarray(2),
      Buffer.from([21]),
      Buffer.alloc(10),
      salt.subarray(8),
      Buffer.from([0]),
      cstring(PLUGIN),
    ]),
  );
}

function parseResponse(body) {
  const capabilities = body.readUInt32LE(0);
  if (!(capabilities & CLIENT.PROTOCOL_41) || !(capabilities & CLIENT.SECURE_CONNECTION)) {
    fail('지원하지 않는 클라이언트입니다.');
  }
  const text = () => {
    const end = body.indexOf(0, offset);
    const value = body.subarray(offset, end).toString();
    offset = end + 1;
    return value;
  };
  let offset = 32;
  const user = text();
  const length = body[offset];
  if (length > 250) fail('지원하지 않는 클라이언트입니다.');
  const auth = body.subarray(offset + 1, offset + 1 + length);
  offset += 1 + length;
  const database = capabilities & CLIENT.CONNECT_WITH_DB ? text() : undefined;
  const plugin = capabilities & CLIENT.PLUGIN_AUTH ? text() : PLUGIN;
  return {
    capabilities,
    head: body.subarray(4, 32),
    user,
    auth,
    database,
    plugin,
    rest: body.subarray(offset),
  };
}

function responsePacket(sequence, response, user, auth) {
  const flags = Buffer.alloc(4);
  flags.writeUInt32LE((response.capabilities | CLIENT.SSL | CLIENT.PLUGIN_AUTH) >>> 0);
  return packet(
    sequence,
    Buffer.concat([
      flags,
      response.head,
      cstring(user),
      Buffer.from([auth.length]),
      auth,
      response.database === undefined ? Buffer.alloc(0) : cstring(response.database),
      cstring(PLUGIN),
      response.rest,
    ]),
  );
}

// ---- 중계 ----

/** 클라이언트 하나를 인증하고 DB로 잇는다. */
async function bridge(client, sockets, options) {
  const { upstream, ca, user, password, local, state, verifyPeer } = options;
  const server = net.connect({ host: upstream.host, port: upstream.port });
  sockets.add(server);
  server.on('error', () => client.destroy());
  server.setTimeout(TIMEOUT_MS, () => server.destroy());
  const fromServer = packetReader(server);
  const greeting = parseGreeting((await fromServer.read()).body);
  // TLS를 쓸 수 없으면 비밀번호와 관련된 값을 보내기 전에 끝낸다.
  if (!(greeting.capabilities & CLIENT.SSL)) fail('DB 서버가 TLS를 지원하지 않습니다.');

  const salt = Buffer.from(randomBytes(20).map((byte) => (byte % 94) + 33));
  const fromClient = packetReader(client);
  // 인증하지 않는 접속이 DB 연결을 붙잡지 못하게 한다.
  client.setTimeout(TIMEOUT_MS, () => client.destroy());
  client.write(greetingPacket(greeting, salt));
  let message = await fromClient.read();
  const response = parseResponse(message.body);
  let auth = response.auth;
  if (response.plugin !== PLUGIN) {
    client.write(
      packet(
        message.sequence + 1,
        Buffer.concat([Buffer.from([0xfe]), cstring(PLUGIN), salt, Buffer.from([0])]),
      ),
    );
    message = await fromClient.read();
    auth = message.body;
  }
  const expected = nativePassword(local.password, salt);
  if (
    response.user !== local.user ||
    auth.length !== expected.length ||
    !timingSafeEqual(auth, expected)
  ) {
    client.end(errorPacket(message.sequence + 1, 'Access denied (relay)'));
    server.destroy();
    return;
  }
  // 일회용 비밀번호는 명령 인자에 보이므로 읽은 사람이 접속할 수 있다. 접속한 프로세스를 확인하고,
  // engine이 쓰는 수만큼만 받는다. 둘 다 DB에 root 인증값을 보내기 전에 한다.
  const refuse = (reason) => {
    client.end(errorPacket(message.sequence + 1, 'Access denied (relay)'));
    server.destroy();
    state.rejected = true;
    fail(reason);
  };
  if (verifyPeer && !(await verifyPeer(client.remotePort, client.localPort))) {
    refuse('Prisma가 아닌 프로세스의 접속이거나 확인할 수 없어 거부했습니다.');
  }
  if (state.used >= state.limit) refuse('허용한 연결 수를 넘는 접속이 있어 거부했습니다.');
  state.used += 1;
  client.setTimeout(0);
  const clientSequence = message.sequence + 1;

  // SSLRequest: 이후는 모두 TLS다.
  const request = Buffer.alloc(32);
  request.writeUInt32LE((response.capabilities | CLIENT.SSL | CLIENT.PLUGIN_AUTH) >>> 0);
  response.head.copy(request, 4, 0, 5);
  server.write(packet(1, request));
  fromServer.release();
  const secure = tls.connect({
    socket: server,
    host: upstream.host,
    servername: net.isIP(upstream.host) ? undefined : upstream.host,
    ca,
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true, // NODE_TLS_REJECT_UNAUTHORIZED로 꺼지지 않게 한다.
  });
  sockets.add(secure);
  secure.on('error', () => client.destroy());
  await new Promise((resolve, reject) => {
    const rejected = () => reject(new MigrateError('DB의 TLS 검증에 실패했습니다.'));
    secure.once('secureConnect', resolve).once('error', rejected).once('close', rejected);
  });

  const fromSecure = packetReader(secure);
  secure.write(responsePacket(2, response, user, nativePassword(password, greeting.salt)));
  let reply = await fromSecure.read();
  if (reply.body[0] === 0xfe) {
    const end = reply.body.indexOf(0, 1);
    if (reply.body.subarray(1, end).toString() !== PLUGIN) {
      fail('DB 계정의 인증 방식을 지원하지 않습니다.');
    }
    const next = reply.body.subarray(end + 1, end + 21);
    secure.write(packet(reply.sequence + 1, nativePassword(password, next)));
    reply = await fromSecure.read();
  }
  if (reply.body[0] !== 0x00) {
    if (reply.body[0] !== 0xff) fail('DB 계정의 인증 방식을 지원하지 않습니다.');
    client.end(packet(clientSequence, reply.body));
    secure.destroy();
    return;
  }

  server.setTimeout(0);
  client.write(packet(clientSequence, reply.body));
  const fromSecureRest = fromSecure.release();
  const fromClientRest = fromClient.release();
  if (fromSecureRest.length) client.write(fromSecureRest);
  if (fromClientRest.length) secure.write(fromClientRest);
  client.pipe(secure);
  secure.pipe(client);
}

export async function startRelay({ upstream, user, password, ca, limit = 1, verifyPeer }) {
  const local = { user: 'relay', password: randomBytes(24).toString('hex') };
  const sockets = new Set();
  const errors = [];
  const state = { used: 0, limit, rejected: false };
  const listener = net.createServer((client) => {
    sockets.add(client);
    client.on('error', () => {});
    const options = { upstream, ca, user, password, local, state, verifyPeer };
    bridge(client, sockets, options).catch((error) => {
      errors.push(
        error instanceof MigrateError ? error.message : `DB 접속 오류: ${error.code ?? 'unknown'}`,
      );
      if (!client.writableEnded) client.destroy();
    });
  });
  listener.maxConnections = MAX_SOCKETS;
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: listener.address().port,
    local,
    errors,
    get connections() {
      return state.used;
    },
    get rejected() {
      return state.rejected;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => listener.close(resolve));
    },
  };
}

// ---- 실행 ----

/** dev.env의 업무 계정 URL에서 주소와 계정 접두어만 가져온다. 비밀번호는 쓰지 않는다. */
export function migrationTarget(databaseUrl) {
  if (!databaseUrl) fail('DATABASE_URL이 없습니다. sops exec-env로 주입합니다.');
  let url, username, database;
  try {
    url = new URL(databaseUrl);
    username = decodeURIComponent(url.username);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {
    // 원래 오류는 입력값을 담고 있어 버린다.
    fail('DATABASE_URL의 형식이 올바르지 않습니다.');
  }
  if (url.protocol !== 'mysql:' || !url.hostname) fail('DATABASE_URL의 형식이 올바르지 않습니다.');
  if (!/^[A-Za-z0-9_]+$/.test(database)) fail('DATABASE_URL의 DB 이름이 올바르지 않습니다.');
  const parts = username.split('.');
  if (parts.pop() !== 'erp_dev') fail('dev.env의 erp_dev 접속 값을 주입합니다.');
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    database,
    user: [...parts, 'root'].join('.'),
  };
}

const NAME = /^[0-9A-Za-z_]{1,200}$/;

/** 허용한 명령만 Prisma 인자로 바꾼다. reset, dev, db push는 만들 수 없다. */
export function prismaArgs(argv) {
  const rest = [...argv];
  const command = rest.shift();
  const option = (name) => {
    const at = rest.indexOf(name);
    if (at < 0) return undefined;
    const [, value] = rest.splice(at, 2);
    if (value === undefined || value.startsWith('--')) fail(`${name}의 값이 없습니다.`);
    return value;
  };
  // 상대 경로는 명령을 실행한 위치 기준이다.
  const file = (value) => path.resolve(process.env.INIT_CWD ?? process.cwd(), value);
  const schema = command === 'execute' ? undefined : option('--schema');
  let args;
  if (command === 'status' || command === 'deploy') {
    args = ['migrate', command];
  } else if (command === 'resolve') {
    const applied = option('--applied');
    const rolledBack = option('--rolled-back');
    const name = applied ?? rolledBack;
    if ((applied === undefined) === (rolledBack === undefined) || !NAME.test(name)) {
      fail('resolve에는 --applied나 --rolled-back 중 하나와 마이그레이션 이름이 필요합니다.');
    }
    args = ['migrate', 'resolve', applied ? '--applied' : '--rolled-back', name];
  } else if (command === 'execute') {
    const script = option('--file');
    if (!script) fail('execute에는 --file이 필요합니다.');
    args = ['db', 'execute', '--file', file(script)];
  }
  if (!args || rest.length) {
    fail('사용법: status | deploy | resolve --applied|--rolled-back <이름> | execute --file <SQL>');
  }
  return schema ? [...args, '--schema', file(schema)] : args;
}

export function childEnv(env, url) {
  const result = Object.fromEntries(
    // PRISMA_*는 engine 실행 파일을 바꿀 수 있고 NODE_OPTIONS는 코드를 끼워 넣을 수 있다.
    Object.entries(env).filter(
      ([name]) => !/^(DATABASE_|SHADOW_|MYSQL_|SOPS_|PRISMA_|NODE_OPTIONS$|DEBUG$)/i.test(name),
    ),
  );
  // apps/api/.env의 값은 이미 있는 환경 변수를 덮지 않는다.
  return {
    ...result,
    DATABASE_URL: url,
    DATABASE_SSL: 'false', // 루프백 중계 구간. DB 구간의 TLS는 중계가 검증한다.
    CHECKPOINT_DISABLE: '1',
  };
}

export async function runMigration(options) {
  const { argv, password, env = process.env, ca, stdio = 'inherit', signal } = options;
  const args = prismaArgs(argv);
  const target = migrationTarget(env.DATABASE_URL);
  if (!REAL_SERVER_APPROVED && target.host !== 'localhost' && !target.host.endsWith('.invalid')) {
    fail('실제 DB 실행은 승인 전입니다(ADR-0012). localhost와 .invalid만 받습니다.');
  }
  if (!password) fail('root 비밀번호가 비어 있습니다.');
  let child;
  const relay = await startRelay({
    upstream: { host: target.host, port: target.port },
    user: target.user,
    password,
    ca,
    limit: CONNECTIONS[args[0]],
    verifyPeer: (peerPort, relayPort) => ownedBy(child?.pid, peerPort, relayPort),
  });
  let escalate;
  // 종료를 요청받으면 자식에 전달하고, 끝나지 않으면 강제로 끝낸다.
  const stop = () => {
    child?.kill();
    escalate ??= setTimeout(() => child?.kill('SIGKILL'), GRACE_MS);
  };
  // Ctrl+C는 콘솔이 자식에게도 보낸다. 두 번째부터는 자식이 끝나지 않는 것으로 보고 끝낸다.
  let interrupted = false;
  const interrupt = () => {
    if (interrupted) stop();
    interrupted = true;
  };
  const handlers = { SIGINT: interrupt, SIGTERM: stop, SIGHUP: stop };
  try {
    // prefer_socket=false: Windows가 아니면 engine은 접속 후 @@socket의 로컬 Unix 소켓으로 다시
    // 접속한다. 중계를 벗어나며, 값이 NULL이면 engine이 비정상 종료한다.
    const url = `mysql://${relay.local.user}:${relay.local.password}@127.0.0.1:${relay.port}/${target.database}?connect_timeout=30&prefer_socket=false`;
    child = spawn(process.execPath, [PRISMA_CLI, ...args], {
      cwd: API_DIR,
      env: childEnv(env, url),
      stdio,
      windowsHide: true,
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    for (const [name, handler] of Object.entries(handlers)) process.on(name, handler);
    signal?.addEventListener('abort', stop);
    if (signal?.aborted) stop();
    const drained = new Promise((resolve) => child.once('close', resolve));
    const code = await new Promise((resolve) => {
      child.once('error', () => resolve(1));
      child.once('exit', (status) => resolve(status ?? 1));
    });
    // 중계를 먼저 닫는다. 남은 engine이 있으면 DB 연결이 끊겨 끝난다.
    await relay.close();
    // engine이 출력 통로를 쥔 채 남으면 close가 오지 않으므로 기다리는 시간에 한도를 둔다.
    let drain;
    await Promise.race([
      drained,
      new Promise((resolve) => (drain = setTimeout(resolve, GRACE_MS))),
    ]);
    clearTimeout(drain);
    child.stdout?.destroy();
    child.stderr?.destroy();
    // 거부한 접속이 있으면 명령이 끝났어도 성공으로 알리지 않는다.
    return {
      code: relay.rejected ? code || 1 : code,
      output,
      relayErrors: relay.errors,
      connections: relay.connections,
      port: relay.port,
    };
  } finally {
    clearTimeout(escalate);
    signal?.removeEventListener('abort', stop);
    for (const [name, handler] of Object.entries(handlers)) process.off(name, handler);
    await relay.close();
  }
}

/** 터미널에서만 받고 화면에 표시하지 않는다. 파일·파이프·환경 변수로는 받지 않는다. */
export function readHidden(prompt, input = process.stdin, output = process.stderr) {
  if (!input.isTTY)
    fail('root 비밀번호는 터미널에서만 입력받습니다(PowerShell, CMD, Linux 터미널).');
  return new Promise((resolve, reject) => {
    let value = '';
    const done = (action, result) => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      action(result);
    };
    const onEnd = () => done(reject, new MigrateError('입력이 끊겼습니다.'));
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return done(resolve, value);
        if (char === '\u0003' || char === '\u0004') {
          return done(reject, new MigrateError('입력을 취소했습니다.'));
        }
        if (char === '\u007f' || char === '\b') value = [...value].slice(0, -1).join('');
        else value += char;
      }
    };
    output.write(prompt);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', onData).on('end', onEnd);
    input.resume();
  });
}

async function main(argv) {
  const args = prismaArgs(argv);
  const target = migrationTarget(process.env.DATABASE_URL);
  console.log(`대상 DB: ${target.database} / 명령: prisma ${args.join(' ')}`);
  const password = await readHidden('root 비밀번호: ');
  const result = await runMigration({ argv, password });
  for (const message of result.relayErrors) console.error(message);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    // 예상하지 못한 오류의 메시지는 접속값을 담을 수 있어 코드만 출력한다.
    console.error(
      error instanceof MigrateError
        ? error.message
        : `마이그레이션 실행 오류: ${error.code ?? error.name ?? 'unknown'}`,
    );
    process.exitCode = 1;
  });
}
