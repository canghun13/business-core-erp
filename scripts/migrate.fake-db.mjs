// 시험용 TiDB 대역. TLS 뒤에서 root의 mysql_native_password를 확인하고 받은 문장을 적는다.
// 응답은 respond(sql, params 개수)가 정한다. undefined면 OK, { columns, rows }면 결과, { error }면 오류.
import { timingSafeEqual } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

import { nativePassword } from './migrate.mjs';

const packet = (sequence, body) => {
  const head = Buffer.alloc(4);
  head.writeUIntLE(body.length, 0, 3);
  head[3] = sequence;
  return Buffer.concat([head, body]);
};
const packets = (bodies) => Buffer.concat(bodies.map((body, i) => packet(i + 1, body)));
const ok = (sequence) => packet(sequence, Buffer.from([0, 0, 0, 2, 0, 0, 0]));
const errorPacket = (sequence, code, message) => {
  const head = Buffer.from([0xff, 0, 0]);
  head.writeUInt16LE(code, 1);
  return packet(sequence, Buffer.concat([head, Buffer.from(`#HY000${message}`)]));
};

const text = (value) => {
  const data = Buffer.from(String(value));
  const head =
    data.length < 251
      ? Buffer.from([data.length])
      : Buffer.from([0xfc, data.length & 0xff, data.length >> 8]);
  return Buffer.concat([head, data]);
};

export const INTEGER = 0x08; // BIGINT
export const STRING = 0xfd;
export const DATETIME = 0x0c;
const EOF = Buffer.from([0xfe, 0, 0, 2, 0]);

const column = ([name, type]) => {
  const charset = type === STRING ? 255 : 63;
  const fixed = Buffer.from([0x0c, charset, 0, 0, 4, 0, 0, type, 0, 0, 0, 0, 0]);
  return Buffer.concat([...['def', '', '', '', name, name].map(text), fixed]);
};

