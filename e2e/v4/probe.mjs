// V4: 교차 사이트 refresh 쿠키 시험. 절차와 결과는 docs/architecture/10-verification-plan.md.
//   npm run build 뒤에  node e2e/v4/probe.mjs
// 빌드한 API(CORS, 보안 헤더, 요청 제한)에 시험용 인증 경로를 붙인다. DB에 접속하지 않고 배포하지 않는다.
// 세션은 메모리에 둔다. 이 코드는 인증 구현이 아니다.
//   web  https://localhost:*    api  https://127.0.0.1:*    → 서로 다른 site
//   설치된 Chromium(Playwright), Chrome, Edge를 쓴다. 인증서를 만들 openssl이 필요하다.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

import { createApp } from '../../apps/api/dist/app.js';
import { loadConfig } from '../../apps/api/dist/common/config.js';
import { buildCsp } from '../../apps/web/src/shared/csp.ts';
import { certificate, listen, tlsProxy } from './tls.mjs';

process.env.NODE_ENV = 'test';
const GRACE_MS = 400;
const PATH = '/api/v1/auth';
const NAME = '__Secure-erp_rt';

// ---- 시험용 인증: 회전, 재사용 탐지, 철회(04의 4절) ----

const hash = (token) => createHash('sha256').update(token).digest('hex');
const tokens = new Map(); // 해시 → { family, rotatedAt }
const revoked = new Set();
const seen = []; // 인증 경로에 온 요청의 관찰
let attributes = '';
let delayMs = 0; // 갱신 응답을 늦춰 두 탭의 요청이 같은 쿠키를 들고 겹치게 한다.

function issue(family) {
  const token = randomBytes(32).toString('base64url');
  tokens.set(hash(token), { family, rotatedAt: null });
  return `${NAME}=${token}; Path=${PATH}; Max-Age=86400; ${attributes}`;
}

const cookieOf = (request) =>
  (request.headers.cookie ?? '')
    .split('; ')
    .find((part) => part.startsWith(`${NAME}=`))
    ?.slice(NAME.length + 1);

function register(app, webOrigin) {
  // Origin 정확 일치와 커스텀 헤더(04의 7절). 쿠키를 읽기 전에 거부한다.
  const guarded = (handler) => async (request, reply) => {
    const allowed =
      request.headers.origin === webOrigin && request.headers['x-requested-with'] === 'erp-web';
    const record = {
      url: request.url,
      origin: request.headers.origin,
      cookie: Boolean(cookieOf(request)),
    };
    seen.push(record);
    if (!allowed) {
      record.status = 403;
      return reply.code(403).send({ title: 'Forbidden' });
    }
    const result = handler(request, reply);
    record.status = result.status;
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return reply.code(result.status).send(result.body);
  };
  const fastify = app.getHttpAdapter().getInstance();
  // Nest의 Fastify 어댑터는 폼 본문을 기본으로 받는다. preflight 없는 폼 전송도 여기까지 온다.
  fastify.post(
    `${PATH}/login`,
    guarded((_request, reply) => {
      reply.header('set-cookie', issue(randomUUID()));
      return { status: 200, body: { ok: true } };
    }),
  );
  fastify.post(
    `${PATH}/refresh`,
    guarded((request, reply) => {
      const entry = tokens.get(hash(cookieOf(request) ?? ''));
      if (!entry || revoked.has(entry.family)) return { status: 401, body: { ok: false } };
      if (entry.rotatedAt !== null) {
        const reuse = Date.now() - entry.rotatedAt > GRACE_MS;
        if (reuse) revoked.add(entry.family);
        return { status: 401, body: { ok: false, reuse } };
      }
      entry.rotatedAt = Date.now();
      reply.header('set-cookie', issue(entry.family));
      return { status: 200, body: { ok: true } };
    }),
  );
  fastify.post(
    `${PATH}/logout`,
    guarded((request, reply) => {
      const entry = tokens.get(hash(cookieOf(request) ?? ''));
      if (entry) revoked.add(entry.family);
      reply.header('set-cookie', `${NAME}=; Path=${PATH}; Max-Age=0; ${attributes}`);
      return { status: 200, body: { ok: true } };
    }),
  );
}

