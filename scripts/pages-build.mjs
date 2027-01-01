// GitHub Pages용 web 빌드와 산출물 검사. 셸에 의존하지 않는다.
//   VITE_BASE_PATH     배포 하위 경로. 기본 /business-core-erp/
//   VITE_API_BASE_URL  공개 API 주소(https). 없으면 API에 연결하지 않는 화면을 만든다
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../apps/web/', import.meta.url));
const dist = join(web, 'dist');

function fail(message) {
  console.error(message);
  process.exit(1);
}

const base = process.env.VITE_BASE_PATH || '/business-core-erp/';
if (!base.startsWith('/') || !base.endsWith('/'))
  fail('VITE_BASE_PATH는 /로 시작하고 끝나야 합니다.');

// 값을 출력하지 않는다. 잘못 넣은 값에 인증정보가 있을 수 있다.
const api = process.env.VITE_API_BASE_URL ?? '';
if (api) {
  const url = URL.canParse(api) ? new URL(api) : null;
  if (url?.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    fail('VITE_API_BASE_URL은 계정 정보와 query가 없는 https 주소여야 합니다.');
  }
}

// 빈 값도 넘겨 apps/web/.env의 로컬 주소가 공개 빌드에 들어가지 않게 한다.
const require = createRequire(join(web, 'package.json'));
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
const result = spawnSync(process.execPath, [vite, 'build'], {
  cwd: web,
  stdio: 'inherit',
  env: { ...process.env, VITE_BASE_PATH: base, VITE_API_BASE_URL: api },
});
if (result.status !== 0) fail('web 빌드에 실패했습니다.');

const index = readFileSync(join(dist, 'index.html'), 'utf8');
if (readFileSync(join(dist, '404.html'), 'utf8') !== index)
  fail('404.html이 index.html과 다릅니다.');
const assets = [...index.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
if (assets.length === 0 || assets.some((path) => !path.startsWith(`${base}assets/`))) {
  fail(`index.html의 자산 경로가 ${base}assets/로 시작하지 않습니다.`);
}

// CSP는 첫 스크립트보다 앞에 있어야 하고, API 주소를 바꾸면 connect-src도 따라야 한다.
const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(index);
if (!csp || csp.index > index.indexOf('<script'))
  fail('index.html의 스크립트 앞에 CSP가 없습니다.');
const connect = `connect-src 'self'${api ? ` ${new URL(api).origin}` : ''};`;
if (!csp[1].includes(connect)) fail('CSP의 connect-src가 API 주소와 다릅니다.');
if (!csp[1].includes("script-src 'self';")) fail("CSP의 script-src는 'self'만 허용해야 합니다.");

const SECRETS = [/mysql:\/\//, /AGE-SECRET-KEY/, /DATABASE_URL/, /:\/\/[^/\s"'`]+:[^/\s"'`@]+@/];
const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
for (const file of files) {
  const text = readFileSync(join(file.parentPath, file.name), 'utf8');
  if (SECRETS.some((pattern) => pattern.test(text))) fail(`인증정보로 보이는 문자열: ${file.name}`);
  if (!api && text.includes('localhost:3000')) fail(`로컬 API 주소가 남아 있습니다: ${file.name}`);
}
console.log(
  `Pages 빌드 확인: 파일 ${files.length}개, 하위 경로 ${base}, API ${api ? '설정' : '없음'}`,
);
