// refresh 쿠키. 11의 5절, ADR-0003. 발급과 삭제는 같은 속성을 쓴다.
import { createHash, randomBytes } from 'node:crypto';
import type { AuthConfig } from './config.js';

export type CookieScope = 'user' | 'platform';

const SCOPES = {
  user: { name: 'erp_rt', path: '/api/v1/auth' },
  platform: { name: 'erp_platform_rt', path: '/api/v1/platform/auth' },
};
// 256bit의 base64url.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const generateRefreshToken = () => randomBytes(32).toString('base64url');
/** DB에는 이 값만 저장한다. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function refreshCookie(
  auth: Pick<AuthConfig, 'crossSite' | 'secureCookie'>,
  scope: CookieScope = 'user',
) {
  const { name: base, path } = SCOPES[scope];
  const name = auth.secureCookie ? `__Secure-${base}` : base;
  const attributes = [
    `Path=${path}`,
    ...(auth.secureCookie ? ['Secure'] : []),
    'HttpOnly',
    ...(auth.crossSite ? ['SameSite=None', 'Partitioned'] : ['SameSite=Strict']),
  ].join('; ');
  const serialize = (value: string, maxAge: number) =>
    `${name}=${value}; Max-Age=${maxAge}; ${attributes}`;

  return {
    name,
    /** maxAge는 세션 절대 만료까지 남은 초. */
    set(token: string, maxAge: number): string {
      if (!TOKEN.test(token)) throw new Error('invalid refresh token');
      return serialize(token, Math.max(0, Math.floor(maxAge)));
    },
    clear: () => serialize('', 0),
    /** 같은 이름으로 서로 다른 값이 오면 어느 것도 쓰지 않는다. */
    read(header: string | undefined): string | undefined {
      const values = new Set<string>();
      for (const part of (header ?? '').split(';')) {
        const separator = part.indexOf('=');
        if (part.slice(0, separator).trim() === name) values.add(part.slice(separator + 1).trim());
      }
      const [value] = values;
      return values.size === 1 && TOKEN.test(value!) ? value : undefined;
    },
  };
}
