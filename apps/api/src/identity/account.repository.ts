// 계정, 초대, 재설정 링크(identity 소유 테이블). 잠금 순서: 초대 → app_user,
// app_user → 재설정 토큰 → 세션(11의 10절).
import { Injectable } from '@nestjs/common';
import type { TenantScope } from '../common/auth/access.js';
import { Database, type Db } from '../common/database.js';

const ACCOUNT = {
  id: true,
  email: true,
  displayName: true,
  kind: true,
  status: true,
  passwordHash: true,
} as const;

@Injectable()
export class AccountRepository {
  constructor(private readonly database: Database) {}

  findByEmail(email: string, db: Db = this.database.prisma) {
    return db.appUser.findUnique({ where: { email }, select: ACCOUNT });
  }

  findById(id: string, db: Db = this.database.prisma) {
    return db.appUser.findUnique({ where: { id }, select: ACCOUNT });
  }

  /** 계정 행을 잠근 뒤 최신 값을 돌려준다. */
  async lock(db: Db, userId: string) {
    const [row] = await db.$queryRaw<
      { status: string; kind: string; passwordHash: string | null }[]
    >`
      SELECT status, kind, password_hash AS passwordHash
      FROM app_user WHERE id = ${userId} FOR UPDATE`;
    return row;
  }

  async create(
    db: Db,
    account: { id: string; email: string; displayName: string; passwordHash: string; now: Date },
  ): Promise<void> {
    const { now, ...data } = account;
    await db.appUser.createMany({
      data: [{ ...data, passwordChangedAt: now, createdAt: now, updatedAt: now }],
    });
  }

  async setPassword(db: Db, userId: string, passwordHash: string, now: Date): Promise<void> {
    await db.appUser.updateMany({
      where: { id: userId },
      data: { passwordHash, passwordChangedAt: now, updatedAt: now, version: { increment: 1 } },
    });
  }

  async setStatus(db: Db, userId: string, status: 'ACTIVE' | 'DISABLED', now: Date) {
    await db.appUser.updateMany({
      where: { id: userId },
      data: { status, updatedAt: now, version: { increment: 1 } },
    });
  }

  /** 폐기되지 않은 세션을 잠그고 폐기한다. 폐기한 ID를 돌려준다. */
  async revokeSessions(
    db: Db,
    userId: string,
    now: Date,
    reason: string,
    keepSessionId = '',
  ): Promise<string[]> {
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM auth_session
      WHERE user_id = ${userId} AND revoked_at IS NULL AND id <> ${keepSessionId}
      FOR UPDATE`;
    const ids = rows.map((row) => row.id);
    if (ids.length > 0) {
      await db.authSession.updateMany({
        where: { userId, id: { in: ids } },
        data: { revokedAt: now, revokeReason: reason },
      });
    }
    return ids;
  }

  // ---- 재설정 링크 ----

  findReset(tokenHash: string, db: Db = this.database.prisma) {
    return db.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        issuedBy: true,
        issuedTenantId: true,
        expiresAt: true,
        usedAt: true,
        revokedAt: true,
      },
    });
  }

  /** 계정의 유효한 링크를 거둔다. 거둔 것이 있으면 true. */
  async revokeResets(db: Db, userId: string, now: Date): Promise<boolean> {
    const { count } = await db.passwordResetToken.updateMany({
      where: { activeUserId: userId },
      data: { activeUserId: null, revokedAt: now },
    });
    return count > 0;
  }

  async createReset(
    db: Db,
    reset: {
      userId: string;
      tokenHash: string;
      issuedBy: string | null;
      issuedTenantId: string | null;
      expiresAt: Date;
    },
  ): Promise<void> {
    await db.passwordResetToken.createMany({ data: [{ ...reset, activeUserId: reset.userId }] });
  }

  /** 사용하지 않았고 거두지 않았고 만료되지 않은 링크만 한 번 쓴다. */
  async consumeReset(db: Db, id: string, now: Date): Promise<boolean> {
    const { count } = await db.passwordResetToken.updateMany({
      where: { id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now, activeUserId: null },
    });
    return count === 1;
  }

  // ---- 초대 ----

  findInvitation(tokenHash: string, db: Db = this.database.prisma) {
    return db.userInvitation.findUnique({
      where: { tokenHash },
      select: {
        tenantId: true,
        id: true,
        email: true,
        grants: true,
        status: true,
        expiresAt: true,
        invitedByPlatformAdminId: true,
      },
    });
  }

  async lockInvitation(db: Db, { tenantId }: TenantScope, id: string) {
    const [row] = await db.$queryRaw<{ status: string; expiresAt: Date }[]>`
      SELECT status, expires_at AS expiresAt FROM user_invitation
      WHERE tenant_id = ${tenantId} AND id = ${id} FOR UPDATE`;
    return row;
  }

  findPendingInvitation(db: Db, { tenantId }: TenantScope, email: string) {
    return db.userInvitation.findUnique({
      where: { tenantId_pendingEmail: { tenantId, pendingEmail: email } },
      select: { id: true, expiresAt: true },
    });
  }

  async createInvitation(
    db: Db,
    { tenantId }: TenantScope,
    invitation: {
      id: string;
      email: string;
      tokenHash: string;
      grants: { roleId: string; scopeType: 'TENANT' }[];
      expiresAt: Date;
      invitedByPlatformAdminId: string;
    },
  ): Promise<void> {
    await db.userInvitation.createMany({
      data: [{ ...invitation, tenantId, pendingEmail: invitation.email, status: 'PENDING' }],
    });
  }

  /** 대기 중인 초대만 끝낸다. */
  async closeInvitation(
    db: Db,
    { tenantId }: TenantScope,
    id: string,
    result: { status: 'ACCEPTED'; acceptedUserId: string } | { status: 'REVOKED' },
  ): Promise<boolean> {
    const { count } = await db.userInvitation.updateMany({
      where: { tenantId, id, status: 'PENDING' },
      data: { ...result, pendingEmail: null },
    });
    return count === 1;
  }
}
