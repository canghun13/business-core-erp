// TEST 테넌트와 test-<실행 ID> 계정·관리자만 만들고 지운다. erp_dev와 TLS만 쓴다.
// 빌드한 API의 서비스를 그대로 써서 운영자 CLI와 같은 경로로 만든다.
import { randomBytes } from 'node:crypto';

const dist = (path: string) => new URL(`../../apps/api/dist/${path}`, import.meta.url).href;

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function openFixtures(label: string) {
  await import('reflect-metadata');
  const { loadConfig } = (await import(dist('common/config.js'))) as any;
  const { Database } = (await import(dist('common/database.js'))) as any;
  const { isBusinessAccount } = (await import(dist('common/db-account.js'))) as any;
  const { createServices } = (await import(dist('cli/services.js'))) as any;
  const config = loadConfig();
  if (!config.database?.ssl || !isBusinessAccount(config.database.url)) {
    throw new Error('erp_dev의 DATABASE_URL과 DATABASE_SSL=true가 필요합니다.');
  }
  const environment = config.auth.environment as string;
  const database = new Database(config);
  const db = database.prisma;
  const services = createServices(database, environment);
  const prefix = `test-${process.env.E2E_RUN}-${label}-`;
  const code = `TEST-${process.env.E2E_RUN}-${label}`;
  const email = (name: string) => `${prefix}${name}@example.invalid`;
  const admin = email('admin');
  const password = () => `e2e ${randomBytes(12).toString('base64url')}`;

  await services.platform.createAdmin(admin, password());

  return {
    db,
    environment,
    services,
    email,
    password,
    async tenant(name: string) {
      await services.platform.createTenant(admin, {
        code: `${code}-${name}`,
        name: `${code} ${name}`,
        type: 'TEST',
      });
      return `${code} ${name}`;
    },
    /** web 기준 상대 경로 `invite#token=…`. */
    async invite(tenant: string, account: string): Promise<string> {
      const link = await services.platform.inviteTenantAdmin(
        admin,
        `${code}-${tenant}`,
        email(account),
        false,
      );
      return link.path;
    },
    async userId(account: string): Promise<string> {
      return (await db.appUser.findUniqueOrThrow({ where: { email: email(account) } })).id;
    },
    /** 이번 실행·이 이름의 행만 지우고 남은 행이 없는지 확인한다. */
    async cleanup(): Promise<string> {
      const tenants = await db.tenant.findMany({ where: { code: { startsWith: `${code}-` } } });
      if (!tenants.every((t: any) => t.type === 'TEST')) throw new Error('TEST 테넌트가 아닙니다.');
      const tenantIds = tenants.map((t: any) => t.id);
      const where = { email: { startsWith: prefix } };
      const userIds = (await db.appUser.findMany({ where })).map((u: any) => u.id);
      const adminIds = (await db.platformAdmin.findMany({ where })).map((a: any) => a.id);
      const foreign = await db.membership.count({
        where: { userId: { in: userIds }, tenantId: { notIn: tenantIds } },
      });
      if (foreign) throw new Error('시험 계정이 다른 테넌트에 속해 있어 지우지 않습니다.');
      const sessionIds = (
        await db.authSession.findMany({ where: { userId: { in: userIds } } })
      ).map((s: any) => s.id);
      const scoped = { tenantId: { in: tenantIds } };
      const targets: [string, any, object][] = [
        ['audit_log', db.auditLog, scoped],
        ['user_invitation', db.userInvitation, scoped],
        ['password_reset_token', db.passwordResetToken, { userId: { in: userIds } }],
        ['role_assignment', db.roleAssignment, scoped],
        ['role_permission', db.rolePermission, scoped],
        ['role', db.role, scoped],
        ['auth_refresh_token', db.authRefreshToken, { sessionId: { in: sessionIds } }],
        ['auth_session', db.authSession, { id: { in: sessionIds } }],
        [
          'auth_event',
          db.authEvent,
          { OR: [{ userId: { in: [...userIds, ...adminIds] } }, { environment }] },
        ],
        ['membership', db.membership, scoped],
        ['tenant', db.tenant, { id: { in: tenantIds } }],
        ['app_user', db.appUser, { id: { in: userIds } }],
        ['platform_admin', db.platformAdmin, { id: { in: adminIds } }],
      ];
      const report: string[] = [];
      for (const [name, table, filter] of targets) {
        const { count } = await table.deleteMany({ where: filter });
        if (await table.count({ where: filter })) throw new Error(`${name}에 남은 행이 있습니다.`);
        report.push(`${name}=${count}`);
      }
      await database.onApplicationShutdown();
      return report.join(' ');
    },
  };
}

export type Fixtures = Awaited<ReturnType<typeof openFixtures>>;
