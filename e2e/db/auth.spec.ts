// 실제 API·TiDB의 화면 흐름. 계정은 이번 실행의 시험 계정이다.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { runAuthFlow } from '../real/flow.ts';
import { openFixtures, type Fixtures } from './fixtures.ts';

// 앞 시험에서 만든 계정을 이어 쓴다. 하나가 실패하면 나머지는 건너뛴다.
test.describe.configure({ mode: 'serial' });

let fx: Fixtures;
let password: string;
let alpha: string;
let beta: string;

const heading = (page: Page, name: string) => page.getByRole('heading', { name });
const signedIn = (page: Page) => expect(page.getByText('테넌트 권한')).toBeVisible();
const signedOut = (page: Page) => expect(heading(page, '로그인')).toBeVisible();
const refreshInfo = (page: Page) => page.getByRole('button', { name: '새로고침' }).click();

async function fillLogin(page: Page, account: string, secret: string) {
  await page.getByLabel('이메일').fill(fx.email(account));
  await page.getByLabel('비밀번호').fill(secret);
  await page.getByRole('button', { name: '로그인' }).click();
}

async function open(browser: Browser, account = 'a', secret = password) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await fillLogin(page, account, secret);
  await signedIn(page);
  return { context, page };
}

// 비밀번호·토큰 확인은 접속 주소당 분 20회다. 묶음 사이에 다음 창을 기다린다.
const nextWindow = () => new Promise((resolve) => setTimeout(resolve, 61_000));

// Playwright는 첫 인자를 구조 분해로 받아야 한다.
// eslint-disable-next-line no-empty-pattern
test.beforeAll(async ({}, info) => {
  fx = await openFixtures(info.project.name);
  password = fx.password();
  alpha = await fx.tenant('alpha');
  beta = await fx.tenant('beta');
});

test.afterAll(async () => {
  console.log(`삭제 ${await fx.cleanup()}`);
});

test('초대 화면에서 계정을 만든다 @mobile', async ({ context, page }) => {
  const link = await fx.invite('alpha', 'a');
  await page.goto(`/${link}`);
  await expect(page.getByText(alpha)).toBeVisible();
  // 토큰은 주소에서 바로 지운다.
  await expect(page).toHaveURL('http://localhost:4173/invite');
  await page.getByLabel('표시 이름').fill('화면 시험');
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByLabel('비밀번호 확인').fill(password);
  await page.getByRole('button', { name: '초대 수락' }).click();
  await expect(page.getByText('초대를 수락했습니다.')).toBeVisible();

  const again = await context.newPage();
  await again.goto(`/${link}`);
  await expect(again.getByText('만료·사용된 링크')).toBeVisible();
});

test('로그인·새로고침·자동 갱신·두 탭·로그아웃·재로그인 @mobile', async ({ context }) => {
  await runAuthFlow({
    context,
    loginTimeout: 20_000,
    enterCredentials: (page) => fillLogin(page, 'a', password),
    report: (step) => console.log(`통과: ${step}`),
  });
});

test('기존 계정의 초대 수락, 테넌트 선택과 전환', async ({ page }) => {
  const link = await fx.invite('beta', 'a');
  await page.goto(`/${link}`);
  await page.getByLabel('이 계정의 기존 비밀번호').fill(`${password} 틀림`);
  await page.getByRole('button', { name: '초대 수락' }).click();
  await expect(page.getByText('현재 비밀번호가 올바르지 않습니다.')).toBeVisible();
  await page.getByLabel('이 계정의 기존 비밀번호').fill(password);
  await page.getByRole('button', { name: '초대 수락' }).click();
  await expect(page.getByText('초대를 수락했습니다.')).toBeVisible();

  // 마지막에 쓴 테넌트가 있으면 바로 그 테넌트로 들어간다. 선택 화면은 마지막 선택이 없을 때다.
  const userId = await fx.userId('a');
  await fx.db.authSession.updateMany({ where: { userId }, data: { lastTenantId: null } });
  await page.goto('/login');
  await fillLogin(page, 'a', password);
  await expect(heading(page, '테넌트 선택')).toBeVisible();
  await page.getByRole('button', { name: alpha }).click();
  await signedIn(page);
  await page.getByRole('combobox', { name: '테넌트 전환' }).click();
  await page.getByTitle(beta).click();
  await expect(page.locator('main').getByText(beta)).toBeVisible();
  await expect(page.locator('main').getByText(alpha)).toBeHidden();
  await page.reload();
  await expect(page.locator('main').getByText(beta)).toBeVisible();
  await page.getByRole('button', { name: '로그아웃' }).click();
  await signedOut(page);
  await fillLogin(page, 'a', password);
  await expect(page.locator('main').getByText(beta)).toBeVisible();
});

