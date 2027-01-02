// 운영자 CLI 명령, 초대·재설정 링크, 비밀번호 변경, 계정 상태를 실제 TiDB에서 확인한다.
// erp_dev로만 실행한다. 쓰는 행은 TEST 테넌트와 test-<실행 ID> 계정·관리자뿐이며 마지막에 지운다.
//   sops exec-env ../erp-secrets/dev.env "npm run test:db -- identity-operator"
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { AuditService } from '../src/audit/audit.service.js';
import { createApp } from '../src/app.js';
import { runCommand, type Services } from '../src/cli/commands.js';
import { createServices } from '../src/cli/services.js';
import { hashToken } from '../src/common/auth/cookie.js';
import { createPasswordHasher } from '../src/common/auth/password.js';
import { loadConfig } from '../src/common/config.js';
import { Database } from '../src/common/database.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { tokenFromLink } from '../src/identity/links.js';
import { assertDevAccount } from './db-account.js';

const run = randomUUID().slice(0, 8);
const CODE = `TEST-${run}`;
const ENV = `test-${run}`;
const ORIGIN = 'https://web.example.invalid';
const PASSWORD = '올바른 말 배터리 스테이플';
const NEXT = '다른 말 건전지 클립 하나';
const THIRD = '세 번째 말 전지 집게 둘';
const email = (label: string) => `test-${run}-${label}@example.invalid`;
const ADMIN = email('admin');

const config = loadConfig({
  ...process.env,
  NODE_ENV: 'test',
  CORS_ORIGINS: ORIGIN,
  JWT_SECRET: randomBytes(48).toString('base64url'),
  AUTH_ENVIRONMENT: ENV,
});
if (!config.database?.ssl) throw new Error('DATABASE_URL과 DATABASE_SSL=true가 필요합니다.');
assertDevAccount(config.database.url);

// 드라이버 오류에는 계정과 주소가 섞일 수 있어 코드만 남긴다.
const safe = (body: () => Promise<void>) => async () => {
  try {
    await body();
  } catch (error) {
    if ((error as { matcherResult?: unknown }).matcherResult) throw error;
    const code = (error as { code?: string }).code ?? (error as Error).name;
    const status = (error as { response?: { code?: string } }).response?.code ?? '';
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`DB 오류 code=${code} ${status}`);
  }
};

let app: NestFastifyApplication;
let db: PrismaClient;
let cliServices: Services;
let passwordHash: string;

/** 터미널 대신 답을 넣어 CLI 명령을 실행한다. 출력 줄을 돌려준다. */
async function cli(answers: string[], ...argv: string[]) {
  const printed: string[] = [];
  const next = async () => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error('unexpected question');
    return answer;
  };
  await runCommand(
    argv,
    { ask: next, askSecret: next, print: (line) => void printed.push(line), interactive: true },
    cliServices,
    { web: ORIGIN },
  );
  expect(answers).toEqual([]);
  return printed;
}
const linkIn = (printed: string[]) => printed.find((line) => line.includes('#token='))!;
const invite = async (tenant: string, label: string, ...extra: string[]) =>
  linkIn(
    await cli(
      [],
      'invite',
      'create',
      '--admin',
      ADMIN,
      '--tenant',
      `${CODE}-${tenant}`,
      '--email',
      email(label),
      ...extra,
    ),
  );
const resetLink = async (label: string) =>
  linkIn(await cli([], 'reset-link', 'create', '--email', email(label)));
const createTenant = (label: string) =>
  cli(
    [],
    'tenant',
    'create',
    '--admin',
    ADMIN,
    '--code',
    `${CODE}-${label}`,
    '--name',
    `${CODE} ${label}`,
    '--type',
    'TEST',
  );
const tenantId = async (label: string) =>
  (await db.tenant.findUniqueOrThrow({ where: { code: `${CODE}-${label}` } })).id;

