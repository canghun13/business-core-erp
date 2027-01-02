import { describe, expect, it, jest } from '@jest/globals';
import { ApiError, NetworkError } from '../../shared/api/client';
import type { SessionResponse } from '../../shared/api/schema';
import { createAuthSession, type SessionDeps } from './session';

const REFRESH = '/api/v1/auth/refresh';
const ME = '/api/v1/auth/me';

const session = (n: number, extra: Partial<SessionResponse> = {}): SessionResponse => ({
  accessToken: `access-${n}`,
  expiresIn: 600,
  user: { id: 'u1', displayName: '가', kind: 'NORMAL' },
  tenantId: 't1',
  memberships: [{ tenantId: 't1', tenantName: '하나' }],
  ...extra,
});
const refused = (status: number, code: string) => new ApiError(status, code);

type Call = { path: string; token?: string; body?: unknown };

/** 응답을 순서대로 돌려주는 대역. 함수면 호출하고 Error면 던진다. */
function setup(replies: Record<string, unknown[]> = {}) {
  const calls: Call[] = [];
  let time = 1_000_000;
  let listener: ((event: { data: unknown }) => void) | undefined;
  const posted: string[] = [];
  const onReset = jest.fn();
  const request = (async (
    _method: string,
    path: string,
    options: { token?: string; body?: unknown } = {},
  ) => {
    calls.push({ path, token: options.token, body: options.body });
    let reply = replies[path]?.shift();
    if (reply === undefined) throw new Error(`unexpected ${path}`);
    if (typeof reply === 'function') reply = await (reply as () => unknown)();
    if (reply instanceof Error) throw reply;
    return reply;
  }) as unknown as NonNullable<SessionDeps['request']>;

  let tail: Promise<unknown> = Promise.resolve();
  const auth = createAuthSession({
    request,
    wake: async () => {},
    lock: <T>(task: () => Promise<T>) => {
      const run = tail.then(task, task);
      tail = run.catch(() => {});
      return run;
    },
    channel: {
      postMessage: (message) => posted.push(message),
      addEventListener: (_type, next) => {
        listener = next;
      },
    },
    onReset,
    now: () => time,
    sleep: async () => {},
  });
  return {
    auth,
    calls,
    posted,
    onReset,
    count: (path: string) => calls.filter((call) => call.path === path).length,
    advance: (ms: number) => {
      time += ms;
    },
    receive: (data: unknown) => listener!({ data }),
  };
}

/** 풀어 주기 전까지 응답하지 않는다. */
function gate<T>(value: T) {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    reply: async () => {
      await opened;
      return value;
    },
    open,
  };
}

async function restored(replies: Record<string, unknown[]> = {}) {
  const context = setup({ ...replies, [REFRESH]: [session(1), ...(replies[REFRESH] ?? [])] });
  await context.auth.restore();
  return context;
}

describe('세션 복원', () => {
  it('여러 화면이 동시에 불러도 갱신은 한 번이다', async () => {
    const { auth, count } = setup({ [REFRESH]: [session(1)] });
    await Promise.all([auth.restore(), auth.restore()]);
    await auth.restore();
    expect(count(REFRESH)).toBe(1);
    expect(auth.getState().status).toBe('authenticated');
  });

  it.each([
    [refused(401, 'SESSION_EXPIRED'), 'anonymous'],
    [refused(404, 'NOT_FOUND'), 'disabled'],
    [refused(429, 'TOO_MANY_REQUESTS'), 'unavailable'],
    [refused(503, 'DATABASE_UNAVAILABLE'), 'unavailable'],
    [new NetworkError(), 'unavailable'],
  ])('%s이면 %s 상태다', async (failure, status) => {
    const { auth } = setup({ [REFRESH]: [failure] });
    await auth.restore();
    expect(auth.getState()).toMatchObject({ status, notice: null });
  });

  it('REFRESH_CONFLICT는 한 번 더 시도한다', async () => {
    const { auth, count } = setup({ [REFRESH]: [refused(401, 'REFRESH_CONFLICT'), session(1)] });
    await auth.restore();
    expect(count(REFRESH)).toBe(2);
    expect(auth.getState().status).toBe('authenticated');
  });

  it('충돌이 반복되면 로그아웃하지 않고 다시 시도하게 둔다', async () => {
    const conflict = refused(401, 'REFRESH_CONFLICT');
    const { auth, count } = setup({ [REFRESH]: [conflict, conflict] });
    await auth.restore();
    expect(count(REFRESH)).toBe(2);
    expect(auth.getState().status).toBe('unavailable');
  });

  it('토큰을 web storage에 쓰지 않는다', async () => {
    const write = jest.spyOn(Storage.prototype, 'setItem');
    await restored();
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });
});

