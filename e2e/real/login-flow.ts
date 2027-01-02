// 실제 계정의 화면 흐름. 비밀번호는 열린 브라우저 창에 사람이 직접 입력한다.
//   sops exec-env ../erp-secrets/dev.env "node scripts/with-auth.mjs home npm run test:e2e:real"
// 시험 실행기를 쓰지 않아 trace·screenshot·video·오류 문맥 파일이 생기지 않는다.
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { runAuthFlow, WEB } from './flow.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const vite = join(
  dirname(createRequire(import.meta.url).resolve('vite/package.json')),
  'bin/vite.js',
);

if (!process.env.JWT_SECRET || !process.env.AUTH_ENVIRONMENT || !process.env.DATABASE_URL) {
  console.error('DATABASE_URL, JWT_SECRET, AUTH_ENVIRONMENT가 필요합니다(사용법은 파일 첫 줄).');
  process.exit(1);
}

const servers: ChildProcess[] = [];
async function start(args: string[], cwd: string, url: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'ignore' });
  servers.push(child);
  for (let i = 0; i < 120; i += 1) {
    if (child.exitCode !== null) break;
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(
    `서버를 시작하지 못했습니다(${url}). 3000·4173 포트를 쓰는 프로세스를 확인하세요.`,
  );
}

let browser;
try {
  for (const url of [`${WEB}`, 'http://localhost:3000/health/live']) {
    if (
      await fetch(url).then(
        () => true,
        () => false,
      )
    ) {
      throw new Error(
        '3000 또는 4173 포트를 이미 쓰고 있습니다. 개발 서버를 끄고 다시 실행하세요.',
      );
    }
  }
  await start(['dist/main.js'], join(root, 'apps/api'), 'http://localhost:3000/health/live', {
    ...process.env,
    PORT: '3000',
    CORS_ORIGINS: WEB,
  });
  await start([vite, 'preview'], join(root, 'apps/web'), WEB, process.env);
  browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  await runAuthFlow({
    context,
    loginTimeout: 10 * 60_000,
    enterCredentials: async (_page, attempt) => {
      console.log(
        `\n>> 열린 브라우저 창에 이메일과 비밀번호를 직접 입력하고 로그인하세요 (${attempt}/2)`,
      );
    },
    report: (step) => console.log(`통과: ${step}`),
  });
  console.log('\n실제 계정 화면 흐름을 모두 통과했습니다.');
} catch (error) {
  // 첫 줄만 남긴다. 호출 기록에는 화면 내용이 섞일 수 있다.
  console.error(`실패: ${(error as Error).message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const server of servers) server.kill();
}
