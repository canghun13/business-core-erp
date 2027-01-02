// 로그인과 세션 발급(11의 4·8·9절). 갱신·로그아웃은 아직 없다.
import { randomUUIDv7 } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { AuditService, type AuthEventInput } from '../audit/audit.service.js';
import { generateRefreshToken, hashToken } from '../common/auth/cookie.js';
import { ACCESS_TOKEN_SECONDS, issueAccessToken } from '../common/auth/jwt.js';
import type { createLoginThrottle } from '../common/auth/login-throttle.js';
import type { createPasswordHasher } from '../common/auth/password.js';
import type { AppConfig } from '../common/config.js';
import { APP_CONFIG, classifyDbError } from '../common/database.js';
import { RetryableException } from '../common/problem.filter.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { IdentityRepository } from './identity.repository.js';

export const PASSWORD_HASHER = Symbol('PASSWORD_HASHER');
export const LOGIN_THROTTLE = Symbol('LOGIN_THROTTLE');

export const SESSION_IDLE_MINUTES = 24 * 60;
export const SESSION_ABSOLUTE_SECONDS = 7 * 24 * 60 * 60;
export const MAX_ACTIVE_SESSIONS = 10;
const MIN_IDLE_MINUTES = 30;

export interface Session {
  accessToken: string;
  expiresIn: number;
  user: { id: string; displayName: string; kind: 'NORMAL' | 'DEMO' };
  tenantId: string | null;
  memberships: { tenantId: string; tenantName: string }[];
}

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

    return this.guard(async () => {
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
        // 여러 테넌트에 속하면 가장 엄격한 유휴 시간을 쓴다.
        const idle = Math.max(
          MIN_IDLE_MINUTES,
          Math.min(
            SESSION_IDLE_MINUTES,
            ...found.map((m) => m.sessionIdleMinutes ?? SESSION_IDLE_MINUTES),
          ),
        );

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
          idleExpiresAt: new Date(now.getTime() + idle * 60_000),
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
        session: {
          accessToken: issueAccessToken(auth, 'erp-api', {
            sub: user.id,
            sid: sessionId,
            tid: tenantId ?? undefined,
          }),
          expiresIn: ACCESS_TOKEN_SECONDS,
          user: { id: user.id, displayName: user.displayName, kind: user.kind },
          tenantId,
          memberships: found.map(({ tenantId: id, tenantName }) => ({ tenantId: id, tenantName })),
        },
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

  /** DB 오류의 메시지는 질의 값이나 접속 정보를 담을 수 있어 코드만 남긴다. */
  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const code = (error as { code?: string }).code ?? 'unknown';
      if (classifyDbError(error) === 'NETWORK' || code === 'P2024' || code === 'P2028') {
        this.logger.warn({ code });
        throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
      }
      // 원래 오류를 cause로 붙이면 로그에 나온다.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(`로그인 DB 오류 code=${code}`);
    }
  }
}
