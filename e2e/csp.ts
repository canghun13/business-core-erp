import { expect, type Page } from '@playwright/test';

declare global {
  interface Window {
    __cspViolations: string[];
  }
}

/** 페이지를 열기 전에 호출한다. 돌려주는 함수는 그때까지의 CSP 위반을 읽는다. */
export async function watchCsp(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  return () => page.evaluate(() => window.__cspViolations);
}

/** 빌드 결과의 meta가 적용돼 있고 Ant Design의 스타일이 막히지 않았는지 확인한다. */
export async function expectStyled(page: Page) {
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await expect(page.locator('.ant-card')).toHaveCSS('border-top-width', '1px');
}
