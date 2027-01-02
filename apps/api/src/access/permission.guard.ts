// @RequirePermission 선언의 검사(11의 6절). 인증 가드 다음에 실행한다.
import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ACCESS_DECLARATION,
  type AccessDeclaration,
  type AuthenticatedRequest,
} from '../common/auth/access.js';
import { Database } from '../common/database.js';
import { sanitizeDbErrors } from '../common/db-errors.js';
import { fields } from '../common/validation.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import { AccessService } from './access.service.js';

const forbidden = () => new ForbiddenException({ code: 'FORBIDDEN' });

@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly database: Database,
    private readonly tenancy: TenancyService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const declared = this.reflector.getAllAndOverride<AccessDeclaration | undefined>(
      ACCESS_DECLARATION,
      [context.getHandler(), context.getClass()],
    );
    if (declared?.kind !== 'permission') return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const tenant = request.principal?.tenant;
    if (!tenant) throw forbidden();

    return sanitizeDbErrors(this.logger, async () => {
      const db = this.database.prisma;
      const scope = { tenantId: tenant.id };
      const grants = await this.access.grants(db, scope, tenant.membershipId);
      const companyId = request.params?.companyId;
      if (companyId === undefined) {
        if (!grants.tenant.has(declared.permission)) throw forbidden();
        return true;
      }
      // 범위 밖 기업은 존재 여부를 알리지 않는다. 범위 안에서 권한이 없으면 403이다.
      const inScope =
        fields.uuid.pattern.test(companyId) &&
        (grants.companies.has(companyId) ||
          (grants.tenantWide && (await this.tenancy.companyExists(db, scope, companyId))));
      if (!inScope) throw new NotFoundException();
      const allowed =
        grants.tenant.has(declared.permission) ||
        grants.companies.get(companyId)?.has(declared.permission);
      if (!allowed) throw forbidden();
      return true;
    });
  }
}
