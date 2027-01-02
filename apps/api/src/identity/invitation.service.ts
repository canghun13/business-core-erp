// 초대(11의 3절). 지금 발급자는 플랫폼 관리자(테넌트의 첫 관리자 초대)뿐이며,
// 멤버가 발급한 초대는 발급 API가 생길 때까지 받지 않는다.
import { randomUUIDv7 } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { createLoginThrottle } from '../common/auth/login-throttle.js';
import { hashToken } from '../common/auth/cookie.js';
import { passwordViolations, type createPasswordHasher } from '../common/auth/password.js';
import type { Db } from '../common/database.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { AccountRepository } from './account.repository.js';
import { IdentityRepository } from './identity.repository.js';
import { generateLinkToken, INVITATION_HOURS, linkPath } from './links.js';
import { LOGIN_THROTTLE, PASSWORD_HASHER } from './login.service.js';
import { checkPassword } from './password-check.js';
import { AUTH_ENVIRONMENT_NAME, INVITATION_ISSUERS, type InvitationIssuers } from './tokens.js';

export interface InvitationInfo {
  tenantName: string;
  email: string;
  accountExists: boolean;
}

interface Grant {
  roleId: string;
  scopeType: 'TENANT';
}

const notFound = () => new NotFoundException();

export const policyError = (codes: string[], field: string) =>
  new UnprocessableEntityException({
    code: 'PASSWORD_POLICY',
    errors: codes.map((code) => ({ field, code })),
  });

@Injectable()
export class InvitationService {
  constructor(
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
    @Inject(INVITATION_ISSUERS) private readonly issuers: InvitationIssuers,
  ) {}

  /**
   * 테넌트 관리자 초대를 만든다. 호출자(platform)가 발급자와 테넌트를 확인한 뒤 부른다.
   * 대기 초대가 있으면 reissue일 때만 거두고 새로 만든다. 만료된 것은 항상 거둔다.
   */
  async inviteTenantAdmin(request: {
    tenantId: string;
    email: string;
    platformAdminId: string;
    reissue: boolean;
  }): Promise<{ path: string; expiresAt: Date }> {
    const { tenantId, email, platformAdminId, reissue } = request;
    const scope = { tenantId };
    const token = generateLinkToken();
    const id = randomUUIDv7();
    const expiresAt = new Date(Date.now() + INVITATION_HOURS * 60 * 60_000);

    await this.repository.transaction(async (tx) => {
      const account = await this.accounts.findByEmail(email, tx);
      if (account && (await this.tenancy.findMembership(tx, scope, account.id))) {
        throw new ConflictException({ code: 'ALREADY_MEMBER' });
      }
      const pending = await this.accounts.findPendingInvitation(tx, scope, email);
      if (pending) {
        if (!reissue && pending.expiresAt > new Date()) {
          throw new ConflictException({ code: 'INVITATION_PENDING' });
        }
        await this.accounts.closeInvitation(tx, scope, pending.id, { status: 'REVOKED' });
        await this.record(tx, tenantId, platformAdminId, 'INVITATION_REVOKED', pending.id);
      }
      const roleId = await this.access.ensureTemplateRole(tx, scope, 'TENANT_ADMIN');
      await this.accounts.createInvitation(tx, scope, {
        id,
        email,
        tokenHash: hashToken(token),
        grants: [{ roleId, scopeType: 'TENANT' }],
        expiresAt,
        invitedByPlatformAdminId: platformAdminId,
      });
      await this.record(tx, tenantId, platformAdminId, 'INVITATION_CREATED', id);
    });
    return { path: linkPath('invite', token), expiresAt };
  }

  async revoke(tenantId: string, email: string, platformAdminId: string): Promise<void> {
    const scope = { tenantId };
    await this.repository.transaction(async (tx) => {
      const pending = await this.accounts.findPendingInvitation(tx, scope, email);
      const closed =
        pending &&
        (await this.accounts.closeInvitation(tx, scope, pending.id, { status: 'REVOKED' }));
      if (!closed) throw notFound();
      await this.record(tx, tenantId, platformAdminId, 'INVITATION_REVOKED', pending.id);
    });
  }

  async inspect(token: string): Promise<InvitationInfo> {
    const { invitation, tenant } = await this.usable(token);
    const account = await this.accounts.findByEmail(invitation.email);
    return { tenantName: tenant.name, email: invitation.email, accountExists: account !== null };
  }

