import { expect, test } from '@playwright/test';

test('시작 화면이 API 상태를 표시한다', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Business Core ERP' })).toBeVisible();
  await expect(page.getByText('API 정상')).toBeVisible();
});

test('없는 경로는 안내 화면을 표시한다', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByText('페이지를 찾을 수 없습니다.')).toBeVisible();
});