test('권한 변경·만료·환경 불일치·충돌·재사용·비활성 계정', async ({ browser }) => {
  await nextWindow();
  const userId = await fx.userId('a');
  const sessions = { userId, revokedAt: null };
  // 한 테넌트만 남겨 로그인 뒤 바로 계정 화면으로 간다.
  const tenant = await fx.db.tenant.findFirstOrThrow({ where: { name: beta } });
  const key = { tenantId_userId: { tenantId: tenant.id, userId } };
  await fx.db.membership.update({ where: key, data: { status: 'DISABLED' } });

  let { context, page } = await open(browser);
  const permission = 'identity.member:invite';
  await expect(page.getByText(permission)).toBeVisible();
  const removed = await fx.db.rolePermission.findMany({
    where: { permissionCode: permission, role: { tenant: { name: alpha } } },
  });
  await fx.db.rolePermission.deleteMany({
    where: { permissionCode: permission, roleId: removed[0].roleId },
  });
  await refreshInfo(page);
  await expect(page.getByText(permission)).toBeHidden();
  await signedIn(page);

  const past = new Date(Date.now() - 60_000);
  await fx.db.authSession.updateMany({ where: sessions, data: { idleExpiresAt: past } });
  await refreshInfo(page);
  await signedOut(page);
  await expect(page.getByText('세션이 끝났습니다.')).toBeVisible();

  await fillLogin(page, 'a', password);
  await signedIn(page);
  await fx.db.authSession.updateMany({
    where: { ...sessions, idleExpiresAt: { gt: new Date() } },
    data: { environment: 'test-other' },
  });
  await page.reload();
  await signedOut(page);
  await context.close();

  // 10초 안의 이전 쿠키는 충돌이다. 세션을 폐기하지 않는다.
  ({ context, page } = await open(browser));
  const old = await context.cookies('http://localhost:3000/api/v1/auth/refresh');
  await page.reload();
  await signedIn(page);
  await context.addCookies(old);
  await page.reload();
  await expect(page.getByText('서버에 연결할 수 없습니다.')).toBeVisible();
  const live = { ...sessions, environment: fx.environment, idleExpiresAt: { gt: new Date() } };
  expect(await fx.db.authSession.count({ where: live })).toBeGreaterThan(0);

  // 10초가 지난 이전 쿠키는 재사용이다.
  await page.waitForTimeout(11_000);
  await page.getByRole('button', { name: '다시 시도' }).click();
  await signedOut(page);
  expect(await fx.db.authSession.count({ where: { userId, revokeReason: 'REUSE_DETECTED' } })).toBe(
    1,
  );
  await context.close();

  ({ context, page } = await open(browser));
  await fx.services.passwords.setAccountStatus(fx.email('a'), 'DISABLED');
  await refreshInfo(page);
  await signedOut(page);
  await fillLogin(page, 'a', password);
  await expect(page.getByText('이메일 또는 비밀번호가 올바르지 않습니다.')).toBeVisible();
  await fx.services.passwords.setAccountStatus(fx.email('a'), 'ACTIVE');
  await context.close();
});

test('비밀번호 변경은 다른 세션을, 재설정은 모든 세션을 끝낸다', async ({ browser }) => {
  await nextWindow();
  const first = await open(browser);
  const second = await open(browser);
  const changed = fx.password();

  const form = first.page;
  await form.getByLabel('현재 비밀번호').fill(`${password} 틀림`);
  await form.getByLabel('새 비밀번호', { exact: true }).fill(changed);
  await form.getByLabel('새 비밀번호 확인').fill(changed);
  await form.getByRole('button', { name: '비밀번호 변경' }).click();
  await expect(form.getByText('현재 비밀번호가 올바르지 않습니다.')).toBeVisible();
  await form.getByLabel('현재 비밀번호').fill(password);
  await form.getByRole('button', { name: '비밀번호 변경' }).click();
  await expect(form.getByText('비밀번호를 바꿨습니다.')).toBeVisible();
  await form.reload();
  await signedIn(form);
  await refreshInfo(second.page);
  await signedOut(second.page);

  const link = await fx.services.passwords.issueByOperator(fx.email('a'));
  const reset = fx.password();
  await second.page.goto(`/${link.path}`);
  await expect(second.page).toHaveURL('http://localhost:4173/reset-password');
  await second.page.getByLabel('새 비밀번호', { exact: true }).fill(reset);
  await second.page.getByLabel('새 비밀번호 확인').fill(reset);
  await second.page.getByRole('button', { name: '비밀번호 바꾸기' }).click();
  await expect(second.page.getByText('기존 로그인은 모두 끝났습니다.')).toBeVisible();
  await refreshInfo(form);
  await signedOut(form);
  await fillLogin(form, 'a', reset);
  await signedIn(form);
  password = reset;
  await first.context.close();
  await second.context.close();
});

test('연속 실패는 429와 남은 시간을 보여 준다', async ({ page }) => {
  await nextWindow();
  await page.goto('/login');
  for (let i = 0; i < 5; i += 1) {
    const response = page.waitForResponse((r) => r.url().endsWith('/auth/login'));
    await fillLogin(page, 'nobody', 'e2e 틀린 비밀번호 하나');
    await response;
  }
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByRole('button', { name: /초 뒤 다시 시도/ })).toBeDisabled();
  await expect(page.getByText('로그인 시도가 잠시 제한됐습니다.')).toBeVisible();
});
