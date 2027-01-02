// 배정과 역할 권한에서 유효 권한·범위를 계산한다(11의 6절). 요청마다 읽고 캐시하지 않는다.
import { randomUUIDv7 } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { TenantScope } from '../common/auth/access.js';
import type { Db } from '../common/database.js';
import { ROLE_TEMPLATES, type RoleTemplate } from './permissions.js';

export interface Grants {
  /** TENANT 범위 배정이 있으면 모든 기업이 범위 안이다. */
  tenantWide: boolean;
  tenant: Set<string>;
  /** COMPANY 범위 배정. 기업 ID별 권한. */
  companies: Map<string, Set<string>>;
}

@Injectable()
export class AccessService {
  /** 테넌트의 기본 역할. 없으면 템플릿의 권한으로 만든다. */
  async ensureTemplateRole(
    db: Db,
    { tenantId }: TenantScope,
    template: RoleTemplate,
  ): Promise<string> {
    const { code, name, permissions } = ROLE_TEMPLATES[template];
    const found = await db.role.findUnique({
      where: { tenantId_code: { tenantId, code } },
      select: { id: true },
    });
    if (found) return found.id;
    const id = randomUUIDv7();
    const now = new Date();
    await db.role.createMany({
      data: [{ tenantId, id, code, name, template, createdAt: now, updatedAt: now }],
    });
    await db.rolePermission.createMany({
      data: permissions.map((permissionCode) => ({ tenantId, roleId: id, permissionCode })),
    });
    return id;
  }

  /** TENANT 범위로 배정한다. 이 테넌트에 없는 역할이면 404. */
  async assignTenantRoles(
    db: Db,
    { tenantId }: TenantScope,
    membershipId: string,
    roleIds: string[],
  ): Promise<void> {
    const found = await db.role.count({ where: { tenantId, id: { in: roleIds } } });
    if (found !== roleIds.length) throw new NotFoundException();
    await db.roleAssignment.createMany({
      data: roleIds.map((roleId) => ({
        tenantId,
        membershipId,
        roleId,
        scopeType: 'TENANT' as const,
        scopeKey: 'TENANT',
      })),
    });
  }

  async grants(db: Db, { tenantId }: TenantScope, membershipId: string): Promise<Grants> {
    const rows = await db.$queryRaw<
      { scopeType: string; companyId: string | null; permissionCode: string | null }[]
    >`
      SELECT a.scope_type AS scopeType, a.company_id AS companyId,
             p.permission_code AS permissionCode
      FROM role_assignment a
      LEFT JOIN role_permission p ON p.tenant_id = a.tenant_id AND p.role_id = a.role_id
      WHERE a.tenant_id = ${tenantId} AND a.membership_id = ${membershipId}
      LIMIT 1000`;

    const grants: Grants = { tenantWide: false, tenant: new Set(), companies: new Map() };
    for (const { scopeType, companyId, permissionCode } of rows) {
      let target: Set<string>;
      if (scopeType === 'TENANT') {
        grants.tenantWide = true;
        target = grants.tenant;
      } else {
        // 범위 유형과 기업 ID가 맞지 않는 행은 아무 권한도 주지 않는다.
        if (scopeType !== 'COMPANY' || !companyId) continue;
        target = grants.companies.get(companyId) ?? new Set();
        grants.companies.set(companyId, target);
      }
      if (permissionCode) target.add(permissionCode);
    }
    return grants;
  }
}
