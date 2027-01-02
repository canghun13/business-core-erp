// 로그인 상태와 토큰(11의 4절 '클라이언트'). access token은 이 객체의 메모리에만 있고
// refresh token은 HttpOnly 쿠키라 읽지 않는다. web storage는 쓰지 않는다.
import {
  ApiError,
  send,
  type ApiPath,
  type Method,
  type ResponseBody,
  type SendOptions,
} from '../../shared/api/client';
import type { ApiEndpoints, SessionResponse } from '../../shared/api/schema';

const LOGIN = '/api/v1/auth/login' satisfies keyof ApiEndpoints;
const REFRESH = '/api/v1/auth/refresh' satisfies keyof ApiEndpoints;
const LOGOUT = '/api/v1/auth/logout' satisfies keyof ApiEndpoints;

/** access token의 남은 시간이 이 이하이면 요청 전에 갱신한다. */
export const REFRESH_MARGIN_MS = 30_000;
/** REFRESH_CONFLICT 뒤의 한 번 재시도까지의 시간. */
export const CONFLICT_RETRY_MS = 1_000;

export type Status =
  'unknown' | 'restoring' | 'anonymous' | 'authenticated' | 'unavailable' | 'disabled';

export interface SessionState {
  status: Status;
  user: SessionResponse['user'] | null;
  tenantId: string | null;
  memberships: SessionResponse['memberships'];
  /** false면 브라우저가 refresh 쿠키를 보내지 않아 갱신·새로고침이 되지 않는다. */
  persistent: boolean;
  /** 로그인 화면에 알릴 이유. */
  notice: 'expired' | 'no-membership' | 'logged-out' | null;
}

const SIGNED_OUT = { user: null, tenantId: null, memberships: [], persistent: true };

