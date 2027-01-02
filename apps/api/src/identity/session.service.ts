// 갱신(회전), 로그아웃, me(11의 4·6·9절). 트랜잭션의 잠금 순서는 세션 → 토큰이다.
import { randomUUIDv7 } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../common/auth/access.js';
import { generateRefreshToken, hashToken } from '../common/auth/cookie.js';
import type { AppConfig } from '../common/config.js';
import { APP_CONFIG, Database } from '../common/database.js';
import { sanitizeDbErrors } from '../common/db-errors.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { IdentityRepository } from './identity.repository.js';
import { idleMinutes, sessionResponse, type Session } from './session-response.js';
import { isUsableSession } from './session-state.js';

/** 회전 직후 이 시간 안의 재사용은 동시 요청으로 보고 세션을 남긴다. */
export const REFRESH_GRACE_MS = 10_000;

/** 이 세션으로는 갱신할 수 없다. 응답은 쿠키를 지운다. */
export class SessionExpiredException extends UnauthorizedException {
  constructor() {
    super({ code: 'SESSION_EXPIRED' });
  }
}

export interface Me {
  user: { id: string; displayName: string; kind: 'NORMAL' | 'DEMO' };
  tenant: { id: string; name: string } | null;
  companies: { id: string; code: string; name: string }[];
  permissions: { tenant: string[]; companies: { companyId: string; permissions: string[] }[] };
}

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly database: Database,
    private readonly repository: IdentityRepository,
    private readonly tenancy: TenancyService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async refresh(
    token: string | undefined,
    requestedTenantId: string | undefined,
  ): Promise<{ session: Session; refreshToken: string; maxAge: number }> {
    const { auth } = this.config;
    if (!auth) throw new NotFoundException();
    if (!token) throw new SessionExpiredException();
    const tokenHash = hashToken(token);

    return sanitizeDbErrors(this.logger, async () => {
      const found = await this.repository.findSessionByToken(tokenHash);
      if (!found) throw new SessionExpiredException();
      const refreshToken = generateRefreshToken();

      // 거절 중에도 재사용의 폐기는 커밋해야 해서, 트랜잭션 안에서는 결과만 돌려준다.
      const outcome = await this.repository.transaction(async (tx) => {
        const session = await this.repository.lockSession(tx, found.sessionId);
        const current = await this.repository.lockToken(tx, found.sessionId, tokenHash);
        const user = session && (await this.repository.findUser(tx, session.userId));
        const now = new Date();
        if (!session || !current || !user) return { kind: 'expired' } as const;
        if (!isUsableSession({ ...session, ...user }, auth.environment, now)) {
          return { kind: 'expired' } as const;
        }
        const memberships = await this.tenancy.activeMemberships(tx, session.userId);
        const member = (id: string | null) => memberships.some((m) => m.tenantId === id);
        // 범위 밖 테넌트는 회전하지 않고 거절한다.
        if (requestedTenantId && !member(requestedTenantId)) throw new NotFoundException();

        if (current.rotatedAt) {
          if (now.getTime() - current.rotatedAt.getTime() <= REFRESH_GRACE_MS) {
            return { kind: 'conflict' } as const;
          }
          await this.revoke(tx, found.sessionId, session, 'REUSE_DETECTED', now);
          return { kind: 'expired' } as const;
        }
        if (memberships.length === 0) {
          throw new ForbiddenException({ code: 'NO_ACTIVE_MEMBERSHIP' });
        }

        let tenantId = requestedTenantId ?? null;
        if (!tenantId) {
          if (memberships.length === 1) tenantId = memberships[0]!.tenantId;
          else if (member(session.lastTenantId)) tenantId = session.lastTenantId;
        }
        const rotated = await this.repository.rotateToken(tx, {
          sessionId: found.sessionId,
          tokenId: current.id,
          newTokenId: randomUUIDv7(),
          newTokenHash: hashToken(refreshToken),
          now,
        });
        if (!rotated) return { kind: 'conflict' } as const;
        const idle = now.getTime() + idleMinutes(memberships) * 60_000;
        await this.repository.touchSession(tx, found.sessionId, session.userId, {
          lastRefreshedAt: now,
          idleExpiresAt: new Date(Math.min(idle, session.absoluteExpiresAt.getTime())),
          ...(tenantId && { lastTenantId: tenantId }),
        });
        return {
          kind: 'rotated',
          user: { id: session.userId, displayName: user.displayName, kind: user.kind },
          tenantId,
          memberships,
          maxAge: (session.absoluteExpiresAt.getTime() - now.getTime()) / 1000,
        } as const;
      });

      if (outcome.kind === 'expired') throw new SessionExpiredException();
      if (outcome.kind === 'conflict') {
        throw new UnauthorizedException({ code: 'REFRESH_CONFLICT' });
      }
      const { user, tenantId, memberships, maxAge } = outcome;
      return {
        refreshToken,
        maxAge,
        session: sessionResponse(auth, user, found.sessionId, tenantId, memberships),
      };
    });
  }

  /** 세션이 없거나 이미 끝났어도 성공이다. 다른 환경의 세션은 건드리지 않는다. */
  async logout(token: string | undefined): Promise<void> {
    const { auth } = this.config;
    if (!auth) throw new NotFoundException();
    if (!token) return;

    await sanitizeDbErrors(this.logger, async () => {
      const found = await this.repository.findSessionByToken(hashToken(token));
      if (!found || found.environment !== auth.environment) return;
      await this.repository.transaction((tx) =>
        this.revoke(tx, found.sessionId, found, 'LOGOUT', new Date()),
      );
    });
  }

  async me(principal: Principal): Promise<Me> {
    const { userId, displayName, kind, tenant } = principal;
    const me: Me = {
      user: { id: userId, displayName, kind },
      tenant: tenant && { id: tenant.id, name: tenant.name },
      companies: [],
      permissions: { tenant: [], companies: [] },
    };
    if (!tenant) return me;

    return sanitizeDbErrors(this.logger, async () => {
      const db = this.database.prisma;
      const scope = { tenantId: tenant.id };
      const grants = await this.access.grants(db, scope, tenant.membershipId);
      if (grants.tenantWide || grants.companies.size > 0) {
        me.companies = await this.tenancy.activeCompanies(
          db,
          scope,
          grants.tenantWide ? undefined : [...grants.companies.keys()],
        );
      }
      me.permissions = {
        tenant: [...grants.tenant].sort(),
        companies: me.companies.flatMap(({ id }) => {
          const permissions = grants.companies.get(id);
          return permissions ? [{ companyId: id, permissions: [...permissions].sort() }] : [];
        }),
      };
      return me;
    });
  }

  /** 폐기되지 않은 세션만 바꾸고 그때만 이벤트를 남긴다. 토큰은 세션과 함께 쓸 수 없게 된다. */
  private async revoke(
    tx: Parameters<Parameters<IdentityRepository['transaction']>[0]>[0],
    sessionId: string,
    session: { userId: string; lastTenantId: string | null },
    reason: 'LOGOUT' | 'REUSE_DETECTED',
    now: Date,
  ): Promise<void> {
    const changed = await this.repository.revokeSession(tx, sessionId, session.userId, now, reason);
    if (!changed) return;
    await this.audit.recordAuthEvents(tx, [
      {
        environment: this.config.auth!.environment,
        userId: session.userId,
        tenantId: session.lastTenantId,
        sessionId,
        ...(reason === 'LOGOUT'
          ? { type: 'LOGGED_OUT' }
          : { type: 'SESSION_REVOKED', detail: { reason } }),
      },
    ]);
  }
}
