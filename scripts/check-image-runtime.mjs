// 이미지 안에서 런타임 의존성 누락을 확인한다. CI가 stdin으로 전달하며 작업 폴더는 apps/api다.
//   docker run --rm -i --network none <image> node --input-type=module < scripts/check-image-runtime.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const apiDir = process.cwd();
const root = resolve(apiDir, '../..');
const missing = [];
let checked = 0;

function isInstalled(fromDir, name) {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', name, 'package.json'))) return true;
    if (dir === root || dir === dirname(dir)) return false;
  }
}

function checkPackage(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const optional = manifest.optionalDependencies ?? {};
  const peers = Object.keys(manifest.peerDependencies ?? {}).filter(
    (name) => !manifest.peerDependenciesMeta?.[name]?.optional,
  );
  for (const name of [...Object.keys(manifest.dependencies ?? {}), ...peers]) {
    if (!(name in optional) && !isInstalled(dir, name)) missing.push(`${manifest.name} -> ${name}`);
  }
  for (const name of Object.keys(optional)) {
    if (!isInstalled(dir, name)) console.log(`제외된 optional: ${manifest.name} -> ${name}`);
  }
  checked += 1;
  checkTree(join(dir, 'node_modules'));
}

function checkTree(modulesDir) {
  if (!existsSync(modulesDir)) return;
  for (const entry of readdirSync(modulesDir, { withFileTypes: true })) {
    // 워크스페이스 링크와 .bin 등은 건너뛴다.
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = join(modulesDir, entry.name);
    if (entry.name.startsWith('@')) checkTree(dir);
    else if (existsSync(join(dir, 'package.json'))) checkPackage(dir);
  }
}

checkTree(join(root, 'node_modules'));
checkPackage(apiDir);
if (missing.length > 0) throw new Error(`누락된 런타임 의존성:\n${missing.join('\n')}`);
console.log(`의존성 확인: 패키지 ${checked}개`);

// DB 없이 드라이버와 query compiler를 적재한다. 1번 포트에는 아무것도 없다.
const load = (path) => import(pathToFileURL(resolve(apiDir, path)).href);
const { PrismaClient } = await load('dist/generated/prisma/client.js');
const { PrismaMariaDb } = await import('@prisma/adapter-mariadb');
const client = new PrismaClient({
  adapter: new PrismaMariaDb({
    host: '127.0.0.1',
    port: 1,
    user: 'none',
    password: 'none',
    database: 'none',
    connectionLimit: 1,
    minimumIdle: 0,
    connectTimeout: 1000,
    acquireTimeout: 2000,
  }),
});
await client.$connect();
try {
  await client.$queryRaw`SELECT 1`;
  throw new Error('DB가 없어야 하는데 쿼리가 성공했습니다.');
} catch (error) {
  const text = `${error.code ?? ''} ${error.message}`;
  if (/Cannot find|MODULE_NOT_FOUND|wasm|성공했습니다/i.test(text)) throw error;
}
console.log('Prisma client와 MariaDB 드라이버 적재 확인');
process.exit(0);