export interface SessionChannel {
  postMessage(message: 'logout'): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export interface SessionDeps {
  /** 절전 해제를 기다린다. */
  wake(): Promise<unknown>;
  /** 같은 origin의 탭 사이에서도 하나씩 실행한다. */
  lock<T>(task: () => Promise<T>): Promise<T>;
  channel: SessionChannel | null;
  /** 사용자나 테넌트가 바뀌거나 로그아웃할 때 조회 캐시를 비운다. */
  onReset(): void;
  request?: typeof send;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const is = (error: unknown, status: number, ...codes: string[]) =>
  error instanceof ApiError && error.status === status && codes.includes(error.code);

export function createAuthSession({
  wake,
  lock,
  channel,
  onReset,
  request = send,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: SessionDeps) {
  let state: SessionState = { status: 'unknown', notice: null, ...SIGNED_OUT };
  let token: string | null = null;
  let expiresAt = 0;
  // 로그아웃하면 올라간다. 그 전에 시작한 갱신의 결과는 버린다.
  let epoch = 0;
  let refreshing: Promise<void> | null = null;
  let restoring: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  function set(next: Partial<SessionState>) {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  }

  function end(notice: SessionState['notice']) {
    epoch += 1;
    token = null;
    onReset();
    set({ ...SIGNED_OUT, status: 'anonymous', notice });
  }

  function apply(session: SessionResponse) {
    const changed =
      state.user !== null &&
      (state.user.id !== session.user.id || state.tenantId !== session.tenantId);
    token = session.accessToken;
    expiresAt = now() + session.expiresIn * 1000;
    if (changed) onReset();
    set({
      status: 'authenticated',
      user: session.user,
      tenantId: session.tenantId,
      memberships: session.memberships,
      notice: null,
    });
  }

  const postRefresh = (tenantId: string | null) =>
    // 회전 중에 새로고침해도 새 쿠키를 잃지 않아야 한다. 잃으면 다음 갱신이 재사용이 된다.
    request('post', REFRESH, { body: tenantId ? { tenantId } : {}, keepalive: true });

  /** 잠금 안에서 쿠키를 한 번 회전한다. */
  async function rotate(tenantId: string | null): Promise<void> {
    const started = epoch;
    try {
      let session: SessionResponse;
      try {
        session = await postRefresh(tenantId);
      } catch (error) {
        if (!is(error, 401, 'REFRESH_CONFLICT')) throw error;
        // 다른 요청이 방금 회전했다. 새 쿠키가 저장된 뒤 한 번만 다시 보낸다.
        await sleep(CONFLICT_RETRY_MS);
        session = await postRefresh(tenantId);
      }
      if (started === epoch) apply(session);
    } catch (error) {
      if (started !== epoch) return;
      // 보고 있던 테넌트에 더는 속하지 않는다.
      if (is(error, 404, 'NOT_FOUND') && tenantId) return rotate(null);
      if (is(error, 401, 'SESSION_EXPIRED')) {
        end(state.status === 'authenticated' ? 'expired' : null);
      } else if (is(error, 403, 'NO_ACTIVE_MEMBERSHIP')) {
        end('no-membership');
      } else if (is(error, 404, 'NOT_FOUND')) {
        token = null;
        set({ ...SIGNED_OUT, status: 'disabled' });
      }
      // 네트워크 오류·429·503·반복 충돌은 로그아웃이 아니다.
      throw error;
    }
  }

  /** 한 탭의 동시 요청은 갱신 하나를 함께 기다린다. */
  function refresh(): Promise<void> {
    refreshing ??= lock(() => rotate(state.tenantId)).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  if (channel) {
    channel.addEventListener('message', (event) => {
      if (event.data === 'logout') end('logged-out');
    });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh,

    /** 앱을 열었을 때 쿠키로 세션을 되살린다. 여러 번 불러도 한 번만 한다. */
    restore(): Promise<void> {
      if (state.status !== 'unknown' && state.status !== 'unavailable') return Promise.resolve();
      restoring ??= (async () => {
        set({ status: 'restoring' });
        try {
          await wake();
          await refresh();
        } catch {
          // 갱신이 상태를 정하지 않았으면 일시 오류다.
          if (state.status === 'restoring') set({ status: 'unavailable' });
        } finally {
          restoring = null;
        }
      })();
      return restoring;
    },

    login(email: string, password: string): Promise<void> {
      return lock(async () => {
        const session = await request('post', LOGIN, { body: { email, password } });
        epoch += 1;
        const started = epoch;
        // 쿠키가 저장됐는지 바로 확인한다(11의 5절). 확인이 끝난 뒤에 로그인 상태로 바꾼다.
        // 먼저 바꾸면 화면 이동·새로고침이 회전 중인 응답과 겹쳐 새 쿠키를 잃을 수 있다.
        let current = session;
        let persistent = true;
        try {
          current = await postRefresh(session.tenantId);
        } catch (error) {
          persistent = !is(error, 401, 'SESSION_EXPIRED');
        }
        if (started !== epoch) return;
        onReset();
        set({ ...SIGNED_OUT, persistent });
        apply(current);
      });
    },

    /** 실패하면 쿠키가 남아 있으므로 로그인 상태를 유지하고 오류를 돌려준다. */
    async logout(): Promise<void> {
      await lock(() => request('post', LOGOUT, { keepalive: true }));
      end('logged-out');
      channel?.postMessage('logout');
    },

    async switchTenant(tenantId: string): Promise<void> {
      await lock(() => rotate(tenantId));
    },

    /** 인증이 필요한 요청. 만료가 가까우면 먼저 갱신하고, 401은 한 번만 다시 보낸다. */
    async call<P extends ApiPath, M extends Method<P>>(
      method: M,
      path: P,
      options: Omit<SendOptions, 'token'> = {},
    ): Promise<ResponseBody<P, M>> {
      const expired = () => new ApiError(401, 'SESSION_EXPIRED');
      if (!token) throw expired();
      if (expiresAt - now() <= REFRESH_MARGIN_MS) {
        try {
          await refresh();
        } catch (error) {
          // 아직 만료 전이면 지금 토큰으로 계속한다.
          if (!token || expiresAt <= now()) throw error;
        }
      }
      const used = token;
      if (!used) throw expired();
      try {
        return await request(method, path, { ...options, token: used });
      } catch (error) {
        if (is(error, 401, 'TOKEN_EXPIRED')) {
          // 처리되지 않은 요청이다. 그사이 다른 요청이 갱신했으면 다시 갱신하지 않는다.
          if (token === used) await refresh();
          if (!token) throw expired();
          return request(method, path, { ...options, token });
        }
        if (is(error, 401, 'SESSION_EXPIRED', 'UNAUTHENTICATED') && token === used) end('expired');
        else if (is(error, 403, 'NO_ACTIVE_MEMBERSHIP') && token === used) {
          // 테넌트에서 빠졌다. 갱신이 남은 소속으로 옮기거나 세션을 끝낸다.
          await refresh().catch(() => {});
        }
        throw error;
      }
    },
  };
}

export type AuthSession = ReturnType<typeof createAuthSession>;
