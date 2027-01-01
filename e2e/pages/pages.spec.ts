import { expect, test, type Page } from '@playwright/test';
import { expectStyled, watchCsp } from '../csp.js';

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
    const violations = await watchCsp(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Business Core ERP' })).toBeVisible();
    await expect(page.getByText('API가 아직 연결되지 않았습니다.')).toBeVisible();
    await expectStyled(page);
    expect(await violations()).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('깊은 경로로 직접 접근하고 새로고침해도 앱이 열리고, 하위 경로 안에서 이동한다', async ({
  page,
}) => {
  const problems = watch(page);
  const violations = await watchCsp(page);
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
  expect(await violations()).toEqual([]);
  expect(problems).toEqual([]);
});

// 404.html로 열리는 깊은 경로에도 같은 정책이 있어야 하므로 두 문서를 모두 본다.
for (const path of [base, `${base}a/b/c`]) {
  test(`${path}의 CSP가 허용하지 않은 스크립트·연결·자원을 막는다`, async ({ page }) => {
    const violations = await watchCsp(page);
    // 막히지 않고 나가는 요청이 있으면 잡는다.
    const leaked: string[] = [];
    await page.route('http://blocked.invalid/**', (route) => {
      leaked.push(route.request().url());
      return route.abort();
    });
    await page.goto(path);
    await expect(
      page.getByRole('link', { name: '처음으로' }).or(page.getByRole('heading')),
    ).toBeVisible();

    await page.evaluate(() => {
      const add = <K extends keyof HTMLElementTagNameMap>(
        tag: K,
        set: (element: HTMLElementTagNameMap[K]) => void,
      ) => {
        const element = document.createElement(tag);
        set(element);
        document.body.append(element);
      };
      add('script', (e) => (e.textContent = 'window.__inline = true'));
      add('script', (e) => (e.src = 'http://blocked.invalid/x.js'));
      add('div', (e) => (e.innerHTML = '<img src="data:," onerror="window.__handler = true">'));
      add('img', (e) => (e.src = 'http://blocked.invalid/x.png'));
      add('style', (e) => (e.textContent = 'body{background:url(http://blocked.invalid/css.png)}'));
      add('object', (e) => (e.data = 'http://blocked.invalid/x.swf'));
      add('base', (e) => (e.href = 'http://blocked.invalid/'));
      window.setTimeout('window.__eval = true');
      void fetch('http://blocked.invalid/api').catch(() => {});
      const form = document.createElement('form');
      form.action = 'http://blocked.invalid/form';
      document.body.append(form);
      form.submit();
    });

    for (const expected of [
      'script-src-elem inline',
      'script-src-elem http://blocked.invalid/x.js',
      'script-src-attr inline',
      'img-src http://blocked.invalid/x.png',
      'img-src http://blocked.invalid/css.png',
      // object는 origin까지만 보고한다.
      'object-src http://blocked.invalid',
      'base-uri http://blocked.invalid/',
      'script-src eval',
      'connect-src http://blocked.invalid/api',
      'form-action http://blocked.invalid/form',
    ]) {
      await expect.poll(violations).toContainEqual(expect.stringContaining(expected));
    }
    expect(
      await page.evaluate(() =>
        ['__inline', '__handler', '__eval'].filter((name) => name in window),
      ),
    ).toEqual([]);
    expect(leaked).toEqual([]);
  });
}
