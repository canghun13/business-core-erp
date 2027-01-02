// 운영자 CLI가 쓰는 플랫폼 작업: 플랫폼 관리자, 테넌트 개설, 첫 관리자 초대.
// 플랫폼 API(11의 12절 7단계)가 생기면 같은 서비스를 쓴다.
import { randomUUIDv7 } from 'node:crypto';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { passwordViolations, type createPasswordHasher } from '../common/auth/password.js';
import { InvitationService, policyError } from '../identity/invitation.service.js';
import { IdentityRepository } from '../identity/identity.repository.js';
import { PASSWORD_HASHER } from '../identity/login.service.js';
import { AUTH_ENVIRONMENT_NAME } from '../identity/tokens.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { PlatformRepository } from './platform.repository.js';

export interface NewTenant {
  code: string;
  name: string;
  /** DEMO는 시연 로그인과 함께 만든다(7단계). */
  type: 'NORMAL' | 'TEST';
}

const duplicate = (error: unknown, code: string) =>
  (error as { code?: string }).code === 'P2002' ? new ConflictException({ code }) : error;

@Injectable()
export class PlatformService {
  constructor(
    private readonly admins: PlatformRepository,
    private readonly repository: IdentityRepository,
    private readonly tenancy: TenancyService,
    private readonly invitations: InvitationService,
    private readonly audit: AuditService,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: ReturnType<typeof createPasswordHasher>,
    @Inject(AUTH_ENVIRONMENT_NAME) private readonly environment: string,
  ) {}

  async createAdmin(email: string, password: string): Promise<string> {
    const passwordHash = await this.newHash(email, password);
    const id = randomUUIDv7();
    try {
      await this.repository.transaction(async (tx) => {
        await this.admins.create(tx, { id, email, passwordHash });
        await this.audit.recordAuthEvents(tx, [
          { type: 'PLATFORM_ADMIN_CREATED', environment: this.environment, userId: id },
        ]);
      });
    } catch (error) {
      throw duplicate(error, 'ADMIN_EXISTS');
    }
    return id;
  }

  async resetAdminPassword(email: string, password: string): Promise<void> {
    const admin = await this.admins.findByEmail(email);
    if (!admin) throw new NotFoundException();
    const passwordHash = await this.newHash(email, password);
    await this.repository.transaction(async (tx) => {
      await this.admins.setPassword(tx, admin.id, passwordHash);
      await this.audit.recordAuthEvents(tx, [
        { type: 'PLATFORM_ADMIN_PASSWORD_RESET', environment: this.environment, userId: admin.id },
      ]);
    });
  }

  async createTenant(adminEmail: string, tenant: NewTenant): Promise<string> {
    const actorId = await this.activeAdmin(adminEmail);
    const id = randomUUIDv7();
    try {
      await this.repository.transaction(async (tx) => {
        await this.tenancy.createTenant(tx, { id, ...tenant, createdBy: actorId });
        await this.audit.recordAudit(tx, { tenantId: id }, [
          { actorId, action: 'TENANT_CREATED', targetType: 'TENANT', targetId: id },
        ]);
      });
    } catch (error) {
      throw duplicate(error, 'TENANT_EXISTS');
    }
    return id;
  }

  async inviteTenantAdmin(adminEmail: string, tenantCode: string, email: string, reissue: boolean) {
    const platformAdminId = await this.activeAdmin(adminEmail);
    const tenantId = await this.tenantId(tenantCode);
    try {
      return await this.invitations.inviteTenantAdmin({
        tenantId,
        email,
        platformAdminId,
        reissue,
      });
    } catch (error) {
      // 같은 대상의 초대를 동시에 만들었다.
      throw duplicate(error, 'INVITATION_PENDING');
    }
  }

  async revokeInvitation(adminEmail: string, tenantCode: string, email: string): Promise<void> {
    const platformAdminId = await this.activeAdmin(adminEmail);
    await this.invitations.revoke(await this.tenantId(tenantCode), email, platformAdminId);
  }

  /** 비어 있는지 확인하기 위한 수와 테넌트 목록(100개까지). 계정 정보는 담지 않는다. */
  async status() {
    return { platformAdmins: await this.admins.count(), tenants: await this.tenancy.list() };
  }

  private async activeAdmin(email: string): Promise<string> {
    const admin = await this.admins.findByEmail(email);
    if (admin?.status !== 'ACTIVE') throw new NotFoundException({ code: 'ADMIN_NOT_FOUND' });
    return admin.id;
  }

  private async tenantId(code: string): Promise<string> {
    const tenant = await this.tenancy.findByCode(code);
    if (tenant?.status !== 'ACTIVE') throw new NotFoundException({ code: 'TENANT_NOT_FOUND' });
    return tenant.id;
  }

  private async newHash(email: string, password: string): Promise<string> {
    const violations = passwordViolations(password, { email });
    if (violations.length > 0) throw policyError(violations, 'password');
    return this.hasher.hash(password);
  }
}
