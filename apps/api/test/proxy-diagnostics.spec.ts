import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { IncomingMessage } from 'node:http';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/common/config.js';
import { createProxyDiagnostics } from '../src/common/proxy-diagnostics.js';

const runId = 'run-0123-abcd';
const url = `/api/v1/proxy-check?net=A&diag=${runId}`;
let app: NestFastifyApplication | undefined;
let logged: string[] = [];

beforeEach(() => {
  logged = [];
  jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
    logged.push(String(message));
  });
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  jest.restoreAllMocks();
});

async function start(env: Record<string, string> = {}) {
  app = await createApp(loadConfig({ NODE_ENV: 'test', ...env }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

const lines = () => logged.filter((line) => line.startsWith('{"diag":"proxy"'));

function request(
  headers: Record<string, string> = {},
  options: { url?: string; method?: string; remoteAddress?: string } = {},
): IncomingMessage {
  return {
    method: options.method ?? 'GET',
    url: options.url ?? url,
    headers,
    socket: { remoteAddress: options.remoteAddress ?? '10.1.2.3' },
  } as unknown as IncomingMessage;
}

function record(headers: Record<string, string> = {}, remoteAddress?: string) {
  const written: string[] = [];
  createProxyDiagnostics(runId, (line) => written.push(line))(request(headers, { remoteAddress }));
  return { line: written[0]!, data: JSON.parse(written[0]!) };
}

describe('활성화', () => {
  it('기본은 꺼져 있다', async () => {
    expect(loadConfig({}).proxyDiagnosticsRunId).toBeNull();
    expect(loadConfig({ PROXY_DIAGNOSTICS: '' }).proxyDiagnosticsRunId).toBeNull();
    await start();
    await app!.inject({ url });
    expect(lines()).toHaveLength(0);
  });

  it('지정한 확인 요청만 기록한다', async () => {
    await start({ PROXY_DIAGNOSTICS: runId });
    for (const other of [
      '/api/v1/proxy-check',
      '/api/v1/proxy-check?diag=run-9999-zzzz',
      `/api/v1/proxy-check?diag=${runId}x`,
      `/api/v1/other?diag=${runId}`,
      `/api/v1/proxy-check/x?diag=${runId}`,
      `/api/v1/proxy-check?diag=${runId}&pad=${'a'.repeat(600)}`,
    ]) {
      await app!.inject({ url: other });
    }
    await app!.inject({ method: 'POST', url });
    expect(lines()).toHaveLength(0);
    await app!.inject({ url });
    expect(lines()).toHaveLength(1);
  });

  it('형식이 다른 실행 ID는 원문 없이 거부한다', () => {
    for (const value of ['short', 'has space 12345', 'a'.repeat(65)]) {
      let message = '';
      try {
        loadConfig({ PROXY_DIAGNOSTICS: value });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('PROXY_DIAGNOSTICS');
      expect(message).not.toContain(value);
    }
  });
});

describe('기록 내용', () => {
  it('종류, 위치, 일치 여부만 남기고 원문을 남기지 않는다', () => {
    const { line, data } = record(
      {
        'x-forwarded-for': '203.0.113.7, 8.8.8.8, 172.70.1.1, 192.168.9.9',
        'cf-connecting-ip': '8.8.8.8',
        'true-client-ip': '198.51.100.9',
        'x-real-ip': 'free text 9.9.9.9',
        forwarded: 'for=9.9.9.9;secret=abc',
        authorization: 'Bearer token-value',
        cookie: 'session=cookie-value',
        'x-custom': 'custom-value',
      },
      '127.0.0.1',
    );
    expect(data.socket).toMatchObject({ kind: 'loopback', family: 4 });
    expect(data.forwardedFor.map((entry: { kind: string }) => entry.kind)).toEqual([
      'private',
      'cloudflare',
      'public',
      'marker',
    ]);
    expect(data.marker).toBe(4);
    expect(data.headers['cf-connecting-ip']).toMatchObject({ kind: 'public', matches: [3] });
    expect(data.headers['true-client-ip']).toMatchObject({ kind: 'probe', matches: [] });
    expect(data.headers['x-real-ip']).toMatchObject({ present: true, kind: 'invalid' });
    expect(data.forwarded).toBe(true);
    for (const secret of [
      '127.0.0.1',
      '203.0.113.7',
      '8.8.8.8',
      '172.70.1.1',
      '192.168.9.9',
      '198.51.100.9',
      '9.9.9.9',
      'token-value',
      'cookie-value',
      'custom-value',
      'secret=abc',
      'proxy-check',
      runId,
    ]) {
      expect(line).not.toContain(secret);
    }
  });

  it.each([
    ['10.0.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['100.64.0.1', 'cgnat'],
    ['169.254.1.1', 'linklocal'],
    ['::1', 'loopback'],
    ['fd00::1', 'private'],
    ['fe80::1%eth0', 'linklocal'],
    ['2606:4700::1', 'cloudflare'],
    ['::ffff:10.0.0.1', 'private'],
    ['2001:db8::1', 'public'],
  ])('%s의 종류는 %s다', (address, kind) => {
    expect(record({}, address).data.socket.kind).toBe(kind);
  });

  it('태그는 16자리이고 같은 프로세스에서만 비교할 수 있다', () => {
    const written: string[] = [];
    const diagnose = createProxyDiagnostics(runId, (line) => written.push(line));
    diagnose(request({ 'x-forwarded-for': '2001:DB8:0::1' }));
    diagnose(request({ 'x-forwarded-for': '2001:db8::1' }));
    diagnose(request({ 'x-forwarded-for': '2001:db8::2' }));
    const [first, same, different] = written.map((line) => JSON.parse(line));
    expect(first.forwardedFor[0].tag).toMatch(/^[0-9a-f]{16}$/);
    expect(same.forwardedFor[0].tag).toBe(first.forwardedFor[0].tag);
    expect(different.forwardedFor[0].tag).not.toBe(first.forwardedFor[0].tag);

    const other = record({ 'x-forwarded-for': '2001:db8::1' }).data;
    expect(other.process).not.toBe(first.process);
    expect(other.forwardedFor[0].tag).not.toBe(first.forwardedFor[0].tag);
  });
});

describe('비정상 입력과 상한', () => {
  it.each([
    '8.8.8.8:443',
    '[2001:db8::1]:443',
    'unknown',
    ',,,,',
    '<script>alert(1)</script>',
    '\u0000\r\n{"diag":"forged"}',
    `${'9'.repeat(5000)}`,
  ])('주소가 아닌 값은 종류만 남긴다 (%#)', (value) => {
    const { line, data } = record({ 'x-forwarded-for': value, 'cf-connecting-ip': value });
    for (const entry of data.forwardedFor) {
      expect(entry).toEqual({ position: entry.position, kind: 'invalid' });
    }
    expect(line).not.toContain('script');
    expect(line).not.toContain('forged');
    expect(line).not.toContain('8.8.8.8');
    expect(line.length).toBeLessThan(2000);
  });

  it('긴 X-Forwarded-For는 오른쪽 10개까지만 분석한다', () => {
    const value = Array.from({ length: 2000 }, (_, i) => `10.0.${i >> 8}.${i & 0xff}`).join(', ');
    const { line, data } = record({ 'x-forwarded-for': value });
    expect(data.truncated).toBe(true);
    expect(data.forwardedFor).toHaveLength(10);
    expect(line.length).toBeLessThan(2000);
  });

  it('프로세스당 50줄까지만 남긴다', () => {
    const write = jest.fn<(line: string) => void>();
    const diagnose = createProxyDiagnostics(runId, write);
    for (let i = 0; i < 500; i++) diagnose(request());
    expect(write).toHaveBeenCalledTimes(50);
  });

  it('기록이나 입력 처리에서 오류가 나도 던지지 않는다', () => {
    const failing = createProxyDiagnostics(runId, () => {
      throw new Error('log failure');
    });
    expect(() => failing(request())).not.toThrow();
    const broken = { method: 'GET', url } as unknown as IncomingMessage;
    expect(() => createProxyDiagnostics(runId, () => {})(broken)).not.toThrow();
  });
});

describe('기존 동작 유지', () => {
  async function responses(env: Record<string, string>) {
    await start({ RATE_LIMIT_PER_MINUTE: '2', ...env });
    const results = [];
    for (let i = 1; i <= 4; i++) {
      const response = await app!.inject({
        url,
        remoteAddress: '10.0.0.5',
        headers: { 'x-forwarded-for': `198.51.100.${i}` },
      });
      const headers = { ...response.headers };
      delete headers.date;
      delete headers['retry-after'];
      results.push({
        status: response.statusCode,
        headers,
        body: response.body.replace(/"traceId":"[^"]+"/, ''),
      });
    }
    await app!.close();
    app = undefined;
    return results;
  }

  it('켜도 응답과 요청 제한이 같고, 제한된 요청은 기록하지 않는다', async () => {
    const off = await responses({});
    const on = await responses({ PROXY_DIAGNOSTICS: runId });
    expect(on).toEqual(off);
    expect(on.map((response) => response.status)).toEqual([404, 404, 429, 429]);
    expect(lines()).toHaveLength(2);
  });

  it('로그 출력이 실패해도 응답한다', async () => {
    await start({ PROXY_DIAGNOSTICS: runId });
    // 기동 로그는 지난 뒤에 실패시킨다.
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {
      throw new Error('log failure');
    });
    expect((await app!.inject({ url })).statusCode).toBe(404);
    expect(log).toHaveBeenCalled();
  });
});
