// 인증 이벤트(11의 9절). 업무 변경과 같은 트랜잭션에 기록한다.
// 비밀번호, 토큰, 쿠키, 이메일, IP는 받지 않는다.
import { Injectable } from '@nestjs/common';
import type { Db } from '../common/database.js';

export interface AuthEventInput {
  type: 'LOGIN_SUCCEEDED' | 'LOGIN_THROTTLED' | 'LOGGED_OUT' | 'SESSION_REVOKED';
  environment: string;
  userId?: string;
  tenantId?: string | null;
  sessionId?: string;
  detail?: { reason: string };
}

@Injectable()
export class AuditService {
  async recordAuthEvents(db: Db, events: AuthEventInput[]): Promise<void> {
    await db.authEvent.createMany({ data: events });
  }
}
