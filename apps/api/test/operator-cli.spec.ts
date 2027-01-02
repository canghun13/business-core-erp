// 운영자 CLI의 입력·명령 규칙(DB 없음). 실제 동작은 identity-operator.db-test.ts가 확인한다.
import { describe, expect, it, jest } from '@jest/globals';
import { PassThrough } from 'node:stream';
import type { Grants } from '../src/access/access.service.js';
import { runCommand, type CommandIo, type Services } from '../src/cli/commands.js';
import { ask, askSecret, CliError, type Terminal } from '../src/cli/prompt.js';
import { generateLinkToken, linkPath, tokenFromLink } from '../src/identity/links.js';
import { covers } from '../src/identity/password.service.js';

function terminal(isTTY = true) {
  const input = Object.assign(new PassThrough(), { isTTY, setRawMode: jest.fn() });
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk) => (written += String(chunk)));
  const io = { input, output } as unknown as Terminal;
  return { io, input, written: () => written };
}

describe('터미널 입력', () => {
  it('비밀값은 화면에 쓰지 않고, 지우기·붙여넣기·방향키를 처리한다', async () => {
    const { io, input, written } = terminal();
    const answer = askSecret('비밀번호: ', io);
    input.write('secret-valuX');
    input.write('\u007fe');
    input.write('\u001b[A\u001b[D 한글\r');
    await expect(answer).resolves.toBe('secret-value 한글');
    expect(written()).toBe('비밀번호: \n');
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
  });

  it('Ctrl+C는 취소이고 터미널 설정을 되돌린다', async () => {
    const { io, input } = terminal();
    const answer = askSecret('비밀번호: ', io);
    input.write('abc\u0003');
    await expect(answer).rejects.toThrow(CliError);
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
  });

  it('터미널이 아니면 받지 않는다', () => {
    const { io } = terminal(false);
    expect(() => askSecret('비밀번호: ', io)).toThrow(CliError);
    expect(() => ask('이메일: ', io)).toThrow(CliError);
  });
});

const PASSWORD = '올바른 말 배터리 스테이플';
const token = generateLinkToken();

function setup(answers: string[], { interactive = true, accountExists = false } = {}) {
  const printed: string[] = [];
  const secrets: string[] = [];
  const next = () => {
    if (answers.length === 0) throw new Error('unexpected question');
    return answers.shift()!;
  };
  const io: CommandIo = {
    ask: async () => next(),
    askSecret: async (question) => {
      secrets.push(question);
      return next();
    },
    print: (line) => void printed.push(line),
    interactive,
  };
  const link = { path: linkPath('invite', token), expiresAt: new Date(0) };
  const call = <T>(value: T) =>
    jest.fn<(...args: unknown[]) => Promise<T>>().mockResolvedValue(value);
  const calls = {
    createAdmin: call('id'),
    createTenant: call('id'),
    inviteTenantAdmin: call(link),
    inspect: call({ tenantName: 'T', email: 'a@b.invalid', accountExists }),
    accept: call(undefined),
    complete: call(undefined),
  };
  const services = {
    platform: calls,
    invitations: calls,
    passwords: calls,
  } as unknown as Services;
  const run = (...argv: string[]) =>
    runCommand(argv, io, services, { web: 'http://localhost:5173' });
  return { run, calls, printed, secrets };
}

