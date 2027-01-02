// 계정·세션·refresh token. 전역 데이터라 TenantScope가 없고 모든 조건에 userId를 둔다.
import { Injectable } from '@nestjs/common';
import { Database, type Db } from '../common/database.js';
import type { SessionState } from './session-state.js';

const CLEANUP_AFTER_MS = 30 * 24 * 60 * 60_000;
const CLEANUP_BATCH = 20;
const TRANSACTION = { maxWait: 5_000, timeout: 10_000 };
const ATTEMPTS = 3;

/** 교착(1213)은 트랜잭션 전체를 다시 실행한다. */
function isDeadlock(error: unknown): boolean {
  const { code, meta } = error as {
    code?: string;
    meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
  };
  return code === 'P2034' || meta?.driverAdapterError?.cause?.originalCode === '1213';
}

export interface NewSession {
  id: string;
  userId: string;
  environment: string;
  lastTenantId: string | null;
  userAgent: string | null;
  now: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  tokenId: string;
  tokenHash: string;
}

@Injectable()
export class IdentityRepository {
  constructor(private readonly database: Database) {}

  async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.database.prisma.$transaction(work, TRANSACTION);
      } catch (error) {
        if (attempt >= ATTEMPTS || !isDeadlock(error)) throw error;
      }
    }
  }

  findUserByEmail(email: string) {
    return this.database.prisma.appUser.findUnique({
      where: { email },
      select: { id: true, displayName: true, kind: true, status: true, passwordHash: true },
    });
  }

  /** 인증 요청마다 읽는다. 세션과 계정 상태를 한 번에 확인한다. */
  async findSession(sessionId: string, userId: string) {
    const [row] = await this.database.prisma.$queryRaw<(SessionState & { displayName: string })[]>`
      SELECT s.environment, s.revoked_at AS revokedAt, s.idle_expires_at AS idleExpiresAt,
             s.absolute_expires_at AS absoluteExpiresAt, u.status, u.kind,
             u.display_name AS displayName
      FROM auth_session s JOIN app_user u ON u.id = s.user_id
      WHERE s.id = ${sessionId} AND s.user_id = ${userId}`;
    return row;
  }

  /** 쿠키 토큰의 해시로 세션을 찾는다. 잠그지 않는다. */
  async findSessionByToken(tokenHash: string) {
    const [row] = await this.database.prisma.$queryRaw<
      { sessionId: string; userId: string; environment: string; lastTenantId: string | null }[]
    >`
      SELECT s.id AS sessionId, s.user_id AS userId, s.environment,
             s.last_tenant_id AS lastTenantId
      FROM auth_refresh_token t JOIN auth_session s ON s.id = t.session_id
      WHERE t.token_hash = ${tokenHash}`;
    return row;
  }

  async lockSession(db: Db, sessionId: string) {
    const [row] = await db.$queryRaw<
      (Omit<SessionState, 'status' | 'kind'> & { userId: string; lastTenantId: string | null })[]
    >`
      SELECT user_id AS userId, environment, last_tenant_id AS lastTenantId,
             revoked_at AS revokedAt, idle_expires_at AS idleExpiresAt,
             absolute_expires_at AS absoluteExpiresAt
      FROM auth_session WHERE id = ${sessionId} FOR UPDATE`;
    return row;
  }

  async lockToken(db: Db, sessionId: string, tokenHash: string) {
    const [row] = await db.$queryRaw<{ id: string; rotatedAt: Date | null }[]>`
      SELECT id, rotated_at AS rotatedAt FROM auth_refresh_token
      WHERE session_id = ${sessionId} AND token_hash = ${tokenHash} FOR UPDATE`;
    return row;
  }

  findUser(db: Db, userId: string) {
    return db.appUser.findUnique({
      where: { id: userId },
      select: { displayName: true, kind: true, status: true },
    });
  }

  /** 아직 회전하지 않은 토큰 하나만 바꾼다. 바꾸지 못했으면 false. */
  async rotateToken(
    db: Db,
    rotation: {
      sessionId: string;
      tokenId: string;
      newTokenId: string;
      newTokenHash: string;
      now: Date;
    },
  ): Promise<boolean> {
    const { sessionId, tokenId, newTokenId, newTokenHash, now } = rotation;
    const { count } = await db.authRefreshToken.updateMany({
      where: { sessionId, id: tokenId, rotatedAt: null },
      data: { rotatedAt: now },
    });
    if (count !== 1) return false;
    await db.authRefreshToken.createMany({
      data: [{ sessionId, id: newTokenId, tokenHash: newTokenHash, createdAt: now }],
    });
    return true;
  }

  async touchSession(
    db: Db,
    sessionId: string,
    userId: string,
    data: { lastRefreshedAt: Date; idleExpiresAt: Date; lastTenantId?: string },
  ): Promise<void> {
    await db.authSession.updateMany({ where: { id: sessionId, userId }, data });
  }

  async revokeSession(
    db: Db,
    sessionId: string,
    userId: string,
    now: Date,
    reason: string,
  ): Promise<boolean> {
    const { count } = await db.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
    return count === 1;
  }

  /** 같은 계정의 로그인을 직렬화한다(세션 수 제한). 잠금 조회는 최신 값을 읽는다. */
  async lockUser(db: Db, userId: string) {
    const [row] = await db.$queryRaw<{ status: string; passwordHash: string | null }[]>`
      SELECT status, password_hash AS passwordHash FROM app_user WHERE id = ${userId} FOR UPDATE`;
    return row;
  }

  updatePasswordHash(db: Db, userId: string, passwordHash: string) {
    return db.appUser.update({
      where: { id: userId },
      data: { passwordHash },
      select: { id: true },
    });
  }

  async lastTenantId(db: Db, userId: string): Promise<string | null> {
    const session = await db.authSession.findFirst({
      where: { userId, lastTenantId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { lastTenantId: true },
    });
    return session?.lastTenantId ?? null;
  }

  /**
   * 활성 세션을 keep개만 남기고 오래된 것부터 폐기한다. 폐기한 ID를 돌려준다.
   * 일반 SELECT는 트랜잭션을 시작한 시점을 읽어, 계정 잠금을 기다리는 동안 생긴 세션을
   * 놓친다. 잠금 조회로 센다.
   */
  async revokeOldSessions(db: Db, userId: string, now: Date, keep: number): Promise<string[]> {
    const active = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM auth_session
      WHERE user_id = ${userId} AND revoked_at IS NULL
        AND absolute_expires_at > ${now} AND idle_expires_at > ${now}
      ORDER BY created_at, id FOR UPDATE`;
    const ids = active.slice(0, Math.max(0, active.length - keep)).map((row) => row.id);
    if (ids.length > 0) {
      await db.authSession.updateMany({
        where: { userId, id: { in: ids } },
        data: { revokedAt: now, revokeReason: 'SESSION_LIMIT' },
      });
    }
    return ids;
  }

  /** 끝난 지 30일이 지난 세션과 토큰을 묶음 상한을 두고 지운다. 예약 작업은 없다. */
  async deleteStaleSessions(db: Db, userId: string, now: Date): Promise<void> {
    const cutoff = new Date(now.getTime() - CLEANUP_AFTER_MS);
    const stale = await db.authSession.findMany({
      where: {
        userId,
        OR: [
          { revokedAt: { lt: cutoff } },
          { absoluteExpiresAt: { lt: cutoff } },
          { idleExpiresAt: { lt: cutoff } },
        ],
      },
      select: { id: true },
      take: CLEANUP_BATCH,
    });
    if (stale.length === 0) return;
    const ids = stale.map((session) => session.id);
    await db.authRefreshToken.deleteMany({ where: { sessionId: { in: ids } } });
    await db.authSession.deleteMany({ where: { userId, id: { in: ids } } });
  }

  /** createMany는 만든 행을 다시 읽지 않는다. ID는 호출자가 만든다. */
  async createSession(db: Db, session: NewSession): Promise<void> {
    const { tokenId, tokenHash, now, ...data } = session;
    await db.authSession.createMany({
      data: [{ ...data, lastRefreshedAt: now, createdAt: now }],
    });
    await db.authRefreshToken.createMany({
      data: [{ sessionId: session.id, id: tokenId, tokenHash, createdAt: now }],
    });
  }
}
