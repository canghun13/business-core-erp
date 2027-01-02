// 인증 화면(DB 없음). 서버는 인증이 꺼진 상태이며, 로그인 흐름은 API 응답을 가로채 대체한다.
import { expect, test, type Page, type Route } from '@playwright/test';
import { watchCsp } from '../csp.js';

const API = 'http://localhost:3000/api/v1';
const TOKEN = 'A'.repeat(43);
const CORS = {
  'access-control-allow-origin': 'http://localhost:4173',
  'access-control-allow-credentials': 'true',
  'access-control-expose-headers': 'Retry-After',
};

const session = {
  accessToken: 'test-access-token',
  expiresIn: 600,
  user: { id: 'u1', displayName: '시험 사용자', kind: 'NORMAL' },
  tenantId: 't1',
  memberships: [{ tenantId: 't1', tenantName: '시험 테넌트' }],
};
const me = {
  user: session.user,
  tenant: { id: 't1', name: '시험 테넌트' },
  companies: [],
  permissions: { tenant: ['identity.member:read'], companies: [] },
};

const json = (route: Route, status: number, body: unknown, headers = {}) =>
  route.fulfill({
    status,
    headers: { ...CORS, ...headers },
    contentType: status < 400 ? 'application/json' : 'application/problem+json',
    body: JSON.stringify(body),
  });
const problem = (route: Route, status: number, code: string, headers = {}) =>
  json(route, status, { code, errors: [] }, headers);

type Handlers = Record<string, (route: Route) => unknown>;