// 요청 묶음(접속 주소 단위)에 걸리지 않게 요청마다 주소를 바꾼다.
let address = 0;
const remote = () => `10.2.${Math.floor(++address / 250)}.${(address % 250) + 1}`;
const post = (url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/${url}`,
    remoteAddress: remote(),
    headers: {
      origin: ORIGIN,
      'x-requested-with': 'erp-web',
      ...(payload && { 'content-type': 'application/json' }),
      ...headers,
    },
    payload: payload && JSON.stringify(payload),
  });
const accept = (link: string, password = PASSWORD, displayName?: string) =>
  post('auth/invitations/accept', {
    token: tokenFromLink(link),
    password,
    ...(displayName && { displayName }),
  });
const inspect = (link: string) => post('auth/invitations/inspect', { token: tokenFromLink(link) });
const complete = (link: string, newPassword = NEXT) =>
  post('auth/password-reset/complete', { token: tokenFromLink(link), newPassword });
const login = (label: string, password = PASSWORD) =>
  post('auth/login', { email: email(label), password });

async function signIn(label: string, password = PASSWORD) {
  const response = await login(label, password);
  expect(response.statusCode).toBe(200);
  const cookie = /^__Secure-erp_rt=([^;]+);/.exec(String(response.headers['set-cookie']))![1]!;
  return {
    bearer: { authorization: `Bearer ${response.json().accessToken as string}` },
    cookie: { cookie: `__Secure-erp_rt=${cookie}` },
    userId: response.json().user.id as string,
  };
}
const me = (headers: Record<string, string>) =>
  app.inject({ method: 'GET', url: '/api/v1/auth/me', remoteAddress: remote(), headers });
const result = (response: { statusCode: number; body: string }) => [
  response.statusCode,
  response.body ? (JSON.parse(response.body) as { code?: string }).code : undefined,
];
const NOT_FOUND = [404, 'NOT_FOUND'];

/** 초대를 거치지 않는 시험 계정. 권한이 있으면 전용 역할을 만든다. */
async function member(label: string, tenant: string, permissions: string[] = []) {
  const id = await tenantId(tenant);
  const account = await db.appUser.create({
    data: { email: email(label), displayName: CODE, passwordHash },
  });
  const membership = await db.membership.create({ data: { tenantId: id, userId: account.id } });
  let roleId = '';
  if (permissions.length > 0) {
    const role = await db.role.create({
      data: { tenantId: id, code: `${label}`, name: label },
    });
    roleId = role.id;
    await db.rolePermission.createMany({
      data: permissions.map((permissionCode) => ({ tenantId: id, roleId, permissionCode })),
    });
    await db.roleAssignment.create({
      data: {
        tenantId: id,
        membershipId: membership.id,
        roleId,
        scopeType: 'TENANT',
        scopeKey: 'TENANT',
      },
    });
  }
  return { userId: account.id, membershipId: membership.id, tenantId: id, roleId };
}

beforeAll(async () => {
  console.log(`실행 ID ${run}`);
  app = await createApp(config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const database = app.get(Database);
  db = database.prisma;
  cliServices = createServices(database, ENV);
  passwordHash = await createPasswordHasher().hash(PASSWORD);
});

afterAll(async () => {
  await app?.close();
});

describe('초기 구성', () => {
  it(
    'CLI로 관리자·테넌트·초대를 만들고 수락하면 테넌트 관리자로 로그인한다',
    safe(async () => {
      await cli([PASSWORD, PASSWORD], 'admin', 'create', '--email', ADMIN);
      await createTenant('a');
      const link = await invite('a', 'owner');
      expect(link.startsWith(`${ORIGIN}/invite#token=`)).toBe(true);
      expect((await inspect(link)).json()).toEqual({
        tenantName: `${CODE} a`,
        email: email('owner'),
        accountExists: false,
      });
      const printed = await cli([link, '초기 사용자', NEXT, NEXT], 'invite', 'accept');
      expect(printed.join('\n')).not.toContain(tokenFromLink(link)!);

      const owner = await signIn('owner', NEXT);
      const profile = (await me(owner.bearer)).json();
      expect(profile.tenant.name).toBe(`${CODE} a`);
      expect(profile.permissions.tenant).toHaveLength(10);

      const id = await tenantId('a');
      const stored = await db.userInvitation.findMany({ where: { tenantId: id } });
      expect(stored).toMatchObject([
        {
          status: 'ACCEPTED',
          pendingEmail: null,
          tokenHash: hashToken(tokenFromLink(link)!),
          acceptedUserId: owner.userId,
        },
      ]);
      const audit = await db.auditLog.findMany({
        where: { tenantId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      });
      expect(audit.map((a) => a.action)).toEqual([
        'TENANT_CREATED',
        'INVITATION_CREATED',
        'INVITATION_ACCEPTED',
      ]);
      const saved = JSON.stringify([stored, audit]);
      expect(saved).not.toContain(tokenFromLink(link)!);
      expect(saved).not.toContain(NEXT);

      // 같은 실행을 반복해도 두 번 만들지 않는다.
      await expect(cli([PASSWORD, PASSWORD], 'admin', 'create', '--email', ADMIN)).rejects.toThrow(
        'Conflict',
      );
      await expect(createTenant('a')).rejects.toMatchObject({
        response: { code: 'TENANT_EXISTS' },
      });
      await expect(invite('a', 'owner')).rejects.toMatchObject({
        response: { code: 'ALREADY_MEMBER' },
      });
    }),
  );

  it(
    '동시에 실행해도 테넌트와 대기 초대는 하나다',
    safe(async () => {
      const tenants = await Promise.allSettled([1, 2, 3].map(() => createTenant('race')));
      expect(tenants.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const invites = await Promise.allSettled([1, 2, 3].map(() => invite('race', 'racer')));
      expect(invites.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const failed of [...tenants, ...invites]) {
        if (failed.status === 'rejected') expect(failed.reason.getStatus()).toBe(409);
      }
      const id = await tenantId('race');
      expect(await db.userInvitation.count({ where: { tenantId: id, status: 'PENDING' } })).toBe(1);
      expect(await db.role.count({ where: { tenantId: id } })).toBe(1);
    }),
  );
});

