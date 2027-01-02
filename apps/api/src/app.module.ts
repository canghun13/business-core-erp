import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessService } from './access/access.service.js';
import { PermissionGuard } from './access/permission.guard.js';
import { AuditService } from './audit/audit.service.js';
import { createLoginThrottle } from './common/auth/login-throttle.js';
import { createPasswordHasher } from './common/auth/password.js';
import type { AppConfig } from './common/config.js';
import { APP_CONFIG, Database } from './common/database.js';
import { HealthController } from './health/health.controller.js';
import { AuthController } from './identity/auth.controller.js';
import { AuthGuard } from './identity/auth.guard.js';
import { IdentityRepository } from './identity/identity.repository.js';
import { LOGIN_THROTTLE, LoginService, PASSWORD_HASHER } from './identity/login.service.js';
import { SessionService } from './identity/session.service.js';
import { TenancyService } from './tenancy/tenancy.service.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        Database,
        AuditService,
        TenancyService,
        IdentityRepository,
        LoginService,
        SessionService,
        AccessService,
        // 등록한 순서로 실행한다. 인증 뒤에 권한을 본다.
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: PermissionGuard },
        // 해시 동시 실행 제한과 로그인 지연은 프로세스에 하나씩만 둔다.
        { provide: PASSWORD_HASHER, useFactory: () => createPasswordHasher() },
        { provide: LOGIN_THROTTLE, useFactory: () => createLoginThrottle() },
      ],
    };
  }
}
