// 비밀번호 변경, 재설정 링크, 계정 상태(11의 2·3절).
// 잠금 순서: app_user → 재설정 토큰 → 세션.
import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService, type Grants } from '../access/access.service.js';
import { AuditService, type AuthEventInput } from '../audit/audit.service.js';
import type { Principal } from '../common/auth/access.js';
import { hashToken } from '../common/auth/cookie.js';
import type { createLoginThrottle } from '../common/auth/login-throttle.js';
import { passwordViolations, type createPasswordHasher } from '../common/auth/password.js';
import { Database, type Db } from '../common/database.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { AccountRepository } from './account.repository.js';
import { IdentityRepository } from './identity.repository.js';
import { policyError } from './invitation.service.js';
import { generateLinkToken, linkPath, RESET_MINUTES } from './links.js';
import { LOGIN_THROTTLE, PASSWORD_HASHER } from './login.service.js';
import { checkPassword } from './password-check.js';
import { AUTH_ENVIRONMENT_NAME } from './tokens.js';

const RESET_PERMISSION = 'identity.member:reset-password';
const notFound = () => new NotFoundException();
const mismatch = () => new UnprocessableEntityException({ code: 'CURRENT_PASSWORD_MISMATCH' });
const notAllowed = () => new UnprocessableEntityException({ code: 'RESET_NOT_ALLOWED' });

/** target의 모든 권한이 issuer의 범위 안인가. */
export const covers = (issuer: Grants, target: Grants) =>
  [...target.tenant].every((permission) => issuer.tenant.has(permission)) &&
  (!target.tenantWide || issuer.tenantWide) &&
  [...target.companies].every(([company, permissions]) =>
    [...permissions].every(
      (permission) =>
        issuer.tenant.has(permission) || issuer.companies.get(company)?.has(permission),
    ),
  );

@Injectable()
export class PasswordService {
  constructor(
    private readonly database: Database,
    private readonly repository: IdentityRepository,
    private readonly accounts: AccountRepository,
    private readonly tenancy: TenancyService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: ReturnType<typeof createPasswordHasher>,
    @Inject(LOGIN_THROTTLE)
    private readonly throttle: ReturnType<typeof createLoginThrottle>,
    @Inject(AUTH_ENVIRONMENT_NAME) private readonly environment: string,
  ) {}

  /** 현재 세션은 남기고 나머지 세션과 재설정 링크를 거둔다. */
  async change(
    principal: Pick<Principal, 'userId' | 'sessionId'>,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const { userId, sessionId } = principal;
    const account = await this.accounts.findById(userId);
    if (!account) throw notFound();
    const { valid, delayStarted } = await checkPassword(
      this.throttle,
      this.hasher,
      account.email,
      currentPassword,
      account.passwordHash,
    );
    if (delayStarted) await this.record([{ type: 'LOGIN_THROTTLED', userId }]);
    if (!valid) throw mismatch();
    const passwordHash = await this.newHash(account, newPassword);

    await this.repository.transaction(async (tx) => {
      const locked = await this.accounts.lock(tx, userId);
      // 확인한 뒤 다른 요청이 바꿨으면 이전 비밀번호로는 더 바꾸지 못한다.
      if (locked?.status !== 'ACTIVE' || locked.passwordHash !== account.passwordHash) {
        throw mismatch();
      }
      const now = new Date();
      await this.accounts.setPassword(tx, userId, passwordHash, now);
      await this.accounts.revokeResets(tx, userId, now);
      await this.revokeSessions(tx, userId, now, 'PASSWORD_CHANGED', sessionId, [
        { type: 'PASSWORD_CHANGED', userId, sessionId },
      ]);
    });
  }

  /** 운영자 CLI의 발급. 이전 링크는 거둔다. */
  async issueByOperator(email: string): Promise<{ path: string; expiresAt: Date }> {
    const account = await this.accounts.findByEmail(email);
    if (!account) throw notFound();
    if (account.kind !== 'NORMAL' || account.status !== 'ACTIVE') throw notAllowed();
    return this.issue(account.id, null, async () => {});
  }