// ---- 화면 ----

const pageScript = (api) => `
window.violations = [];
addEventListener('securitypolicyviolation', (e) => window.violations.push(e.violatedDirective));
window.call = async (action) => {
  try {
    const response = await fetch('${api}${PATH}/' + action, {
      method: 'POST', credentials: 'include',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'erp-web' }, body: '{}',
    });
    return response.status;
  } catch { return 'blocked'; }
};
window.locked = (action) => navigator.locks.request('erp-refresh', () => window.call(action));
`;

function pageServer(tls, api, csp) {
  return https.createServer(tls, (request, response) => {
    if (request.url === '/app.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' });
      return response.end(pageScript(api()));
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const meta = csp
      ? `<meta http-equiv="Content-Security-Policy" content="${buildCsp(api())}">`
      : '';
    response.end(`<!doctype html>${meta}<title>v4</title><script src="/app.js"></script>`);
  });
}

// ---- 실행 ----

const tls = certificate();
let apiOrigin = '';
let upstreamPort = 0;
const proxy = tlsProxy(tls, () => upstreamPort);
apiOrigin = `https://127.0.0.1:${await listen(proxy, '127.0.0.1')}`;

const web = pageServer(tls, () => apiOrigin, true);
const webOrigin = `https://localhost:${await listen(web, 'localhost')}`;
// 공격 화면: API와 같은 site의 다른 origin, 두 쪽 모두와 다른 site.
const evilNear = pageServer(tls, () => apiOrigin, false);
const evilNearOrigin = `https://127.0.0.1:${await listen(evilNear, '127.0.0.1')}`;
const evilFar = pageServer(tls, () => apiOrigin, false);
const evilFarOrigin = `https://[::1]:${await listen(evilFar, '::1')}`;

const app = await createApp(
  loadConfig({ NODE_ENV: 'test', CORS_ORIGINS: webOrigin, RATE_LIMIT_PER_MINUTE: '100000' }),
);
register(app, webOrigin);
await app.listen(0, '127.0.0.1');
upstreamPort = app.getHttpServer().address().port;

const VARIANTS = {
  'None+Partitioned': 'Secure; HttpOnly; SameSite=None; Partitioned',
  None: 'Secure; HttpOnly; SameSite=None',
  Lax: 'Secure; HttpOnly; SameSite=Lax',
  Strict: 'Secure; HttpOnly; SameSite=Strict',
};
// 프로필 설정 profile.cookie_controls_mode=1이 '서드 파티 쿠키 차단'이다.
const MODES = { 허용: false, '3P 차단': true };
const BROWSERS = { chromium: {}, chrome: { channel: 'chrome' }, msedge: { channel: 'msedge' } };

/** 로그인 → 새로고침 → 갱신 → 새로고침 → 갱신 → 로그아웃 → 갱신. */
async function flow(context) {
  const page = await context.newPage();
  await page.goto(webOrigin);
  const call = (action) => page.evaluate(`window.call('${action}')`);
  const result = [await call('login')];
  for (let i = 0; i < 2; i += 1) {
    await page.reload();
    result.push(await call('refresh'));
  }
  result.push(await call('logout'), await call('refresh'));
  const violations = await page.evaluate('window.violations');
  await page.close();
  return { result: result.join(' '), violations };
}

