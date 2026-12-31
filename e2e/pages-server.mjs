// GitHub Pages의 프로젝트 사이트 동작을 흉내 낸다. vite preview는 SPA 경로를 스스로 처리하므로
// 404.html 방식을 확인할 수 없다.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../apps/web/dist', import.meta.url));
const base = process.env.VITE_BASE_PATH || '/business-core-erp/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

async function read(path) {
  const file = normalize(join(dist, path));
  if (!file.startsWith(dist + sep)) return null;
  return readFile(file).then(
    (body) => ({ body, type: TYPES[extname(file)] ?? 'application/octet-stream' }),
    () => null,
  );
}

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  // 디렉터리는 /를 붙인 주소로 보낸다.
  if (pathname === base.slice(0, -1)) {
    response.writeHead(301, { location: base }).end();
    return;
  }
  const relative = pathname.startsWith(base) ? pathname.slice(base.length) : null;
  const found = relative === null ? null : await read(relative || 'index.html');
  const file = found ?? (await read('404.html'));
  response.writeHead(found ? 200 : 404, { 'content-type': file.type }).end(file.body);
}).listen(4174);