  /** 테넌트 관리자의 발급. 대상이 이 테넌트에만 속하고 발급자의 범위 안일 때만 된다. */
  async issueByMember(
    issuer: { tenantId: string; membershipId: string },
    targetMembershipId: string,
  ): Promise<{ path: string; expiresAt: Date }> {
    const userId = await this.targetUser(issuer.tenantId, targetMembershipId);
    return this.issue(userId, issuer, async (tx) => {
      const account = await this.accounts.findById(userId, tx);
      if (account?.kind !== 'NORMAL' || account.status !== 'ACTIVE') throw notAllowed();
      if (!(await this.withinReach(tx, issuer, userId, targetMembershipId))) throw notAllowed();
    });
  }

  async revokeByMember(
    issuer: { tenantId: string; membershipId: string },
    targetMembershipId: string,
  ): Promise<void> {
    const userId = await this.targetUser(issuer.tenantId, targetMembershipId);
    await this.repository.transaction(async (tx) => {
      await this.accounts.lock(tx, userId);
      // 여러 테넌트에 속한 계정의 링크(운영자 발급)는 한 테넌트의 관리자가 거두지 못한다.
      if (!(await this.withinReach(tx, issuer, userId, targetMembershipId))) throw notAllowed();
      await this.revoke(tx, userId, issuer.membershipId, issuer.tenantId);
    });
  }

  async revokeByOperator(email: string): Promise<void> {
    const account = await this.accounts.findByEmail(email);
    if (!account) throw notFound();
    await this.repository.transaction(async (tx) => {
      await this.accounts.lock(tx, account.id);
      await this.revoke(tx, account.id, null, null);
    });
  }

  /** 링크를 한 번 쓴다. 모든 세션을 폐기하고 로그인 지연을 지운다. */
  async complete(token: string, newPassword: string): Promise<void> {
    const tokenHash = hashToken(token);
    const reset = await this.accounts.findReset(tokenHash);
    // 쓸 수 없는 토큰에는 해시를 계산하지 않는다.
    if (!reset || reset.usedAt || reset.revokedAt || reset.expiresAt <= new Date()) {
      throw notFound();
    }
    const account = await this.accounts.findById(reset.userId);
    if (!account) throw notFound();
    const passwordHash = await this.newHash(account, newPassword);

    await this.repository.transaction(async (tx) => {
      const locked = await this.accounts.lock(tx, account.id);
      if (locked?.status !== 'ACTIVE' || locked.kind !== 'NORMAL') throw notFound();
      // 발급자의 상태와 권한은 사용 시점에 다시 확인한다.
      if (reset.issuedTenantId) {
        if (!(await this.issuerStillAllowed(tx, reset, account.id))) throw notFound();
      }
      const now = new Date();
      if (!(await this.accounts.consumeReset(tx, reset.id, now))) throw notFound();
      await this.accounts.setPassword(tx, account.id, passwordHash, now);
      await this.revokeSessions(tx, account.id, now, 'PASSWORD_RESET', '', [
        { type: 'RESET_LINK_USED', userId: account.id, tenantId: reset.issuedTenantId },
      ]);
    });
    this.throttle.clear(account.email);
  }

  /** 운영자 CLI만 계정 상태를 바꾼다. 비활성화하면 세션과 재설정 링크를 거둔다. */
  async setAccountStatus(email: string, status: 'ACTIVE' | 'DISABLED'): Promise<void> {
    const account = await this.accounts.findByEmail(email);
    if (!account) throw notFound();
    await this.repository.transaction(async (tx) => {
      await this.accounts.lock(tx, account.id);
      const now = new Date();
      await this.accounts.setStatus(tx, account.id, status, now);
      const event: Omit<AuthEventInput, 'environment'> = {
        type: status === 'ACTIVE' ? 'ACCOUNT_ENABLED' : 'ACCOUNT_DISABLED',
        userId: account.id,
      };
      if (status === 'ACTIVE') {
        await this.audit.recordAuthEvents(tx, [{ ...event, environment: this.environment }]);
        return;
      }
      await this.accounts.revokeResets(tx, account.id, now);
      await this.revokeSessions(tx, account.id, now, 'ACCOUNT_DISABLED', '', [event]);
    });
  }

  private async newHash(
    account: { id: string; email: string; displayName: string },
    password: string,
  ): Promise<string> {
    const minimum = await this.tenancy.passwordMinLength(this.database.prisma, account.id);
    const violations = passwordViolations(password, account, minimum);
    if (violations.length > 0) throw policyError(violations, 'newPassword');
    return this.hasher.hash(password);
  }