  async accept(request: { token: string; password: string; displayName?: string }): Promise<void> {
    const { token, password, displayName } = request;
    const { invitation, tenant } = await this.usable(token);
    const { tenantId, email } = invitation;
    const scope = { tenantId };
    const account = await this.accounts.findByEmail(email);

    // 해시 계산은 트랜잭션 밖에서 한다.
    let passwordHash = '';
    if (account) {
      if (account.status !== 'ACTIVE' || account.kind !== 'NORMAL') throw notFound();
      // 초대 링크로 기존 계정의 비밀번호를 바꾸지 않는다. 확인만 한다.
      const { valid, delayStarted } = await checkPassword(
        this.throttle,
        this.hasher,
        email,
        password,
        account.passwordHash,
      );
      if (delayStarted) await this.recordThrottled(account.id);
      if (!valid) throw new UnprocessableEntityException({ code: 'CURRENT_PASSWORD_MISMATCH' });
    } else {
      if (!displayName) {
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'displayName', code: 'REQUIRED' }],
        });
      }
      const violations = passwordViolations(
        password,
        { email, displayName },
        tenant.passwordMinLength ?? undefined,
      );
      if (violations.length > 0) throw policyError(violations, 'password');
      passwordHash = await this.hasher.hash(password);
    }

    const userId = account?.id ?? randomUUIDv7();
    try {
      await this.repository.transaction(async (tx) => {
        const locked = await this.accounts.lockInvitation(tx, scope, invitation.id);
        const now = new Date();
        if (locked?.status !== 'PENDING' || locked.expiresAt <= now) throw notFound();
        if (account) {
          const user = await this.accounts.lock(tx, userId);
          if (user?.status !== 'ACTIVE' || user.passwordHash !== account.passwordHash) {
            throw notFound();
          }
          if (await this.tenancy.findMembership(tx, scope, userId)) {
            throw new ConflictException({ code: 'ALREADY_MEMBER' });
          }
          // 소속이 늘면 한 테넌트의 관리자가 낸 재설정 링크는 쓸 수 없다.
          await this.accounts.revokeResets(tx, userId, now);
        } else {
          await this.accounts.create(tx, {
            id: userId,
            email,
            displayName: displayName!,
            passwordHash,
            now,
          });
        }
        const membershipId = await this.tenancy.addMembership(tx, scope, userId);
        await this.access.assignTenantRoles(
          tx,
          scope,
          membershipId,
          (invitation.grants as unknown as Grant[]).map((grant) => grant.roleId),
        );
        await this.accounts.closeInvitation(tx, scope, invitation.id, {
          status: 'ACCEPTED',
          acceptedUserId: userId,
        });
        await this.record(tx, tenantId, userId, 'INVITATION_ACCEPTED', invitation.id);
      });
    } catch (error) {
      // 같은 이메일의 다른 초대를 동시에 수락했다. 다시 시도하면 기존 계정으로 처리한다.
      if ((error as { code?: string }).code !== 'P2002') throw error;
      throw new ConflictException({ code: 'VERSION_CONFLICT' });
    }
  }

  /** 쓸 수 있는 초대만 돌려준다. 발급자는 사용 시점에 다시 확인한다. */
  private async usable(token: string) {
    const invitation = await this.accounts.findInvitation(hashToken(token));
    if (
      !invitation ||
      invitation.status !== 'PENDING' ||
      invitation.expiresAt <= new Date() ||
      !invitation.invitedByPlatformAdminId
    ) {
      throw notFound();
    }
    const tenant = await this.tenancy.activeTenant(invitation.tenantId);
    if (!tenant || !(await this.issuers.isActive(invitation.invitedByPlatformAdminId))) {
      throw notFound();
    }
    return { invitation, tenant };
  }

  private record(db: Db, tenantId: string, actorId: string, action: string, targetId: string) {
    return this.audit.recordAudit(db, { tenantId }, [
      { actorId, action, targetType: 'INVITATION', targetId },
    ]);
  }

  private async recordThrottled(userId: string): Promise<void> {
    await this.repository.transaction((tx) =>
      this.audit.recordAuthEvents(tx, [
        { type: 'LOGIN_THROTTLED', environment: this.environment, userId },
      ]),
    );
  }
}