describe('초대 링크', () => {
  it(
    '재발급·취소·만료·정책 위반·재사용',
    safe(async () => {
      await createTenant('b');
      const first = await invite('b', 'guest');
      await expect(invite('b', 'guest')).rejects.toMatchObject({
        response: { code: 'INVITATION_PENDING' },
      });
      const second = await invite('b', 'guest', '--reissue');
      expect(result(await inspect(first))).toEqual(NOT_FOUND);
      expect(result(await accept(first, PASSWORD, 'x'))).toEqual(NOT_FOUND);

      await cli(
        [],
        'invite',
        'revoke',
        '--admin',
        ADMIN,
        '--tenant',
        `${CODE}-b`,
        '--email',
        email('guest'),
      );
      expect(result(await accept(second, PASSWORD, '손님'))).toEqual(NOT_FOUND);

      const third = await invite('b', 'guest');
      await db.userInvitation.updateMany({
        where: { tokenHash: hashToken(tokenFromLink(third)!) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(result(await accept(third, PASSWORD, '손님'))).toEqual(NOT_FOUND);
      // 만료된 대기 초대는 새 초대를 만들 때 거둔다.
      const fourth = await invite('b', 'guest');

      expect(result(await accept(fourth, PASSWORD))).toEqual([400, 'VALIDATION_FAILED']);
      expect(result(await accept(fourth, 'short', '손님'))).toEqual([422, 'PASSWORD_POLICY']);
      const responses = await Promise.all([1, 2, 3].map(() => accept(fourth, PASSWORD, '손님')));
      expect(responses.map((r) => r.statusCode).sort()).toEqual([204, 404, 404]);
      expect(result(await accept(fourth, PASSWORD, '손님'))).toEqual(NOT_FOUND);
      expect(await db.appUser.count({ where: { email: email('guest') } })).toBe(1);
      expect((await login('guest')).statusCode).toBe(200);
    }),
  );

  it(
    '발급자가 비활성화됐거나 테넌트가 정지되면 쓸 수 없다',
    safe(async () => {
      await createTenant('c');
      const link = await invite('c', 'late');
      await db.platformAdmin.update({ where: { email: ADMIN }, data: { status: 'DISABLED' } });
      expect(result(await inspect(link))).toEqual(NOT_FOUND);
      expect(result(await accept(link, PASSWORD, '늦음'))).toEqual(NOT_FOUND);
      await expect(createTenant('x')).rejects.toMatchObject({
        response: { code: 'ADMIN_NOT_FOUND' },
      });
      await db.platformAdmin.update({ where: { email: ADMIN }, data: { status: 'ACTIVE' } });
      const id = await tenantId('c');
      await db.tenant.update({ where: { id }, data: { status: 'SUSPENDED' } });
      expect(result(await accept(link, PASSWORD, '늦음'))).toEqual(NOT_FOUND);
      await db.tenant.update({ where: { id }, data: { status: 'ACTIVE' } });
      expect((await inspect(link)).statusCode).toBe(200);
    }),
  );

  it(
    '기존 계정은 비밀번호를 확인해 소속만 더하고 재설정 링크를 거둔다',
    safe(async () => {
      await createTenant('d');
      await member('joiner', 'b');
      const reset = await resetLink('joiner');
      const link = await invite('d', 'joiner');
      expect((await inspect(link)).json().accountExists).toBe(true);
      expect(result(await accept(link, NEXT))).toEqual([422, 'CURRENT_PASSWORD_MISMATCH']);
      expect((await accept(link, PASSWORD)).statusCode).toBe(204);
      expect(result(await complete(reset))).toEqual(NOT_FOUND);
      const joiner = await signIn('joiner');
      expect(await db.membership.count({ where: { userId: joiner.userId } })).toBe(2);
    }),
  );
});

describe('테넌트 관리자의 재설정 링크', () => {
  const RESET = 'identity.member:reset-password';
  const issue = (membershipId: string, headers: Record<string, string>) =>
    post(`tenant/members/${membershipId}/password-reset`, undefined, headers);
  const revoke = (membershipId: string, headers: Record<string, string>) =>
    post(`tenant/members/${membershipId}/password-reset/revoke`, undefined, headers);

  it(
    '범위 안의 대상에게만 발급하고 다른 테넌트·여러 소속·더 큰 권한은 거부한다',
    safe(async () => {
      await createTenant('m');
      await createTenant('n');
      const boss = await member('boss', 'm', [RESET, 'tenancy.company:read']);
      const staff = await member('staff', 'm', ['tenancy.company:read']);
      const chief = await member('chief', 'm', [RESET, 'tenancy.company:manage']);
      const outsider = await member('outsider', 'n');
      const multi = await member('multi', 'm');
      await db.membership.create({ data: { tenantId: outsider.tenantId, userId: multi.userId } });
      const plain = await member('plain', 'm');
      const admin = await signIn('boss');

      const ok = await issue(staff.membershipId, admin.bearer);
      expect(ok.statusCode).toBe(200);
      expect(ok.json().path).toMatch(/^reset-password#token=[A-Za-z0-9_-]{43}$/);
      expect((await revoke(staff.membershipId, admin.bearer)).statusCode).toBe(204);
      expect(result(await complete(ok.json().path))).toEqual(NOT_FOUND);

      expect(result(await issue(outsider.membershipId, admin.bearer))).toEqual(NOT_FOUND);
      expect(result(await issue(multi.membershipId, admin.bearer))).toEqual([
        422,
        'RESET_NOT_ALLOWED',
      ]);
      expect(result(await revoke(multi.membershipId, admin.bearer))).toEqual([
        422,
        'RESET_NOT_ALLOWED',
      ]);
      expect(result(await issue(chief.membershipId, admin.bearer))).toEqual([
        422,
        'RESET_NOT_ALLOWED',
      ]);
      expect((await issue('not-a-uuid', admin.bearer)).statusCode).toBe(400);
      expect(result(await issue(staff.membershipId, (await signIn('plain')).bearer))).toEqual([
        403,
        'FORBIDDEN',
      ]);
      expect((await issue(staff.membershipId, {})).statusCode).toBe(401);
      expect(plain.tenantId).toBe(boss.tenantId);
      expect(await db.passwordResetToken.count({ where: { userId: multi.userId } })).toBe(0);
    }),
  );

  it(
    '발급 뒤 발급자의 권한·상태나 대상의 소속이 바뀌면 쓸 수 없다',
    safe(async () => {
      await createTenant('p');
      const boss = await member('lead', 'p', [RESET]);
      const target = await member('target', 'p');
      const admin = await signIn('lead');
      const link = (await issue(target.membershipId, admin.bearer)).json().path as string;
      const permission = {
        tenantId: boss.tenantId,
        roleId: boss.roleId,
        permissionCode: RESET,
      };
      const key = { tenantId_id: { tenantId: boss.tenantId, id: boss.membershipId } };

      await db.rolePermission.deleteMany({ where: permission });
      expect(result(await complete(link))).toEqual(NOT_FOUND);
      await db.rolePermission.create({ data: permission });
      await db.membership.update({ where: key, data: { status: 'DISABLED' } });
      expect(result(await complete(link))).toEqual(NOT_FOUND);
      await db.membership.update({ where: key, data: { status: 'ACTIVE' } });
      await db.appUser.update({ where: { id: boss.userId }, data: { status: 'DISABLED' } });
      expect(result(await complete(link))).toEqual(NOT_FOUND);
      await db.appUser.update({ where: { id: boss.userId }, data: { status: 'ACTIVE' } });
      const other = await db.membership.create({
        data: { tenantId: await tenantId('n'), userId: target.userId },
      });
      expect(result(await complete(link))).toEqual(NOT_FOUND);
      await db.membership.deleteMany({ where: { id: other.id } });
      expect((await complete(link)).statusCode).toBe(204);
      expect((await login('target', NEXT)).statusCode).toBe(200);
    }),
  );
});

describe('재설정 완료와 비밀번호 변경', () => {
  it(
    '재설정은 한 번만 되고 모든 세션을 폐기하며 로그인 지연을 지운다',
    safe(async () => {
      await member('reset', 'b');
      const session = await signIn('reset');
      for (let i = 0; i < 5; i += 1) await login('reset', 'wrong-password');
      expect(result(await login('reset'))).toEqual([429, 'LOGIN_THROTTLED']);

      const old = await resetLink('reset');
      const expired = await resetLink('reset');
      expect(result(await complete(old))).toEqual(NOT_FOUND);
      await db.passwordResetToken.updateMany({
        where: { tokenHash: hashToken(tokenFromLink(expired)!) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(result(await complete(expired))).toEqual(NOT_FOUND);

      const link = await resetLink('reset');
      expect(result(await complete(link, 'short'))).toEqual([422, 'PASSWORD_POLICY']);
      const responses = await Promise.all([1, 2, 3].map(() => complete(link)));
      expect(responses.map((r) => r.statusCode).sort()).toEqual([204, 404, 404]);
      expect(result(await complete(link))).toEqual(NOT_FOUND);

      expect(result(await me(session.bearer))).toEqual([401, 'SESSION_EXPIRED']);
      expect((await post('auth/refresh', undefined, session.cookie)).statusCode).toBe(401);
      expect((await login('reset', NEXT)).statusCode).toBe(200);
      const rows = await db.passwordResetToken.findMany({ where: { userId: session.userId } });
      expect(rows.filter((r) => r.activeUserId)).toEqual([]);
      const events = await db.authEvent.findMany({ where: { userId: session.userId } });
      expect(events.filter((e) => e.type === 'RESET_LINK_USED')).toHaveLength(1);
      expect(JSON.stringify(events)).not.toContain(tokenFromLink(link)!);
    }),
  );

  it(
    '변경은 현재 세션을 남기고 나머지 세션과 재설정 링크를 거둔다',
    safe(async () => {
      await member('change', 'b');
      const current = await signIn('change');
      const other = await signIn('change');
      const link = await resetLink('change');
      const change = (currentPassword: string, newPassword: string) =>
        post('auth/password/change', { currentPassword, newPassword }, current.bearer);

      expect(result(await change('wrong-password', NEXT))).toEqual([
        422,
        'CURRENT_PASSWORD_MISMATCH',
      ]);
      expect(result(await change(PASSWORD, 'short'))).toEqual([422, 'PASSWORD_POLICY']);
      expect((await change(PASSWORD, NEXT)).statusCode).toBe(204);

      expect((await me(current.bearer)).statusCode).toBe(200);
      expect((await post('auth/refresh', undefined, current.cookie)).statusCode).toBe(200);
      expect(result(await me(other.bearer))).toEqual([401, 'SESSION_EXPIRED']);
      expect(result(await complete(link, THIRD))).toEqual(NOT_FOUND);
      const account = await db.appUser.findUniqueOrThrow({ where: { id: current.userId } });
      expect(account.version).toBe(1);
    }),
  );

  it(
    '현재 비밀번호 확인에도 계정 지연을 적용한다',
    safe(async () => {
      await member('guess', 'b');
      const current = await signIn('guess');
      const change = (currentPassword: string) =>
        post('auth/password/change', { currentPassword, newPassword: NEXT }, current.bearer);
      // 로그인 성공이 지연 기록을 지운 상태에서 5번 틀리면 그 뒤를 막는다.
      for (let i = 0; i < 5; i += 1) expect((await change('wrong-password')).statusCode).toBe(422);
      expect(result(await change(PASSWORD))).toEqual([429, 'LOGIN_THROTTLED']);
    }),
  );

  it(
    '계정을 비활성화하면 세션과 링크를 거두고 활성화하면 다시 로그인한다',
    safe(async () => {
      await member('off', 'b');
      const session = await signIn('off');
      const link = await resetLink('off');
      await cli([], 'account', 'disable', '--email', email('off'));
      expect(result(await me(session.bearer))).toEqual([401, 'SESSION_EXPIRED']);
      expect((await login('off')).statusCode).toBe(401);
      expect(result(await complete(link))).toEqual(NOT_FOUND);
      await expect(resetLink('off')).rejects.toMatchObject({
        response: { code: 'RESET_NOT_ALLOWED' },
      });
      await cli([], 'account', 'enable', '--email', email('off'));
      expect((await login('off')).statusCode).toBe(200);
      expect(result(await me(session.bearer))).toEqual([401, 'SESSION_EXPIRED']);
    }),
  );
});

describe('부분 실패', () => {
  const failing = Object.assign(new Error('x'), { code: 'TEST_FAILURE' });

  it(
    '감사 기록이 실패하면 테넌트·수락·재설정·변경이 남지 않는다',
    safe(async () => {
      const audit = jest.spyOn(AuditService.prototype, 'recordAudit');
      audit.mockRejectedValueOnce(failing);
      await expect(createTenant('atomic')).rejects.toThrow('x');
      expect(await db.tenant.count({ where: { code: `${CODE}-atomic` } })).toBe(0);

      const link = await invite('b', 'atomic');
      audit.mockRejectedValueOnce(failing);
      expect((await accept(link, PASSWORD, '원자')).statusCode).toBe(500);
      audit.mockRestore();
      expect(await db.appUser.count({ where: { email: email('atomic') } })).toBe(0);
      expect((await accept(link, PASSWORD, '원자')).statusCode).toBe(204);

      const session = await signIn('atomic');
      const reset = await resetLink('atomic');
      const events = jest.spyOn(AuditService.prototype, 'recordAuthEvents');
      events.mockRejectedValueOnce(failing);
      expect((await complete(reset)).statusCode).toBe(500);
      events.mockRejectedValueOnce(failing);
      const change = await post(
        'auth/password/change',
        { currentPassword: PASSWORD, newPassword: THIRD },
        session.bearer,
      );
      expect(change.statusCode).toBe(500);
      events.mockRestore();
      expect((await me(session.bearer)).statusCode).toBe(200);
      expect((await login('atomic')).statusCode).toBe(200);
      expect((await complete(reset)).statusCode).toBe(204);
    }),
  );
});

describe('정리', () => {
  it(
    '이번 실행의 행만 지운다',
    safe(async () => {
      // 선택 정리 조건: TEST 유형이고 실행 ID가 맞는 테넌트, 실행 ID가 맞는 계정·관리자.
      const tenants = await db.tenant.findMany({ where: { code: { startsWith: `${CODE}-` } } });
      expect(tenants.every((t) => t.type === 'TEST')).toBe(true);
      const tenantIds = tenants.map((t) => t.id);
      const prefix = { email: { startsWith: `test-${run}-` } };
      const userIds = (await db.appUser.findMany({ where: prefix, select: { id: true } })).map(
        (u) => u.id,
      );
      const adminIds = (await db.platformAdmin.findMany({ where: prefix })).map((a) => a.id);
      expect(
        await db.membership.count({
          where: { userId: { in: userIds }, tenantId: { notIn: tenantIds } },
        }),
      ).toBe(0);
      const sessionIds = (
        await db.authSession.findMany({ where: { userId: { in: userIds } }, select: { id: true } })
      ).map((s) => s.id);

      const scoped = { tenantId: { in: tenantIds } };
      const targets = [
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
          { OR: [{ userId: { in: [...userIds, ...adminIds] } }, { environment: ENV }] },
        ],
        ['membership', db.membership, scoped],
        ['tenant', db.tenant, { id: { in: tenantIds } }],
        ['app_user', db.appUser, { id: { in: userIds } }],
        ['platform_admin', db.platformAdmin, { id: { in: adminIds } }],
      ] as const;
      type Table = {
        count(args: { where: object }): Promise<number>;
        deleteMany(args: { where: object }): Promise<{ count: number }>;
      };
      const report: string[] = [];
      for (const [name, model, where] of targets) {
        const table = model as unknown as Table;
        const planned = await table.count({ where });
        const { count } = await table.deleteMany({ where });
        expect([name, count]).toEqual([name, planned]);
        expect([name, await table.count({ where })]).toEqual([name, 0]);
        report.push(`${name}=${count}`);
      }
      console.log(`삭제 ${report.join(' ')}`);
    }),
  );
});