describe('운영자 명령', () => {
  it('비밀번호는 입력창에서 두 번 받고, 다르면 만들지 않는다', async () => {
    const ok = setup([' Admin@Example.INVALID ', PASSWORD, PASSWORD]);
    await ok.run('admin', 'create');
    expect(ok.calls.createAdmin).toHaveBeenCalledWith('admin@example.invalid', PASSWORD);
    expect(ok.secrets).toHaveLength(2);
    expect(ok.printed.join()).not.toContain(PASSWORD);
    const differ = setup(['admin@example.invalid', PASSWORD, `${PASSWORD}!`]);
    await expect(differ.run('admin', 'create')).rejects.toThrow('두 입력이 다릅니다');
    expect(differ.calls.createAdmin).not.toHaveBeenCalled();
  });

  it.each([['--password=secret-value'], ['--token', 'secret-value'], ['--link', 'secret-value']])(
    '비밀값 인자 %s는 없고 오류에 값을 담지 않는다',
    async (...argv) => {
      const { run, calls } = setup([]);
      const error = await run('admin', 'create', ...argv).catch((e: Error) => e);
      expect(error).toBeInstanceOf(CliError);
      expect((error as Error).message).not.toContain('secret-value');
      expect(calls.createAdmin).not.toHaveBeenCalled();
    },
  );

  it('잘못된 이메일·코드·유형은 서비스에 닿지 않는다', async () => {
    const { run, calls } = setup([]);
    await expect(run('admin', 'create', '--email', 'nope')).rejects.toMatchObject({ status: 400 });
    const options = ['--admin', 'a@b.invalid', '--name', '이름'];
    await expect(run('tenant', 'create', ...options, '--code', '공 백')).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      run('tenant', 'create', ...options, '--code', 'x', '--type', 'DEMO'),
    ).rejects.toThrow('--type');
    expect(calls.createAdmin).not.toHaveBeenCalled();
    expect(calls.createTenant).not.toHaveBeenCalled();
  });

  it('링크는 터미널에만 출력하고, 아니면 만들기 전에 멈춘다', async () => {
    const args = ['--admin', 'a@b.invalid', '--tenant', 'acme', '--email', 'u@b.invalid'];
    const piped = setup([], { interactive: false });
    await expect(piped.run('invite', 'create', ...args)).rejects.toThrow('터미널');
    await expect(piped.run('reset-link', 'create', '--email', 'u@b.invalid')).rejects.toThrow(
      '터미널',
    );
    expect(piped.calls.inviteTenantAdmin).not.toHaveBeenCalled();
    const shown = setup([]);
    await shown.run('invite', 'create', ...args, '--web', 'https://web.invalid/base/');
    expect(shown.printed).toContain(`https://web.invalid/base/invite#token=${token}`);
    expect(shown.calls.inviteTenantAdmin).toHaveBeenCalledWith(
      'a@b.invalid',
      'acme',
      'u@b.invalid',
      false,
    );
  });

  it('초대 수락: 새 계정은 이름과 새 비밀번호, 기존 계정은 기존 비밀번호만 받는다', async () => {
    const link = `http://localhost:5173/invite#token=${token}`;
    const fresh = setup([link, '새 사용자', PASSWORD, PASSWORD]);
    await fresh.run('invite', 'accept');
    expect(fresh.calls.accept).toHaveBeenCalledWith({
      token,
      displayName: '새 사용자',
      password: PASSWORD,
    });
    expect(fresh.printed.join()).not.toContain(token);
    const existing = setup([token, PASSWORD], { accountExists: true });
    await existing.run('invite', 'accept');
    expect(existing.calls.accept).toHaveBeenCalledWith({ token, password: PASSWORD });
    await expect(setup(['secret-value']).run('reset-link', 'use')).rejects.toThrow('링크 형식');
  });

  it('모르는 명령은 사용법을 보여 준다', async () => {
    await expect(setup([]).run('drop', 'all')).rejects.toThrow('운영자 CLI');
  });

  it('링크에서 토큰만 읽는다', () => {
    expect(tokenFromLink(` https://x.invalid/a/reset-password#token=${token} `)).toBe(token);
    expect(tokenFromLink(token)).toBe(token);
    expect(tokenFromLink(`${token}x`)).toBeUndefined();
    expect(tokenFromLink(`https://x.invalid/?token=${token}`)).toBeUndefined();
  });
});

describe('재설정 대상의 범위', () => {
  const grants = (tenant: string[] | null, companies: Record<string, string[]> = {}): Grants => ({
    tenantWide: tenant !== null,
    tenant: new Set(tenant),
    companies: new Map(Object.entries(companies).map(([k, v]) => [k, new Set(v)])),
  });

  it.each<[string, Grants, Grants, boolean]>([
    ['권한 없는 대상', grants(['a']), grants(null), true],
    ['부분집합', grants(['a', 'b']), grants(['a'], { c1: ['b'] }), true],
    ['더 큰 권한', grants(['a']), grants(['a', 'b']), false],
    ['발급자는 기업 범위, 대상은 테넌트 범위', grants(null, { c1: ['a'] }), grants([]), false],
    ['같은 기업', grants(null, { c1: ['a'] }), grants(null, { c1: ['a'] }), true],
    ['다른 기업', grants(null, { c1: ['a'] }), grants(null, { c2: ['a'] }), false],
  ])('%s', (_, issuer, target, expected) => {
    expect(covers(issuer, target)).toBe(expected);
  });
});
