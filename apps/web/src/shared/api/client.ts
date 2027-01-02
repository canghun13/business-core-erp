// API 호출. 경로와 요청·응답 타입은 OpenAPI에서 생성한 ApiEndpoints를 따른다.
// 토큰·비밀번호·링크는 URL이나 로그에 넣지 않는다.
import { env } from '../env';
import type { ApiEndpoints, ProblemFieldError } from './schema';

export type ApiPath = keyof ApiEndpoints;
export type Method<P extends ApiPath> = keyof ApiEndpoints[P] & ('get' | 'post');
export type RequestBody<P extends ApiPath, M extends Method<P>> = ApiEndpoints[P][M] extends {
  body: infer B;
}
  ? B
  : never;
export type ResponseBody<P extends ApiPath, M extends Method<P>> = ApiEndpoints[P][M] extends {
  response: infer R;
}
  ? R
  : never;

/** 서버가 응답을 붙잡는 절전 해제까지 고려한 한 번의 요청 상한. */
const TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Retry-After(초). 없으면 null. */
    readonly retryAfter: number | null = null,
    readonly errors: ProblemFieldError[] = [],
  ) {
    super(`API ${status} ${code}`);
  }
}

/** 응답을 받지 못했다. 서버가 처리했는지 알 수 없다. */
export class NetworkError extends Error {
  constructor() {
    super('network');
  }
}

export interface SendOptions {
  body?: object;
  token?: string;
  /** 경로의 {id} 자리에 넣을 값. */
  params?: Record<string, string>;
  /** 응답 전에 페이지를 떠나도 요청을 마쳐 Set-Cookie가 저장되게 한다. */
  keepalive?: boolean;
}

export async function send<P extends ApiPath, M extends Method<P>>(
  method: M,
  path: P,
  { body, token, params = {}, keepalive }: SendOptions = {},
): Promise<ResponseBody<P, M>> {
  const url = String(path).replace(/\{(\w+)\}/g, (_, name: string) =>
    encodeURIComponent(params[name] ?? ''),
  );
  const headers: Record<string, string> = {};
  // 서버의 CSRF 검사. 상태를 바꾸는 요청에만 붙인다.
  if (method === 'post') headers['X-Requested-With'] = 'erp-web';
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${env.apiBaseUrl}${url}`, {
      method: method.toUpperCase(),
      headers,
      body: body && JSON.stringify(body),
      // refresh 쿠키는 /api/v1/auth에만 온다.
      credentials: 'include',
      keepalive,
      signal: controller.signal,
    });
    if (!response.ok) throw await problem(response);
    if (response.status === 204) return undefined as ResponseBody<P, M>;
    return (await response.json()) as ResponseBody<P, M>;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new NetworkError();
  } finally {
    clearTimeout(timer);
  }
}

async function problem(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    errors?: ProblemFieldError[];
  } | null;
  const retryAfter = Number(response.headers.get('retry-after'));
  return new ApiError(
    response.status,
    typeof body?.code === 'string' ? body.code : 'UNKNOWN',
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    Array.isArray(body?.errors) ? body.errors : [],
  );
}
