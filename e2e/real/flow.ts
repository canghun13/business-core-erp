// 실제 화면의 로그인 → 새로고침 → 자동 갱신 → 두 탭 → 로그아웃 → 재로그인.
// 실제 계정(login-flow.ts, 사람이 입력)과 시험 계정(db/auth.spec.ts)이 같은 흐름을 쓴다.
// 비밀번호와 토큰·쿠키 값은 읽어서 출력하거나 저장하지 않는다.
import { expect, type BrowserContext, type Page } from '@playwright/test';

export const WEB = 'http://localhost:4173';

export interface FlowOptions {
  context: BrowserContext;
  /** 로그인 화면에서 자격 증명을 넣고 제출한다. */
  enterCredentials(page: Page, attempt: 1 | 2): Promise<void>;
  /** 사람이 입력하는 시간까지의 상한(ms). */
  loginTimeout: number;
  report(step: string): void;
}

const signedIn = (page: Page) => expect(page.getByText('테넌트 권한')).toBeVisible();
const signedOut = (page: Page) =>
  expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();

async function storageKeys(page: Page) {
  return page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]);
}

export async function runAuthFlow({
  context,
  enterCredentials,
  loginTimeout,
  report,
}: FlowOptions) {
  await context.addInitScript(() => {
    const target = window as unknown as { violations: string[] };
    target.violations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      target.violations.push(e.effectiveDirective),
    );
  });
  // access token의 만료를 기다리지 않고 브라우저 시계를 앞당긴다.
  await context.clock.install();
  let refreshes = 0;
  context.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/v1/auth/refresh')) {
      refreshes += 1;
    }
  });

  const page = await context.newPage();
  const login = async (attempt: 1 | 2) => {
    await enterCredentials(page, attempt);
    await page.waitForURL(/\/account$/, { timeout: loginTimeout });
    await signedIn(page);
  };
  const reloadInfo = async (tab: Page) => {
    const response = tab.waitForResponse((r) => r.url().endsWith('/api/v1/auth/me') && r.ok());
    await tab.getByRole('button', { name: '새로고침' }).click();
    await response;
    await signedIn(tab);
  };

  await page.goto(`${WEB}/login`);
  await signedOut(page);
  await login(1);
  const cookie = (await context.cookies('http://localhost:3000/api/v1/auth/refresh')).find(
    (c) => c.name === 'erp_rt',
  );
  expect({
    httpOnly: cookie?.httpOnly,
    sameSite: cookie?.sameSite,
    path: cookie?.path,
  }).toEqual({ httpOnly: true, sameSite: 'Strict', path: '/api/v1/auth' });
  expect(await storageKeys(page)).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe('');
  report('로그인: HttpOnly 쿠키, web storage·스크립트에 보이는 쿠키 없음');

  let before = refreshes;
  await page.reload();
  await signedIn(page);
  expect(refreshes - before).toBe(1);
  report('새로고침: 갱신 1회로 세션 복원');

  before = refreshes;
  await page.waitForTimeout(3_000);
  expect(refreshes - before).toBe(0);
  await reloadInfo(page);
  expect(refreshes - before).toBe(0);
  report('대기·일반 요청: 추가 갱신 없음');

  await context.clock.fastForward(575_000);
  await reloadInfo(page);
  expect(refreshes - before).toBe(1);
  report('만료 30초 전 요청: 자동 갱신 1회 뒤 요청 성공');

  const other = await context.newPage();
  await other.goto(`${WEB}/account`);
  await signedIn(other);
  before = refreshes;
  await Promise.all([page.reload(), other.reload()]);
  await Promise.all([signedIn(page), signedIn(other)]);
  expect(refreshes - before).toBe(2);
  await context.clock.fastForward(575_000);
  before = refreshes;
  await Promise.all([reloadInfo(page), reloadInfo(other)]);
  expect(refreshes - before).toBe(2);
  report('두 탭 동시 새로고침·동시 갱신: 차례로 회전하고 둘 다 로그인 유지');

  await page.getByRole('button', { name: '로그아웃' }).click();
  await signedOut(page);
  await signedOut(other);
  expect(
    (await context.cookies('http://localhost:3000/api/v1/auth/refresh')).some(
      (c) => c.name === 'erp_rt',
    ),
  ).toBe(false);
  await other.reload();
  await signedOut(other);
  report('로그아웃: 쿠키 삭제, 다른 탭 동기화, 새로고침해도 로그아웃');
  await other.close();

  await login(2);
  await page.getByRole('button', { name: '로그아웃' }).click();
  await signedOut(page);
  expect(await storageKeys(page)).toEqual([]);
  expect(
    await page.evaluate(() => (window as unknown as { violations: string[] }).violations),
  ).toEqual([]);
  report('재로그인 후 로그아웃, CSP 위반 없음');
}
