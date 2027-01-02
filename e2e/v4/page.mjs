// V4: 배포할 시험 화면과 시험 경로를 로컬 HTTPS 교차 사이트로 확인한다. DB에 접속하지 않는다.
//   npm run build 뒤에  node e2e/v4/page.mjs
//   web https://localhost:47444  api https://127.0.0.1:47443
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { certificate, tlsProxy } from './tls.mjs';

import { createApp } from '../../apps/api/dist/app.js';
import { loadConfig } from '../../apps/api/dist/common/config.js';

const API = 'https://127.0.0.1:47443';
const WEB = 'https://localhost:47444';
const BASE = '/business-core-erp/';

// 공개 빌드와 같은 설정으로 임시 폴더에 빌드한다.
const webRoot = fileURLToPath(new URL('../../apps/web/', import.meta.url));
const require = createRequire(path.join(webRoot, 'package.json'));
const vite = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-v4-web-'));
const built = spawnSync(process.execPath, [vite, 'build', '--outDir', dist, '--emptyOutDir'], {
  cwd: webRoot,
  env: { ...process.env, VITE_API_BASE_URL: API, VITE_BASE_PATH: BASE },
});
if (built.status !== 0) throw new Error('web 빌드에 실패했습니다.');

const tls = certificate();
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8' };
const web = https.createServer(tls, (request, response) => {
  const relative = request.url.split('?')[0].slice(BASE.length);
  const file = path.join(dist, relative);
  const found = relative && file.startsWith(dist) && fs.existsSync(file);
  // GitHub Pages처럼 없는 경로에는 404.html을 404로 준다.
  response.writeHead(found ? 200 : 404, {
    'content-type': TYPES[found ? path.extname(file) : '.html'] ?? 'application/octet-stream',
  });
  response.end(fs.readFileSync(found ? file : path.join(dist, '404.html')));
});
let upstreamPort = 0;
const proxy = tlsProxy(tls, () => upstreamPort);
process.env.NODE_ENV = 'test';
// 요청 제한은 운영 기본값(분 30회) 그대로 둔다.
const app = await createApp(loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: WEB }));
await app.listen(0, '127.0.0.1');
upstreamPort = app.getHttpServer().address().port;
await new Promise((resolve) => proxy.listen(47443, '127.0.0.1', resolve));
await new Promise((resolve) => web.listen(47444, 'localhost', resolve));

const BROWSERS = { chrome: { channel: 'chrome' }, msedge: { channel: 'msedge' } };
const ended = (page, marker) =>
  page.getByTestId('log').filter({ hasText: marker }).waitFor({ timeout: 60_000 });

let failed = false;
try {
  let first = true;
  for (const [name, options] of Object.entries(BROWSERS)) {
    for (const block of [false, true]) {
      // 요청 제한(분 30회)을 실제 값으로 지키므로 다음 창을 기다린다.
      if (!first) await new Promise((resolve) => setTimeout(resolve, 61_000));
      first = false;
      const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-v4-profile-'));
      fs.mkdirSync(path.join(profile, 'Default'));
      fs.writeFileSync(
        path.join(profile, 'Default', 'Preferences'),
        JSON.stringify({ profile: { cookie_controls_mode: block ? 1 : 0 } }),
      );
      const context = await chromium.launchPersistentContext(profile, {
        ...options,
        ignoreHTTPSErrors: true,
        viewport: { width: 390, height: 844 }, // 휴대폰 너비에서 화면이 쓸 수 있는지 본다.
      });
      const errors = [];
      const page = await context.newPage();
      page.on('console', (message) => {
        if (message.text().includes('Content Security Policy')) errors.push(message.text());
      });
      await page.goto(`${WEB}${BASE}v4-probe`);
      await page.getByRole('button', { name: '전체 자동 실행' }).click();
      await ended(page, '--- 끝.');
      const run = await page.getByTestId('log').innerText();
      await page.reload();
      await ended(page, '페이지 로드 갱신, 대조군');
      const reloaded = await page.getByTestId('log').innerText();
      const overflow = await page.evaluate(
        'document.documentElement.scrollWidth > window.innerWidth',
      );
      console.log(`\n== ${name} / 제3자 쿠키 ${block ? '차단' : '허용'}`);
      console.log(
        run
          .split('\n')
          .slice(3)
          .map((line) => line.slice(9))
          .join('\n'),
      );
      console.log(
        reloaded
          .split('\n')
          .filter((line) => line.includes('페이지 로드'))
          .map((line) => `새로고침 후 ${line.slice(9)}`)
          .join('\n'),
      );
      console.log(`CSP 위반 ${errors.length}, 가로 넘침 ${overflow}`);
      if (run.includes('불일치') || errors.length || !reloaded.includes('Partitioned: 200')) {
        failed = true;
      }

      // 로컬 파일에서 보내는 교차 사이트 폼 전송(Origin: null).
      const attack = await context.newPage();
      await attack.goto(pathToFileURL(fileURLToPath(new URL('attack.html', import.meta.url))).href);
      await attack.getByLabel('API 주소').fill(API);
      const [response] = await Promise.all([
        attack.waitForResponse((r) => r.url().endsWith('/v4-probe/logout')),
        attack.getByRole('button', { name: '폼 전송' }).click(),
      ]);
      console.log(`파일에서 폼 로그아웃: ${response.status()}`);
      if (response.status() !== 403) failed = true;
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
} finally {
  await app.close();
  for (const server of [proxy, web]) {
    server.closeAllConnections();
    server.close();
  }
  fs.rmSync(dist, { recursive: true, force: true });
}
console.log(failed ? '\n실패' : '\n통과');
process.exitCode = failed ? 1 : 0;