  private async issue(
    userId: string,
    issuer: { tenantId: string; membershipId: string } | null,
    check: (tx: Db) => Promise<void>,
  ): Promise<{ path: string; expiresAt: Date }> {
    const token = generateLinkToken();
    const expiresAt = new Date(Date.now() + RESET_MINUTES * 60_000);
    await this.repository.transaction(async (tx) => {
      await this.accounts.lock(tx, userId);
      await check(tx);
      await this.accounts.revokeResets(tx, userId, new Date());
      await this.accounts.createReset(tx, {
        userId,
        tokenHash: hashToken(token),
        issuedBy: issuer?.membershipId ?? null,
        issuedTenantId: issuer?.tenantId ?? null,
        expiresAt,
      });
      await this.audit.recordAuthEvents(tx, [
        {
          type: 'RESET_LINK_ISSUED',
          environment: this.environment,
          userId,
          tenantId: issuer?.tenantId,
          detail: { actorId: issuer?.membershipId ?? 'operator' },
        },
      ]);
    });
    return { path: linkPath('reset-password', token), expiresAt };
  }

  private async revoke(
    tx: Db,
    userId: string,
    actorId: string | null,
    tenantId: string | null,
  ): Promise<void> {
    if (!(await this.accounts.revokeResets(tx, userId, new Date()))) return;
    await this.audit.recordAuthEvents(tx, [
      {
        type: 'RESET_LINK_REVOKED',
        environment: this.environment,
        userId,
        tenantId,
        detail: { actorId: actorId ?? 'operator' },
      },
    ]);
  }

  private async targetUser(tenantId: string, membershipId: string): Promise<string> {
    const userId = await this.tenancy.memberUserId(
      this.database.prisma,
      { tenantId },
      membershipId,
    );
    if (!userId) throw notFound();
    return userId;
  }

  private async withinReach(
    tx: Db,
    issuer: { tenantId: string; membershipId: string },
    userId: string,
    targetMembershipId: string,
  ): Promise<boolean> {
    if (!(await this.tenancy.belongsOnlyTo(tx, { tenantId: issuer.tenantId }, userId))) {
      return false;
    }
    const scope = { tenantId: issuer.tenantId };
    const own = await this.access.grants(tx, scope, issuer.membershipId);
    const target = await this.access.grants(tx, scope, targetMembershipId);
    return own.tenant.has(RESET_PERMISSION) && covers(own, target);
  }

  private async issuerStillAllowed(
    tx: Db,
    reset: { issuedBy: string | null; issuedTenantId: string | null },
    targetUserId: string,
  ): Promise<boolean> {
    const issuer = { tenantId: reset.issuedTenantId!, membershipId: reset.issuedBy! };
    const issuerUserId = await this.tenancy.memberUserId(
      tx,
      { tenantId: issuer.tenantId },
      issuer.membershipId,
    );
    if (!issuerUserId) return false;
    const account = await this.accounts.findById(issuerUserId, tx);
    const membership = await this.tenancy.activeMembership(tx, issuerUserId, issuer.tenantId);
    if (account?.status !== 'ACTIVE' || !membership) return false;
    const target = await this.tenancy.findMembership(
      tx,
      { tenantId: issuer.tenantId },
      targetUserId,
    );
    return !!target && this.withinReach(tx, issuer, targetUserId, target.id);
  }

  private async revokeSessions(
    tx: Db,
    userId: string,
    now: Date,
    reason: string,
    keepSessionId: string,
    events: Omit<AuthEventInput, 'environment'>[],
  ): Promise<void> {
    const revoked = await this.accounts.revokeSessions(tx, userId, now, reason, keepSessionId);
    const environment = this.environment;
    await this.audit.recordAuthEvents(tx, [
      ...events.map((event) => ({ ...event, environment })),
      ...revoked.map((sessionId): AuthEventInput => ({
        type: 'SESSION_REVOKED',
        environment,
        userId,
        sessionId,
        detail: { reason },
      })),
    ]);
  }

  private async record(events: Omit<AuthEventInput, 'environment'>[]): Promise<void> {
    await this.repository.transaction((tx) =>
      this.audit.recordAuthEvents(
        tx,
        events.map((event) => ({ ...event, environment: this.environment })),
      ),
    );
  }
}
