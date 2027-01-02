// 로그인과 세션 발급(11의 4·8·9절).
import { randomUUIDv7 } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService, type AuthEventInput } from '../audit/audit.service.js';
import { generateRefreshToken, hashToken } from '../common/auth/cookie.js';
import type { createLoginThrottle } from '../common/auth/login-throttle.js';
import type { createPasswordHasher } from '../common/auth/password.js';
import type { AppConfig } from '../common/config.js';
import { APP_CONFIG } from '../common/database.js';
import { sanitizeDbErrors } from '../common/db-errors.js';
import { RetryableException } from '../common/problem.filter.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { IdentityRepository } from './identity.repository.js';
import {
  idleMinutes,
  SESSION_ABSOLUTE_SECONDS,
  sessionResponse,
  type Session,
} from './session-response.js';

export const PASSWORD_HASHER = Symbol('PASSWORD_HASHER');
export const LOGIN_THROTTLE = Symbol('LOGIN_THROTTLE');

export const MAX_ACTIVE_SESSIONS = 10;

const invalidCredentials = () => new UnauthorizedException({ code: 'INVALID_CREDENTIALS' });

@Injectable()
export class LoginService {
  private readonly logger = new Logger(LoginService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly repository: IdentityRepository,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    @Inject(PASSWORD_HASHER)
    private readonly hasher: ReturnType<typeof createPasswordHasher>,
    @Inject(LOGIN_THROTTLE)
    private readonly throttle: ReturnType<typeof createLoginThrottle>,
  ) {}

  async login(
    credentials: { email: string; password: string },
    userAgent: string | undefined,
  ): Promise<{ session: Session; refreshToken: string; maxAge: number }> {
    // 인증이 꺼진 경우는 요청 hook이 먼저 404로 끝낸다.
    const { auth } = this.config;
    if (!auth) throw new NotFoundException();
    const { email, password } = credentials;

    const wait = this.throttle.attempt(email);
    if (wait > 0) throw new RetryableException(429, 'LOGIN_THROTTLED', wait);

    return sanitizeDbErrors(this.logger, async () => {
      const { user, stored, needsRehash } = await this.verifyCredentials(
        email,
        password,
        auth.environment,
      );

      // 해시 계산은 트랜잭션 밖에서 한다. 바빠서 못 하면 다음 로그인으로 미룬다.
      const rehashed = needsRehash
        ? await this.hasher.hash(password).catch(() => undefined)
        : undefined;
      const refreshToken = generateRefreshToken();
      const sessionId = randomUUIDv7();

      const memberships = await this.repository.transaction(async (tx) => {
        const locked = await this.repository.lockUser(tx, user.id);
        // 확인한 뒤 비활성화됐거나 비밀번호가 바뀌었으면 거부한다.
        if (locked?.status !== 'ACTIVE' || locked.passwordHash !== stored) {
          throw invalidCredentials();
        }
        const found = await this.tenancy.activeMemberships(tx, user.id);
        if (found.length === 0) throw new ForbiddenException({ code: 'NO_ACTIVE_MEMBERSHIP' });

        let tenantId: string | null = found[0]!.tenantId;
        if (found.length > 1) {
          const last = await this.repository.lastTenantId(tx, user.id);
          tenantId = found.some((m) => m.tenantId === last) ? last : null;
        }
        const now = new Date();
        const revoked = await this.repository.revokeOldSessions(
          tx,
          user.id,
          now,
          MAX_ACTIVE_SESSIONS - 1,
        );
        await this.repository.deleteStaleSessions(tx, user.id, now);
        await this.repository.createSession(tx, {
          id: sessionId,
          userId: user.id,
          environment: auth.environment,
          lastTenantId: tenantId,
          userAgent: userAgent ? [...userAgent].slice(0, 255).join('') : null,
          now,
          idleExpiresAt: new Date(now.getTime() + idleMinutes(found) * 60_000),
          absoluteExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_SECONDS * 1000),
          tokenId: randomUUIDv7(),
          tokenHash: hashToken(refreshToken),
        });
        if (rehashed) await this.repository.updatePasswordHash(tx, user.id, rehashed);
        const common = { environment: auth.environment, userId: user.id };
        await this.audit.recordAuthEvents(tx, [
          ...revoked.map((id): AuthEventInput => ({
            ...common,
            type: 'SESSION_REVOKED',
            sessionId: id,
            detail: { reason: 'SESSION_LIMIT' },
          })),
          { ...common, type: 'LOGIN_SUCCEEDED', sessionId, tenantId },
        ]);
        return { found, tenantId };
      });

      const { found, tenantId } = memberships;
      return {
        refreshToken,
        maxAge: SESSION_ABSOLUTE_SECONDS,
        session: sessionResponse(
          auth,
          { id: user.id, displayName: user.displayName, kind: user.kind },
          sessionId,
          tenantId,
          found,
        ),
      };
    });
  }

  /** throttle.attempt가 허용한 요청만 부른다. 끝나면 어떤 결과든 확인 중 자리를 돌려준다. */
  private async verifyCredentials(email: string, password: string, environment: string) {
    let userId: string | undefined;
    let delayStarted: boolean;
    try {
      const user = await this.repository.findUserByEmail(email);
      userId = user?.id;
      // 계정이 없거나 비밀번호 로그인 대상이 아니어도 같은 비용을 계산한다.
      const stored = user?.kind === 'NORMAL' ? user.passwordHash : null;
      const { valid, needsRehash } = await this.hasher.verify(password, stored);
      if (user && valid && user.status === 'ACTIVE') {
        this.throttle.clear(email);
        return { user, stored, needsRehash };
      }
      delayStarted = this.throttle.fail(email);
    } finally {
      this.throttle.release(email);
    }
    if (delayStarted) await this.recordThrottled(environment, userId);
    throw invalidCredentials();
  }

  /** 지연 시작만 남긴다. 기록에 실패해도 거절 응답은 그대로다. */
  private async recordThrottled(environment: string, userId: string | undefined): Promise<void> {
    try {
      await this.repository.transaction((tx) =>
        this.audit.recordAuthEvents(tx, [{ type: 'LOGIN_THROTTLED', environment, userId }]),
      );
    } catch {
      this.logger.warn('로그인 지연 이벤트를 기록하지 못했습니다.');
    }
  }
}
