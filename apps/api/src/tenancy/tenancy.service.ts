// 로그인에 필요한 멤버십 조회. 테넌시 테이블은 이 모듈만 읽는다.
// 여러 테넌트에 걸친 조회라 TenantScope 대신 인증한 userId로 제한한다.
import { Injectable } from '@nestjs/common';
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
}
