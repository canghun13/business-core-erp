import { expect, test } from '@playwright/test';
import { expectStyled, watchCsp } from '../csp.js';

test('시작 화면이 CSP 위반 없이 API 상태를 표시한다', async ({ page }) => {
  const violations = await watchCsp(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Business Core ERP' })).toBeVisible();
  await expect(page.getByText('API 정상')).toBeVisible();
  await expectStyled(page);
  expect(await violations()).toEqual([]);
});

test('없는 경로는 안내 화면을 표시한다', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByText('페이지를 찾을 수 없습니다.')).toBeVisible();
});

const waking = 'API 확인 중… 서버가 잠들어 있으면 1분 정도 걸릴 수 있습니다.';
const unreachable = 'API에 연결할 수 없습니다.';
const live = 'http://localhost:3000/health/live';

// 절전 해제 중인 호스팅 앞단을 흉내 낸다. CORS 헤더가 없어 브라우저는 네트워크 오류로 본다.
const wakingResponse = { status: 503, contentType: 'text/html', body: '<html>waking</html>' };

test('서버가 깨어나는 동안 안내를 유지하고, 준비되면 정상 연결한다', async ({ page }) => {
  let requests = 0;
  await page.route(live, (route) => {
    requests += 1;
    return requests <= 3 ? route.fulfill(wakingResponse) : route.continue();
  });
  await page.goto('/');
  await expect(page.getByText(waking)).toBeVisible();
  await expect(page.getByText('API 정상')).toBeVisible({ timeout: 25_000 });
  expect(requests).toBe(4);
});

test('계속 실패하면 정해진 시간 뒤에 멈추고, 다시 시도로 복구한다', async ({ page }) => {
  const violations = await watchCsp(page);
  await page.clock.install();
  let up = false;
  let requests = 0;
  await page.route(live, (route) => {
    requests += 1;
    return up ? route.continue() : route.abort('connectionrefused');
  });
  await page.goto('/');
  await expect(page.getByText(waking)).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.clock.runFor(10_000);
        return page.getByText(unreachable).isVisible();
      },
      { intervals: [200], timeout: 30_000 },
    )
    .toBe(true);

  const stopped = requests;
  expect(stopped).toBeGreaterThan(2);
  await page.clock.runFor(10 * 60_000);
  expect(requests).toBe(stopped);

  up = true;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.getByText('API 정상')).toBeVisible();
  expect(requests).toBe(stopped + 1);
  // 버튼의 클릭 효과까지 실행한 뒤에도 위반이 없다.
  expect(await violations()).toEqual([]);
});