/** 로그인 전에는 갱신이 거절되고, 로그인하면 쿠키가 있는 것처럼 성공한다. */
async function mock(page: Page, handlers: Handlers = {}) {
  const calls: { path: string; body: unknown }[] = [];
  let signedIn = false;
  await page.route(`${API}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/', '');
    calls.push({ path, body: route.request().postDataJSON() });
    const custom = handlers[path];
    if (custom) return void (await custom(route));
    if (path === 'auth/login') {
      signedIn = true;
      return json(route, 200, session);
    }
    if (path === 'auth/refresh') {
      return signedIn ? json(route, 200, session) : problem(route, 401, 'SESSION_EXPIRED');
    }
    if (path === 'auth/logout') {
      signedIn = false;
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (path === 'auth/me') return json(route, 200, me);
    return problem(route, 404, 'NOT_FOUND');
  });
  return calls;
}

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
const storage = (page: Page) =>
  page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]);

async function submitLogin(page: Page) {
  await page.getByLabel('이메일').fill('user@example.invalid');
  await page.getByLabel('비밀번호').fill('화면 시험 비밀번호 하나');
  await page.getByLabel('비밀번호').press('Enter');
}

test('인증이 꺼진 서버에서는 안내만 보인다', async ({ page }) => {
  const violations = await watchCsp(page);
  await page.goto('/account');
  await expect(page.getByText('이 환경에서는 로그인을 사용할 수 없습니다.')).toBeVisible();
  await expect(page.getByLabel('비밀번호')).toHaveCount(0);
  await page.goto('/login');
  await expect(page.getByText('이 환경에서는 로그인을 사용할 수 없습니다.')).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('보호 화면은 로그인으로 보내고, 키보드로 로그인하면 돌아온다 @mobile', async ({ page }) => {
  const violations = await watchCsp(page);
  const calls = await mock(page);
  await page.goto('/account');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('테넌트 권한')).toHaveCount(0);
  await expect(page.getByLabel('이메일')).toBeFocused();
  await expect(page.getByLabel('이메일')).toHaveAttribute('autocomplete', 'username');
  await expect(page.getByLabel('비밀번호')).toHaveAttribute('autocomplete', 'current-password');
  await noOverflow(page);

  await submitLogin(page);
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByText('identity.member:read')).toBeVisible();
  await noOverflow(page);
  expect(await storage(page)).toEqual([]);
  expect(page.url()).not.toContain('token');

  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByText('로그아웃했습니다.')).toBeVisible();
  await expect(page.getByText('identity.member:read')).toHaveCount(0);
  // 복원 1, 로그인 1, 쿠키 확인 갱신 1, me 1, 로그아웃 1. 반복 호출이 없다.
  expect(calls.map((call) => call.path)).toEqual([
    'auth/refresh',
    'auth/login',
    'auth/refresh',
    'auth/me',
    'auth/logout',
  ]);
  expect(await violations()).toEqual([]);
});

test('실패 문구, 429의 남은 시간, 네트워크 오류를 구분한다', async ({ page }) => {
  let reply = (route: Route) => problem(route, 401, 'INVALID_CREDENTIALS');
  await mock(page, { 'auth/login': (route) => reply(route) });
  await page.goto('/login');
  await submitLogin(page);
  await expect(page.getByText('이메일 또는 비밀번호가 올바르지 않습니다.')).toBeVisible();

  reply = (route) => problem(route, 429, 'LOGIN_THROTTLED', { 'retry-after': '3' });
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByRole('button', { name: /초 뒤 다시 시도/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: '로그인' })).toBeEnabled({ timeout: 10_000 });

  reply = (route) => route.abort('connectionrefused');
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.getByText('서버에 연결할 수 없습니다.')).toBeVisible();
});

test('복원 중 일시 오류는 로그아웃으로 보지 않고 다시 시도한다', async ({ page }) => {
  let up = false;
  await mock(page, {
    'auth/refresh': (route) =>
      up ? json(route, 200, session) : problem(route, 503, 'DATABASE_UNAVAILABLE'),
  });
  await page.goto('/account');
  await expect(page.getByText('서버에 연결할 수 없습니다.')).toBeVisible();
  await expect(page).toHaveURL(/\/account$/);
  up = true;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.getByText('identity.member:read')).toBeVisible();
});

test('쿠키를 보내지 않는 브라우저에는 제약을 알린다', async ({ page }) => {
  await mock(page, { 'auth/refresh': (route) => problem(route, 401, 'SESSION_EXPIRED') });
  await page.goto('/login');
  await submitLogin(page);
  await expect(page.getByText('브라우저가 로그인 쿠키를 저장하지 않습니다.')).toBeVisible();
});

test('로그인 뒤에는 앱 안의 경로로만 이동한다', async ({ page }) => {
  await mock(page);
  await page.goto('/login');
  await page.evaluate(() => history.replaceState({ usr: { from: '//evil.invalid' } }, ''));
  await page.reload();
  await submitLogin(page);
  await expect(page).toHaveURL('http://localhost:4173/account');
});

test('초대·재설정 링크의 토큰을 주소에서 지우고 본문으로만 보낸다 @mobile', async ({ page }) => {
  const violations = await watchCsp(page);
  const calls = await mock(page, {
    'auth/invitations/inspect': (route) =>
      json(route, 200, {
        tenantName: '시험 테넌트',
        email: 'a-very-long-address-for-narrow-screens@example.invalid',
        accountExists: false,
      }),
    'auth/invitations/accept': (route) => route.fulfill({ status: 204, headers: CORS }),
    'auth/password-reset/complete': (route) => problem(route, 404, 'NOT_FOUND'),
  });
  await page.goto(`/invite#token=${TOKEN}`);
  await expect(page.getByText('시험 테넌트')).toBeVisible();
  await expect(page).toHaveURL('http://localhost:4173/invite');
  await noOverflow(page);
  await page.getByLabel('표시 이름').fill('새 사용자');
  await page.getByLabel('비밀번호', { exact: true }).fill('화면 시험 비밀번호 하나');
  await page.getByLabel('비밀번호 확인').fill('화면 시험 비밀번호 둘');
  await page.getByRole('button', { name: '초대 수락' }).click();
  await expect(page.getByText('두 입력이 다릅니다.')).toBeVisible();
  await page.getByLabel('비밀번호 확인').fill('화면 시험 비밀번호 하나');
  await page.getByRole('button', { name: '초대 수락' }).click();
  await expect(page.getByText('초대를 수락했습니다.')).toBeVisible();
  expect(
    calls.filter((call) => call.path.startsWith('auth/invitations')).map((c) => c.body),
  ).toEqual([
    { token: TOKEN },
    { token: TOKEN, displayName: '새 사용자', password: '화면 시험 비밀번호 하나' },
  ]);

  await page.goto(`/reset-password#token=${TOKEN}`);
  await expect(page).toHaveURL('http://localhost:4173/reset-password');
  await page.getByLabel('새 비밀번호', { exact: true }).fill('화면 시험 비밀번호 셋');
  await page.getByLabel('새 비밀번호 확인').fill('화면 시험 비밀번호 셋');
  await page.getByRole('button', { name: '비밀번호 바꾸기' }).click();
  await expect(page.getByText('만료·사용된 링크')).toBeVisible();
  await noOverflow(page);
  await page.reload();
  await expect(page.getByText('받은 재설정 링크를 다시 열어 주세요.')).toBeVisible();
  expect(await storage(page)).toEqual([]);
  expect(await violations()).toEqual([]);
});
