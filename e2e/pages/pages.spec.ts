import { expect, test, type Page } from '@playwright/test';

const base = '/business-core-erp/';
const notFound = '페이지를 찾을 수 없습니다.';

// API 주소 없이 만든 빌드를 검사한다. 화면 밖 주소 호출과 자산 실패를 모은다.
function watch(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('request', (request) => {
    if (!request.url().startsWith('http://localhost:4174/')) problems.push(request.url());
  });
  page.on('response', (response) => {
    if (response.url().includes('/assets/') && !response.ok()) problems.push(response.url());
  });
  return problems;
}

for (const path of [base, base.slice(0, -1)]) {
  test(`${path}에서 시작 화면이 열리고 API를 호출하지 않는다`, async ({ page }) => {
    const problems = watch(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Business Core ERP' })).toBeVisible();
    await expect(page.getByText('API가 아직 연결되지 않았습니다.')).toBeVisible();
    expect(problems).toEqual([]);
  });
}

test('깊은 경로로 직접 접근하고 새로고침해도 앱이 열리고, 하위 경로 안에서 이동한다', async ({
  page,
}) => {
  const problems = watch(page);
  const response = await page.goto(`${base}a/b/c`);
  // Pages는 404.html을 404 상태로 보낸다.
  expect(response?.status()).toBe(404);
  await expect(page.getByText(notFound)).toBeVisible();
  await page.reload();
  await expect(page.getByText(notFound)).toBeVisible();

  await page.getByRole('link', { name: '처음으로' }).click();
  await expect(page).toHaveURL(`http://localhost:4174${base}`);
  await expect(page.getByRole('heading', { name: 'Business Core ERP' })).toBeVisible();
  await page.goBack();
  await expect(page.getByText(notFound)).toBeVisible();
  expect(problems).toEqual([]);
});