function dateText(date) {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

function textRow(columns, row) {
  return Buffer.concat(
    row.map((value) =>
      value === null ? Buffer.from([0xfb]) : text(value instanceof Date ? dateText(value) : value),
    ),
  );
}

function binaryRow(columns, row) {
  const nulls = Buffer.alloc((columns.length + 9) >> 3);
  const values = row.map((value, i) => {
    if (value === null) {
      nulls[(i + 2) >> 3] |= 1 << ((i + 2) & 7);
      return Buffer.alloc(0);
    }
    if (columns[i][1] === INTEGER) {
      const data = Buffer.alloc(8);
      data.writeBigInt64LE(BigInt(value));
      return data;
    }
    if (columns[i][1] === DATETIME) {
      const data = Buffer.alloc(12);
      data[0] = 11;
      data.writeUInt16LE(value.getUTCFullYear(), 1);
      data.set(
        [
          value.getUTCMonth() + 1,
          value.getUTCDate(),
          value.getUTCHours(),
          value.getUTCMinutes(),
          value.getUTCSeconds(),
        ],
        3,
      );
      data.writeUInt32LE(value.getUTCMilliseconds() * 1000, 8);
      return data;
    }
    return text(value);
  });
  return Buffer.concat([Buffer.from([0]), nulls, ...values]);
}

const resultSet = ({ columns, rows }, encode) =>
  packets([
    Buffer.from([columns.length]),
    ...columns.map(column),
    EOF,
    ...rows.map((row) => encode(columns, row)),
    EOF,
  ]);

/** 이진 프로토콜의 인자를 문자열 배열로 읽는다. schema engine이 쓰는 형식만 다룬다. */
function readParams(body, count, types) {
  if (!count) return [];
  let offset = 10; // 명령 1, 문장 번호 4, 플래그 1, 반복 4
  const nulls = body.subarray(offset, offset + ((count + 7) >> 3));
  offset += nulls.length;
  if (body[offset++]) {
    types.length = 0;
    for (let i = 0; i < count; i += 1, offset += 2) types.push(body[offset]);
  }
  const values = [];
  for (let i = 0; i < count; i += 1) {
    if (nulls[i >> 3] & (1 << (i & 7))) {
      values.push(null);
    } else if (types[i] === 0x08) {
      values.push(String(body.readBigInt64LE(offset)));
      offset += 8;
    } else if (types[i] === 0x0c || types[i] === 0x07) {
      const length = body[offset];
      values.push('datetime');
      offset += 1 + length;
    } else {
      let length = body[offset++];
      if (length === 0xfc) {
        length = body.readUInt16LE(offset);
        offset += 2;
      } else if (length === 0xfd) {
        length = body.readUIntLE(offset, 3);
        offset += 3;
      }
      values.push(body.subarray(offset, offset + length).toString());
      offset += length;
    }
  }
  return values;
}

export async function fakeServer({
  key,
  cert,
  password,
  respond = () => undefined,
  offerTls = true,
  dropTls = false,
}) {
  const log = { users: [], queries: [], authBytes: 0, connections: 0, events: [] };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    log.connections += 1;
    const number = log.connections;
    log.events.push(`open ${number}`);
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => log.events.push(`close ${number}`));
    const salt = Buffer.from('abcdefghijklmnopqrst');
    const capabilities =
      (0x1 | 0x8 | 0x200 | 0x2000 | 0x8000 | 0x80000 | (offerTls ? 0x800 : 0)) >>> 0;
    const flags = Buffer.alloc(4);
    flags.writeUInt32LE(capabilities);
    socket.write(
      packet(
        0,
        Buffer.concat([
          Buffer.from([10]),
          Buffer.from('8.0.11-TiDB-v8.5.3-serverless\0'),
          Buffer.from([1, 0, 0, 0]),
          salt.subarray(0, 8),
          Buffer.from([0]),
          flags.subarray(0, 2),
          Buffer.from([255, 2, 0]),
          flags.subarray(2),
          Buffer.from([21]),
          Buffer.alloc(10),
          salt.subarray(8),
          Buffer.from('\0mysql_native_password\0'),
        ]),
      ),
    );
    const sslRequest = () => {
      const data = socket.read(36);
      if (!data) return;
      socket.off('readable', sslRequest);
      if (dropTls) return socket.destroy();
      const secure = new tls.TLSSocket(socket, { isServer: true, key, cert });
      sockets.add(secure);
      secure.on('error', () => {});
      session(secure, salt);
    };
    if (offerTls) socket.on('readable', sslRequest);
    else socket.on('data', (chunk) => (log.authBytes += chunk.length));
  });

  function session(socket, salt) {
    let buffer = Buffer.alloc(0);
    let authenticated = false;
    let queue = Promise.resolve();
    const statements = new Map();

    const handle = async (sequence, body) => {
      if (!authenticated) {
        log.authBytes += body.length;
        const end = body.indexOf(0, 32);
        const user = body.subarray(32, end).toString();
        log.users.push(user);
        const auth = body.subarray(end + 2, end + 2 + body[end + 1]);
        const expected = nativePassword(password, salt);
        if (auth.length !== 20 || !timingSafeEqual(auth, expected)) {
          return socket.end(errorPacket(sequence + 1, 1045, 'Access denied (fake)'));
        }
        authenticated = true;
        return socket.write(ok(sequence + 1));
      }
      const [command] = body;
      if (command === 0x01) return socket.end(); // COM_QUIT
      if (command === 0x19) return undefined; // COM_STMT_CLOSE에는 응답하지 않는다.
      if (command === 0x16) {
        const sql = body.subarray(1).toString();
        const id = statements.size + 1;
        const params = (sql.match(/\?/g) ?? []).length;
        const { columns = [] } = (await respond(sql, null)) ?? {};
        statements.set(id, { sql, params, types: [] });
        const head = Buffer.alloc(12);
        head.writeUInt32LE(id, 1);
        head.writeUInt16LE(columns.length, 5);
        head.writeUInt16LE(params, 7);
        const parameter = column(['?', STRING]);
        return socket.write(
          packets([
            head,
            ...(params ? [...Array(params).fill(parameter), EOF] : []),
            ...(columns.length ? [...columns.map(column), EOF] : []),
          ]),
        );
      }
      let sql;
      let values = [];
      if (command === 0x17) {
        const statement = statements.get(body.readUInt32LE(1));
        sql = statement.sql;
        values = readParams(body, statement.params, statement.types);
      } else if (command === 0x03) {
        sql = body.subarray(1).toString();
      } else {
        return socket.write(ok(sequence + 1)); // COM_PING, COM_RESET_CONNECTION 등
      }
      log.queries.push(values.length ? `${sql} -- ${JSON.stringify(values)}` : sql);
      const reply = await respond(sql, values);
      if (reply?.error) return socket.write(errorPacket(1, reply.error[0], reply.error[1]));
      if (reply?.close) return socket.destroy();
      if (reply?.columns) {
        return socket.write(resultSet(reply, command === 0x17 ? binaryRow : textRow));
      }
      return socket.write(ok(1));
    };

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUIntLE(0, 3)) {
        const length = buffer.readUIntLE(0, 3);
        const sequence = buffer[3];
        const body = buffer.subarray(4, 4 + length);
        buffer = buffer.subarray(4 + length);
        queue = queue.then(() => handle(sequence, body));
      }
    });
  }

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    log,
    port: server.address().port,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * schema engine의 migrate 명령이 묻는 것에만 답하는 이력 상태. SQL을 실행하지 않는다.
 * failOn을 담은 문장은 오류로 답한다.
 */
