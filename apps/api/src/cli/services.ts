// CLI가 쓰는 서비스 조립. HTTP 서버 없이 API와 같은 서비스를 쓴다.
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { createLoginThrottle } from '../common/auth/login-throttle.js';
import { createPasswordHasher } from '../common/auth/password.js';
import type { Database } from '../common/database.js';
import { AccountRepository } from '../identity/account.repository.js';
import { IdentityRepository } from '../identity/identity.repository.js';
import { InvitationService } from '../identity/invitation.service.js';
import { PasswordService } from '../identity/password.service.js';
import { PlatformRepository } from '../platform/platform.repository.js';
import { PlatformService } from '../platform/platform.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { Services } from './commands.js';

export function createServices(database: Database, environment: string): Services {
  const repository = new IdentityRepository(database);
  const accounts = new AccountRepository(database);
  const tenancy = new TenancyService(database);
  const access = new AccessService();
  const audit = new AuditService();
  const hasher = createPasswordHasher();
  const throttle = createLoginThrottle();
  const admins = new PlatformRepository(database);
  const invitations = new InvitationService(
    repository,
    accounts,
    tenancy,
    access,
    audit,
    hasher,
    throttle,
    environment,
    admins,
  );
  const passwords = new PasswordService(
    database,
    repository,
    accounts,
    tenancy,
    access,
    audit,
    hasher,
    throttle,
    environment,
  );
  const platform = new PlatformService(
    admins,
    repository,
    tenancy,
    invitations,
    audit,
    hasher,
    environment,
  );
  return { platform, invitations, passwords };
}
