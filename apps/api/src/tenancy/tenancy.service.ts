// 멤버십·테넌트·기업 조회. 테넌시 테이블은 이 모듈만 읽는다.
// 사용자의 멤버십 조회는 여러 테넌트에 걸쳐 있어 TenantScope 대신 인증한 userId로 제한한다.
import { Injectable } from '@nestjs/common';
import type { TenantScope } from '../common/auth/access.js';
import type { Db } from '../common/database.js';

export interface ActiveMembership {
  tenantId: string;
  tenantName: string;
  sessionIdleMinutes: number | null;
}

@Injectable()
export class TenancyService {
  /** 일반 계정이 들어갈 수 있는 테넌트. DEMO 테넌트는 DEMO 계정만 속한다(11의 7절). */
  async activeMemberships(db: Db, userId: string): Promise<ActiveMembership[]> {
    const rows = await db.membership.findMany({
      where: { userId, status: 'ACTIVE', tenant: { status: 'ACTIVE', type: { not: 'DEMO' } } },
      select: { tenantId: true, tenant: { select: { name: true, sessionIdleMinutes: true } } },
      orderBy: { tenantId: 'asc' },
      take: 100,
    });
    return rows.map((row) => ({
      tenantId: row.tenantId,
      tenantName: row.tenant.name,
      sessionIdleMinutes: row.tenant.sessionIdleMinutes,
    }));
  }

  /** 인증 요청마다 토큰의 테넌트를 다시 확인한다. 조건은 activeMemberships와 같다. */
  async activeMembership(db: Db, userId: string, tenantId: string) {
    const [row] = await db.$queryRaw<{ membershipId: string; name: string }[]>`
      SELECT m.id AS membershipId, t.name
      FROM membership m JOIN tenant t ON t.id = m.tenant_id
      WHERE m.tenant_id = ${tenantId} AND m.user_id = ${userId}
        AND m.status = 'ACTIVE' AND t.status = 'ACTIVE' AND t.type <> 'DEMO'`;
    return row;
  }

  /** ids를 주면 그 안에서만 고른다. */
  activeCompanies(db: Db, { tenantId }: TenantScope, ids?: string[]) {
    return db.company.findMany({
      where: { tenantId, status: 'ACTIVE', ...(ids && { id: { in: ids } }) },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
      take: 100,
    });
  }

  async companyExists(db: Db, { tenantId }: TenantScope, companyId: string): Promise<boolean> {
    const company = await db.company.findUnique({
      where: { tenantId_id: { tenantId, id: companyId } },
      select: { id: true },
    });
    return company !== null;
  }
}
