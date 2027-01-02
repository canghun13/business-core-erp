// V4 로컬 시험의 HTTPS 도구. 인증서를 만들 openssl이 필요하다.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

export function certificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-v4-'));
  const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout?.trim() ?? '';
  const openssl = [
    'openssl',
    ...['mingw64/bin', 'ucrt64/bin', 'usr/bin'].map((d) =>
      path.resolve(git, '../../..', d, 'openssl.exe'),
    ),
  ].find((command) => spawnSync(command, ['version']).status === 0);
  if (!openssl) throw new Error('openssl이 없습니다.');
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  const made = spawnSync(openssl, [
    ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost'],
    ...[
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1',
      '-keyout',
      key,
      '-out',
      cert,
    ],
  ]);
  if (made.status !== 0) throw new Error('인증서를 만들지 못했습니다.');
  const result = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

export const listen = (server, host) =>
  new Promise((resolve) => server.listen(0, host, () => resolve(server.address().port)));

/** Render처럼 앞단이 TLS를 끝내고 API에는 HTTP로 전달한다. */
export const tlsProxy = (tls, upstreamPort) =>
  https.createServer(tls, (request, response) => {
    const { url: target, method, headers } = request;
    const forward = http.request(
      { host: '127.0.0.1', port: upstreamPort(), path: target, method, headers },
      (reply) => {
        response.writeHead(reply.statusCode, reply.headers);
        reply.pipe(response);
      },
    );
    request.pipe(forward);
  });
