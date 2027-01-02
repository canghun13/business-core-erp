// 모든 요청의 인증 검사(11의 6절 1~2단계). 선언이 없는 핸들러는 거부한다.
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ACCESS_DECLARATION,
  type AccessDeclaration,
  type AuthenticatedRequest,
  type Principal,
} from '../common/auth/access.js';
import { bearerToken, verifyAccessToken } from '../common/auth/jwt.js';
import type { AppConfig } from '../common/config.js';
import { APP_CONFIG, Database } from '../common/database.js';
import { sanitizeDbErrors } from '../common/db-errors.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { IdentityRepository } from './identity.repository.js';
import { isUsableSession } from './session-state.js';

const unauthorized = (code: string) => new UnauthorizedException({ code });

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly database: Database,
    private readonly repository: IdentityRepository,
    private readonly tenancy: TenancyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const declared = this.reflector.getAllAndOverride<AccessDeclaration | undefined>(
      ACCESS_DECLARATION,
      [context.getHandler(), context.getClass()],
    );
    if (!declared) throw new ForbiddenException({ code: 'FORBIDDEN' });
    if (declared.kind === 'public') return true;

    const { auth } = this.config;
    if (!auth) throw new NotFoundException();
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = bearerToken(request.headers.authorization);
    if (!token) throw unauthorized('UNAUTHENTICATED');
    const verified = verifyAccessToken(auth, 'erp-api', token);
    if (!verified.ok) throw unauthorized(verified.code);
    const { sub, sid, tid } = verified.claims;

    return sanitizeDbErrors(this.logger, async () => {
      const session = await this.repository.findSession(sid, sub);
      if (!session || !isUsableSession(session, auth.environment, new Date())) {
        throw unauthorized('SESSION_EXPIRED');
      }
      let tenant: Principal['tenant'] = null;
      if (tid) {
        const membership = await this.tenancy.activeMembership(this.database.prisma, sub, tid);
        // 세션이 아직 폐기되지 않았어도 비활성 멤버십·정지 테넌트는 바로 막는다.
        if (!membership) throw new ForbiddenException({ code: 'NO_ACTIVE_MEMBERSHIP' });
        tenant = { id: tid, ...membership };
      }
      request.principal = {
        userId: sub,
        sessionId: sid,
        displayName: session.displayName,
        kind: session.kind,
        tenant,
      };
      return true;
    });
  }
}