export function migrationDb() {
  // socket은 실제 서버의 @@socket 값이다. 기본은 NULL.
  const db = { tables: new Set(), history: [], failOn: undefined, socket: null };
  const one = (name, type, value) => ({ columns: [[name, type]], rows: [[value]] });
  const FIELDS = [
    ['id', STRING],
    ['checksum', STRING],
    ['finished_at', DATETIME],
    ['migration_name', STRING],
    ['logs', STRING],
    ['rolled_back_at', DATETIME],
    ['started_at', DATETIME],
    ['applied_steps_count', INTEGER],
  ];
  db.respond = (sql, values) => {
    if (sql.startsWith('SELECT @@socket')) {
      return {
        columns: [
          ['@@socket', STRING],
          ['@@max_allowed_packet', INTEGER],
          ['@@wait_timeout', INTEGER],
        ],
        rows: [[db.socket, 67108864, 28800]],
      };
    }
    if (sql.includes('@@GLOBAL.version')) {
      const version = '8.0.11-TiDB-v8.5.3-serverless';
      return {
        columns: [
          ['@@version', STRING],
          ['@@GLOBAL.version', STRING],
        ],
        rows: [[version, version]],
      };
    }
    if (sql.includes('@@lower_case_table_names')) {
      return one('@@lower_case_table_names', INTEGER, 2);
    }
    if (sql.includes('GET_LOCK')) return one('lock', INTEGER, 1);
    if (sql.includes('information_schema.tables')) {
      return { columns: [['table_name', STRING]], rows: [...db.tables].sort().map((t) => [t]) };
    }
    if (sql.includes('FROM `_prisma_migrations`')) {
      if (!db.tables.has('_prisma_migrations')) {
        return { error: [1146, "Table '_prisma_migrations' doesn't exist"] };
      }
      return { columns: FIELDS, rows: db.history.map((row) => FIELDS.map(([name]) => row[name])) };
    }
    if (values === null) return undefined; // 준비 단계에서는 상태를 바꾸지 않는다.
    if (db.failOn && sql.includes(db.failOn)) return { error: [1064, 'fake syntax error'] };
    const created = /^\s*CREATE TABLE `?(\w+)/i.exec(sql);
    if (created) db.tables.add(created[1]);
    if (sql.startsWith('INSERT INTO `_prisma_migrations`')) {
      const names = [...sql.slice(0, sql.indexOf('VALUES')).matchAll(/`(\w+)`/g)].slice(1);
      const row = {
        finished_at: null,
        logs: null,
        rolled_back_at: null,
        started_at: new Date(),
        applied_steps_count: 0,
      };
      names.forEach(([, name], i) => {
        row[name] = name.endsWith('_at') ? new Date() : values[i];
      });
      db.history.push(row);
    }
    if (sql.startsWith('UPDATE `_prisma_migrations`')) {
      const row = db.history.find((item) => item.id === values.at(-1));
      const names = [...sql.slice(sql.indexOf('SET'), sql.indexOf('WHERE')).matchAll(/`(\w+)` =/g)];
      for (const [, name] of names) {
        if (name === 'applied_steps_count') row[name] += 1;
        else row[name] = name.endsWith('_at') ? new Date() : values[0];
      }
    }
    return undefined;
  };
  return db;
}
