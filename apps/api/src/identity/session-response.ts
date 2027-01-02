// 로그인과 갱신이 함께 쓰는 세션 응답과 유휴 시간 규칙.
import { ACCESS_TOKEN_SECONDS, issueAccessToken } from '../common/auth/jwt.js';
import type { AuthConfig } from '../common/auth/config.js';
import type { ActiveMembership } from '../tenancy/tenancy.service.js';

export const SESSION_IDLE_MINUTES = 24 * 60;
export const SESSION_ABSOLUTE_SECONDS = 7 * 24 * 60 * 60;
const MIN_IDLE_MINUTES = 30;

export interface Session {
  accessToken: string;
  expiresIn: number;
  user: { id: string; displayName: string; kind: 'NORMAL' | 'DEMO' };
  tenantId: string | null;
  memberships: { tenantId: string; tenantName: string }[];
}

/** 여러 테넌트에 속하면 가장 엄격한 유휴 시간을 쓴다. */
export const idleMinutes = (memberships: ActiveMembership[]) =>
  Math.max(
    MIN_IDLE_MINUTES,
    Math.min(
      SESSION_IDLE_MINUTES,
      ...memberships.map((m) => m.sessionIdleMinutes ?? SESSION_IDLE_MINUTES),
    ),
  );

export function sessionResponse(
  auth: AuthConfig,
  user: Session['user'],
  sessionId: string,
  tenantId: string | null,
  memberships: ActiveMembership[],
): Session {
  return {
    accessToken: issueAccessToken(auth, 'erp-api', {
      sub: user.id,
      sid: sessionId,
      tid: tenantId ?? undefined,
    }),
    expiresIn: ACCESS_TOKEN_SECONDS,
    user: { id: user.id, displayName: user.displayName, kind: user.kind },
    tenantId,
    memberships: memberships.map(({ tenantId: id, tenantName }) => ({ tenantId: id, tenantName })),
  };
}
