// 인증 이벤트와 테넌트 감사(11의 9절). 업무 변경과 같은 트랜잭션에 기록한다.
// 비밀번호, 토큰, 쿠키, 이메일, IP는 받지 않는다.
import { Injectable } from '@nestjs/common';
import type { TenantScope } from '../common/auth/access.js';
import type { Db } from '../common/database.js';

export interface AuthEventInput {
  type:
    | 'LOGIN_SUCCEEDED'
    | 'LOGIN_THROTTLED'
    | 'LOGGED_OUT'
    | 'SESSION_REVOKED'
    | 'PASSWORD_CHANGED'
    | 'RESET_LINK_ISSUED'
    | 'RESET_LINK_REVOKED'
    | 'RESET_LINK_USED'
    | 'ACCOUNT_DISABLED'
    | 'ACCOUNT_ENABLED'
    | 'PLATFORM_ADMIN_CREATED'
    | 'PLATFORM_ADMIN_PASSWORD_RESET';
  environment: string;
  userId?: string;
  tenantId?: string | null;
  sessionId?: string;
  /** actorId는 멤버십 ID 또는 'operator'. */
  detail?: { reason?: string; actorId?: string };
}

export interface AuditInput {
  /** 사용자 또는 플랫폼 관리자 ID. */
  actorId: string;
  action: string;
  targetType: 'TENANT' | 'INVITATION';
  targetId: string;
}

@Injectable()
export class AuditService {
  async recordAuthEvents(db: Db, events: AuthEventInput[]): Promise<void> {
    await db.authEvent.createMany({ data: events });
  }

  async recordAudit(db: Db, { tenantId }: TenantScope, entries: AuditInput[]): Promise<void> {
    await db.auditLog.createMany({ data: entries.map((entry) => ({ ...entry, tenantId })) });
  }
}