async function attacks(context) {
  const victim = await context.newPage();
  await victim.goto(webOrigin);
  await victim.evaluate("window.call('login')");
  const report = {};
  for (const [name, origin] of [
    ['같은 site 다른 origin', evilNearOrigin],
    ['다른 site', evilFarOrigin],
  ]) {
    const page = await context.newPage();
    await page.goto(origin);
    const before = seen.length;
    const fetched = await page.evaluate("window.call('refresh')");
    // preflight가 필요 없는 요청: 폼 전송.
    await page.evaluate(
      `(() => { const f = document.createElement('form'); f.method = 'post';
        f.action = '${apiOrigin}${PATH}/logout'; document.body.append(f); f.submit(); })()`,
    );
    await page.waitForLoadState('networkidle');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const arrived = seen.slice(before);
    report[name] = {
      fetch: fetched,
      도착: arrived.map((r) => `${r.url.split('/').pop()}:${r.status}:cookie=${r.cookie}`),
    };
    await page.close();
  }
  report['공격 뒤 정상 갱신'] = await victim.evaluate("window.call('refresh')");

  // 두 탭이 동시에 갱신: 잠금이 없으면 하나는 거절되고(유예), 있으면 둘 다 성공한다.
  const other = await context.newPage();
  await other.goto(webOrigin);
  const both = async (fn) =>
    (
      await Promise.all([
        victim.evaluate(`window.${fn}('refresh')`),
        other.evaluate(`window.${fn}('refresh')`),
      ])
    )
      .sort()
      .join(' ');
  delayMs = 150;
  report['동시 갱신(Web Locks)'] = await both('locked');
  report['동시 갱신(잠금 없음)'] = await both('call');
  delayMs = 0;
  report['유예 안 거절 뒤 갱신'] = await victim.evaluate("window.call('refresh')");

  // 회전된 토큰을 유예 뒤에 다시 쓰면 계열 전체가 폐기된다.
  const [stolen] = await context.cookies(`${apiOrigin}${PATH}/refresh`);
  await victim.evaluate("window.call('refresh')");
  await new Promise((resolve) => setTimeout(resolve, GRACE_MS + 100));
  report['탈취 토큰 재사용'] = await replay(stolen.value);
  report['폐기 뒤 정상 사용자'] = await victim.evaluate("window.call('refresh')");
  await victim.close();
  await other.close();
  return report;
}

const replay = (token) =>
  new Promise((resolve) => {
    const request = https.request(
      `${apiOrigin}${PATH}/refresh`,
      {
        method: 'POST',
        rejectUnauthorized: false, // 방금 만든 시험 인증서다.
        headers: {
          origin: webOrigin,
          'x-requested-with': 'erp-web',
          cookie: `${NAME}=${token}`,
          'content-type': 'application/json',
        },
      },
      (response) => {
        let body = '';
        response.on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve(`${response.statusCode} ${body}`));
      },
    );
    request.end('{}');
  });

/** 새 프로필로 연다. 차단 여부는 프로필 설정으로 정한다. */
async function open(options, block) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-v4-profile-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(
    path.join(profile, 'Default', 'Preferences'),
    JSON.stringify({ profile: { cookie_controls_mode: block ? 1 : 0 } }),
  );
  const context = await chromium.launchPersistentContext(profile, {
    ...options,
    ignoreHTTPSErrors: true,
  });
  return {
    context,
    async close() {
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

try {
  for (const [browserName, options] of Object.entries(BROWSERS)) {
    for (const [mode, block] of Object.entries(MODES)) {
      let first;
      try {
        first = await open(options, block);
      } catch {
        console.log(`${browserName}: 실행하지 못함`);
        break;
      }
      console.log(
        `\n== ${browserName} ${first.context.browser()?.version() ?? ''} / 제3자 쿠키 ${mode}`,
      );
      await first.close();
      for (const [variant, value] of Object.entries(VARIANTS)) {
        attributes = value;
        const session = await open(options, block);
        const { result, violations } = await flow(session.context);
        console.log(
          `  ${variant.padEnd(17)} 로그인·갱신·갱신·로그아웃·갱신 = ${result}  CSP 위반 ${violations.length}`,
        );
        await session.close();
      }
      // None은 폼 전송에 쿠키가 실려도 Origin 검사가 거부하는지 본다.
      for (const variant of ['None+Partitioned', 'None']) {
        if (block && variant === 'None') continue;
        attributes = VARIANTS[variant];
        const session = await open(options, block);
        console.log(variant, JSON.stringify(await attacks(session.context)));
        await session.close();
      }
    }
  }
} finally {
  await app.close();
  for (const server of [proxy, web, evilNear, evilFar]) {
    server.closeAllConnections();
    server.close();
  }
}