describe('인증 요청', () => {
  it('만료가 가까우면 동시 요청이 갱신 하나를 함께 기다린다', async () => {
    const context = await restored({ [REFRESH]: [session(2)], [ME]: [{}, {}, {}] });
    context.advance(571_000);
    await Promise.all([1, 2, 3].map(() => context.auth.call('get', ME)));
    expect(context.count(REFRESH)).toBe(2);
    expect(context.calls.filter((c) => c.path === ME).map((c) => c.token)).toEqual(
      Array(3).fill('access-2'),
    );
  });

  it('만료가 멀면 갱신하지 않는다', async () => {
    const context = await restored({ [ME]: [{}] });
    context.advance(500_000);
    await context.auth.call('get', ME);
    expect(context.count(REFRESH)).toBe(1);
  });

  it('TOKEN_EXPIRED인 동시 요청은 한 번 갱신하고 한 번씩만 다시 보낸다', async () => {
    const expired = refused(401, 'TOKEN_EXPIRED');
    const context = await restored({
      [REFRESH]: [session(2)],
      [ME]: [expired, expired, { a: 1 }, { a: 2 }],
    });
    await Promise.all([context.auth.call('get', ME), context.auth.call('get', ME)]);
    expect(context.count(REFRESH)).toBe(2);
    expect(context.count(ME)).toBe(4);
  });

  it('갱신이 일시 실패해도 만료 전이면 지금 토큰을 쓰고 로그인을 유지한다', async () => {
    const context = await restored({ [REFRESH]: [new NetworkError()], [ME]: [{}] });
    context.advance(590_000);
    await context.auth.call('get', ME);
    expect(context.auth.getState().status).toBe('authenticated');
  });

  it('폐기된 세션은 상태와 캐시를 버린다', async () => {
    const context = await restored({ [ME]: [refused(401, 'SESSION_EXPIRED')] });
    context.onReset.mockClear();
    await expect(context.auth.call('get', ME)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(context.auth.getState()).toMatchObject({
      status: 'anonymous',
      notice: 'expired',
      user: null,
    });
    expect(context.onReset).toHaveBeenCalled();
  });

  it('갱신이 재사용·만료로 거절되면 로그아웃 상태다', async () => {
    const context = await restored({ [REFRESH]: [refused(401, 'SESSION_EXPIRED')] });
    context.advance(600_000);
    await expect(context.auth.call('get', ME)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(context.auth.getState().status).toBe('anonymous');
  });
});

describe('로그아웃과 탭', () => {
  it('로그아웃하면 토큰과 캐시를 버리고 다른 탭에는 사실만 알린다', async () => {
    const context = await restored({ '/api/v1/auth/logout': [null] });
    context.onReset.mockClear();
    await context.auth.logout();
    expect(context.posted).toEqual(['logout']);
    expect(context.onReset).toHaveBeenCalled();
    expect(context.auth.getState()).toMatchObject({ status: 'anonymous', notice: 'logged-out' });
    await expect(context.auth.call('get', ME)).rejects.toBeInstanceOf(ApiError);
  });

  it('로그아웃이 실패하면 쿠키가 남으므로 로그인 상태를 유지한다', async () => {
    const context = await restored({ '/api/v1/auth/logout': [new NetworkError()] });
    await expect(context.auth.logout()).rejects.toBeInstanceOf(NetworkError);
    expect(context.auth.getState().status).toBe('authenticated');
    expect(context.posted).toEqual([]);
  });

  it('다른 탭의 로그아웃 뒤에 도착한 갱신 결과는 버린다', async () => {
    const late = gate(session(2));
    const context = await restored({ [REFRESH]: [late.reply] });
    const pending = context.auth.refresh();
    await Promise.resolve();
    context.receive('logout');
    late.open();
    await pending;
    expect(context.auth.getState().status).toBe('anonymous');
  });
});

describe('로그인과 테넌트', () => {
  const LOGIN = '/api/v1/auth/login';

  it('로그인 직후 갱신해 쿠키를 확인하고, 보내지 않으면 알린다', async () => {
    const { auth, count } = setup({
      [LOGIN]: [session(1)],
      [REFRESH]: [refused(401, 'SESSION_EXPIRED')],
    });
    await auth.login('a@example.invalid', 'pw');
    expect(count(REFRESH)).toBe(1);
    expect(auth.getState()).toMatchObject({ status: 'authenticated', persistent: false });
  });

  it('쿠키 확인 갱신이 끝나기 전에는 로그인 상태로 바꾸지 않는다', async () => {
    const probe = gate(session(2));
    const { auth, count } = setup({ [LOGIN]: [session(1)], [REFRESH]: [probe.reply] });
    const pending = auth.login('a@example.invalid', 'pw');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(count(REFRESH)).toBe(1);
    expect(auth.getState().status).toBe('unknown');
    probe.open();
    await pending;
    expect(auth.getState().status).toBe('authenticated');
  });

  it('테넌트를 바꾸면 캐시를 비우고, 빠진 테넌트면 남은 소속으로 돌아간다', async () => {
    const context = await restored({
      [REFRESH]: [
        session(2, { tenantId: 't2' }),
        refused(404, 'NOT_FOUND'),
        session(3, { tenantId: 't1' }),
      ],
    });
    context.onReset.mockClear();
    await context.auth.switchTenant('t2');
    expect(context.onReset).toHaveBeenCalledTimes(1);
    await context.auth.refresh();
    expect(context.calls.at(-2)!.body).toEqual({ tenantId: 't2' });
    expect(context.calls.at(-1)!.body).toEqual({});
    expect(context.auth.getState().tenantId).toBe('t1');
  });
});
