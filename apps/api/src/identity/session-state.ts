// 갱신과 인증 요청이 함께 쓰는 세션 판정(11의 5절 환경 구속, 4절 만료).

export interface SessionState {
  environment: string;
  revokedAt: Date | null;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  status: string;
  kind: 'NORMAL' | 'DEMO';
}

export const isUsableSession = (session: SessionState, environment: string, now: Date) =>
  session.environment === environment &&
  session.revokedAt === null &&
  session.idleExpiresAt > now &&
  session.absoluteExpiresAt > now &&
  session.status === 'ACTIVE' &&
  // 시연 로그인은 아직 없다(구현 순서 7단계).
  session.kind === 'NORMAL';
