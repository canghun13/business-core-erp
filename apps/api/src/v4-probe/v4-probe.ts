// V4 공개 환경 검증용 임시 경로. 시험이 끝나면 이 폴더와 app.ts의 등록 한 줄을 지운다(e2e/v4/README.md).
// 실제 인증과 무관하다: 계정·비밀번호·JWT·DB를 쓰지 않고, 쿠키 이름·Path가 다르며, 세션은 메모리에만 있다.
import { createHash, randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { problemBody } from '../common/problem.filter.js';

export const V4_PROBE_PATH = '/api/v1/v4-probe';
/** 지우는 것을 잊어도 이 시각부터는 모든 경로가 404다. */
export const V4_PROBE_EXPIRES_AT = Date.parse('2027-01-16T00:00:00Z');
export const SESSION_SECONDS = 30 * 60;
export const MAX_SESSIONS = 20;
export const MAX_ROTATIONS = 50;
export const GRACE_MS = 10_000;
/** 두 요청이 같은 쿠키를 들고 겹치도록 갱신 응답을 늦추는 시간. */
const OVERLAP_MS = 500;

interface Session {
  /** 지금까지 발급한 토큰의 해시. 마지막 것이 현재 토큰이다. */
  hashes: string[];
  rotatedAt: number;
  expiresAt: number;
  revoked: boolean;
}

export type Refusal = 'unknown' | 'expired' | 'revoked' | 'grace' | 'reuse' | 'limit';
export type Result = { token: string; generation: number } | { reason: Refusal };

const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url');

export function createProbeSessions(now: () => number = Date.now) {
  const sessions = new Set<Session>();
  const byHash = new Map<string, Session>();

  const drop = (session: Session) => {
    sessions.delete(session);
    for (const hash of session.hashes) byHash.delete(hash);
  };
  const issue = (session: Session) => {
    const token = randomBytes(32).toString('base64url');
    const hash = sha256(token);
    session.hashes.push(hash);
    byHash.set(hash, session);
    return { token, generation: session.hashes.length - 1 };
  };
  /** 만료되지 않은 세션을 찾는다. 타이머 없이 접근할 때 지운다. */
  const find = (token: string): Session | Refusal => {
    const session = byHash.get(sha256(token));
    if (!session) return 'unknown';
    if (now() < session.expiresAt) return session;
    drop(session);
    return 'expired';
  };

  return {
    get size() {
      return sessions.size;
    },
    login(): Result {
      for (const session of sessions) if (now() >= session.expiresAt) drop(session);
      // 가득 차면 가장 오래된 것을 버린다(Set은 넣은 순서를 지킨다).
      for (const oldest of sessions) {
        if (sessions.size < MAX_SESSIONS) break;
        drop(oldest);
      }
      const session: Session = {
        hashes: [],
        rotatedAt: 0,
        expiresAt: now() + SESSION_SECONDS * 1000,
        revoked: false,
      };
      sessions.add(session);
      return issue(session);
    },
    refresh(token: string): Result {
      const session = find(token);
      if (typeof session === 'string') return { reason: session };
      if (session.revoked) return { reason: 'revoked' };
      if (sha256(token) !== session.hashes.at(-1)) {
        if (now() - session.rotatedAt <= GRACE_MS) return { reason: 'grace' };
        session.revoked = true;
        return { reason: 'reuse' };
      }
      if (session.hashes.length > MAX_ROTATIONS) return { reason: 'limit' };
      session.rotatedAt = now();
      return issue(session);
    },
    /** 브라우저는 HttpOnly 쿠키를 읽지 못하므로, 이전 토큰이 유예 뒤에 다시 온 상황을 서버에서 만든다. */
    replay(token: string): Refusal {
      const session = find(token);
      if (typeof session === 'string') return session;
      session.revoked = true;
      return 'reuse';
    },
    logout(token: string): void {
      const session = find(token);
      if (typeof session !== 'string') drop(session);
    },
  };
}

/** 대조군(Partitioned 없음)은 브라우저가 제3자 쿠키를 실제로 막는지 알려 준다. */
function cookieOf(partitioned: boolean) {
  const name = `__Secure-v4probe_${partitioned ? 'p' : 'u'}`;
  const attributes = `Path=${V4_PROBE_PATH}; Secure; HttpOnly; SameSite=None${partitioned ? '; Partitioned' : ''}`;
  return {
    name,
    set: (token: string) => `${name}=${token}; Max-Age=${SESSION_SECONDS}; ${attributes}`,
    clear: `${name}=; Max-Age=0; ${attributes}`,
  };
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === name) return value;
  }
  return undefined;
}

export function registerV4Probe(
  app: NestFastifyApplication,
  origins: string[],
  now: () => number = Date.now,
): void {
  const server = app.getHttpAdapter().getInstance();
  const sessions = createProbeSessions(now);

  interface Reply {
    code(status: number): Reply;
    type(value: string): Reply;
    send(body: object): unknown;
  }
  const refuse = (reply: Reply, status: number, reason?: string) =>
    reply
      .code(status)
      .type('application/problem+json; charset=utf-8')
      .send({ ...problemBody(status), ...(reason && { reason }) });

  for (const action of ['login', 'refresh', 'replay', 'logout'] as const) {
    server.post(
      `${V4_PROBE_PATH}/${action}`,
      {
        bodyLimit: 1024,
        // 본문을 읽기 전에 끝낸다. 폼 전송은 preflight 없이 오므로 여기서 막는다.
        onRequest: (request, reply, done) => {
          const { origin, 'x-requested-with': requestedWith } = request.headers;
          if (now() >= V4_PROBE_EXPIRES_AT) refuse(reply, 404);
          else if (!origin || !origins.includes(origin) || requestedWith !== 'erp-web') {
            refuse(reply, 403);
          } else done();
        },
        errorHandler: (error, _request, reply) => {
          const status = (error as { statusCode?: number }).statusCode;
          refuse(reply, status && status < 500 ? status : 500);
        },
      },
      async (request, reply) => {
        const body = (request.body ?? {}) as { partitioned?: unknown; overlap?: unknown };
        const cookie = cookieOf(body.partitioned !== false);
        const token = readCookie(request.headers.cookie, cookie.name);

        if (action === 'logout') {
          if (token) sessions.logout(token);
          return reply.header('set-cookie', cookie.clear).send({ status: 'logged_out' });
        }
        if (action !== 'login' && !token) return refuse(reply, 401, 'no_cookie');
        if (action === 'replay') return reply.send({ status: sessions.replay(token as string) });

        const result = action === 'login' ? sessions.login() : sessions.refresh(token as string);
        if (body.overlap === true) await new Promise((done) => setTimeout(done, OVERLAP_MS));
        // 유예 거절은 쿠키를 건드리지 않는다. 성공한 다른 요청의 새 쿠키를 지우면 안 된다.
        if ('reason' in result) return refuse(reply, 401, result.reason);
        return reply
          .header('set-cookie', cookie.set(result.token))
          .send({ status: 'ok', generation: result.generation });
      },
    );
  }
}
