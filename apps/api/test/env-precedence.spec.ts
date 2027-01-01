// 주입한 환경 변수(sops exec-env 등)가 .env의 같은 항목보다 우선하는지 실제 로딩 코드로 확인한다.
// 실제 apps/api/.env는 읽거나 바꾸지 않는다. 소스를 apps/api와 같은 배치의 임시 폴더로 변환해
// 더미 .env를 두고 별도 Node 프로세스로 실행한다. DB 자리는 로컬 TCP 서버가 대신한다.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { transformFileSync } from '@swc/core';

const apiRoot = fileURLToPath(new URL('..', import.meta.url));
let root: string;

function transpile(source: string, target: string) {
  const { code } = transformFileSync(source, {
    swcrc: false,
    jsc: {
      target: 'es2023',
      parser: { syntax: 'typescript', decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true },
    },
    module: { type: 'es6' },
  });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, code);
}

beforeAll(() => {
  const cache = join(apiRoot, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  root = mkdtempSync(join(cache, 'env-precedence-'));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  const src = join(apiRoot, 'src');
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (file.endsWith('.ts')) {
      transpile(join(src, file), join(root, 'dist', file.replace(/\.ts$/, '.js')));
    }
  }
  transpile(join(apiRoot, 'prisma.config.ts'), join(root, 'prisma.config.js'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const writeEnvFile = (values: Record<string, string>) =>
  writeFileSync(
    join(root, '.env'),
    Object.entries(values)
      .map(([key, value]) => `${key}="${value}"\n`)
      .join(''),
  );

// 실행하는 셸에 이미 있는 값이 결과에 섞이지 않게 설정 항목을 지우고 시험 값만 넣는다.
function childEnv(injected: Record<string, string>): NodeJS.ProcessEnv {
  const configKeys =
    /^(DATABASE_.*|PORT|NODE_ENV|CORS_ORIGINS|API_DOCS_ENABLED|TRUST_PROXY|RATE_LIMIT_PER_MINUTE|HSTS_MAX_AGE)$/i;
  const base = Object.entries(process.env).filter(([key]) => !configKeys.test(key));
  return { ...Object.fromEntries(base), ...injected };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

const close = (server: Server) => new Promise((resolve) => server.close(resolve));

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

/** 접속 횟수만 세고 바로 끊는 DB 대역. */
async function fakeDatabase(user: string) {
  let connections = 0;
  const server = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  const port = await listen(server);
  return {
    url: `mysql://${user}:dummy@127.0.0.1:${port}/dummy`,
    connections: () => connections,
    close: () => close(server),
  };
}

/** main.js를 실행하고 port에서 응답하면 work를 수행한 뒤 종료한다. */
async function withApp<T>(
  port: number,
  env: NodeJS.ProcessEnv,
  work: (base: string) => Promise<T>,
) {
  const child = spawn(process.execPath, [join(root, 'dist', 'main.js')], { env, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let attempt = 0; ; attempt++) {
      if (child.exitCode !== null) throw new Error(`앱이 종료됨: ${child.exitCode}`);
      if (await fetch(`${base}/health/live`).catch(() => null)) break;
      if (attempt >= 200) throw new Error('앱이 제한 시간 안에 응답하지 않음');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return await work(base);
  } finally {
    child.kill();
    await exited;
  }
}

describe('앱 기동(main.js)', () => {
  const fileOrigin = 'http://file.invalid';
  const injectedOrigin = 'http://injected.invalid';

  async function run(inject: boolean) {
    const file = await fakeDatabase('file_user');
    const injected = await fakeDatabase('injected_user');
    const filePort = await freePort();
    const injectedPort = await freePort();
    writeEnvFile({
      PORT: String(filePort),
      DATABASE_URL: file.url,
      CORS_ORIGINS: fileOrigin,
      // .env에만 있는 항목
      HSTS_MAX_AGE: '111',
    });
    const env = childEnv(
      inject
        ? {
            PORT: String(injectedPort),
            DATABASE_URL: injected.url,
            CORS_ORIGINS: injectedOrigin,
          }
        : {},
    );
    try {
      return await withApp(inject ? injectedPort : filePort, env, async (base) => {
        const live = await fetch(`${base}/health/live`, { headers: { origin: injectedOrigin } });
        const ready = await fetch(`${base}/health/ready`);
        return {
          readyStatus: ready.status,
          allowedOrigin: live.headers.get('access-control-allow-origin'),
          hsts: live.headers.get('strict-transport-security'),
          fileConnected: file.connections() > 0,
          injectedConnected: injected.connections() > 0,
        };
      });
    } finally {
      await file.close();
      await injected.close();
    }
  }

  it('주입한 값이 없으면 .env 값을 쓴다', async () => {
    const result = await run(false);
    expect(result).toMatchObject({ fileConnected: true, injectedConnected: false });
    expect(result.allowedOrigin).toBeNull();
  }, 60_000);

  it('같은 항목은 주입한 값이 우선하고, .env에만 있는 항목은 그대로 적용된다', async () => {
    expect(await run(true)).toEqual({
      readyStatus: 503,
      allowedOrigin: injectedOrigin,
      hsts: 'max-age=111',
      fileConnected: false,
      injectedConnected: true,
    });
  }, 60_000);
});

describe('Prisma CLI 설정(prisma.config.js)', () => {
  // 출력하는 것은 더미 접속 문자열의 사용자 이름뿐이다.
  function datasourceUser(injected: Record<string, string>): string {
    writeEnvFile({ DATABASE_URL: 'mysql://file_user:dummy@file.invalid:4000/dummy' });
    const config = pathToFileURL(join(root, 'prisma.config.js')).href;
    const script = `const { default: c } = await import(${JSON.stringify(config)});
      process.stdout.write(c.datasource.url ? new URL(c.datasource.url).username : '');`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: childEnv(injected),
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    return result.stdout;
  }

  it('주입한 값이 없으면 .env 값을 쓴다', () => {
    expect(datasourceUser({})).toBe('file_user');
  });

  it('주입한 DATABASE_URL이 .env보다 우선한다', () => {
    const url = 'mysql://injected_user:dummy@injected.invalid:4000/dummy';
    expect(datasourceUser({ DATABASE_URL: url })).toBe('injected_user');
  });

  it('빈 값을 주입해도 .env 값으로 되돌아가지 않는다', () => {
    expect(datasourceUser({ DATABASE_URL: '' })).toBe('');
  });
});
