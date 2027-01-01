// 빌드한 HTML에 넣는 Content-Security-Policy. 근거는 docs/architecture/04-security-and-access.md 8절.
// GitHub Pages는 응답 헤더를 설정할 수 없어 <meta>로 넣는다. meta에서 무시되는 지시어
// (frame-ancestors, sandbox, report-uri)는 적지 않는다.

/** VITE_API_BASE_URL을 정하지 않았을 때 쓰는 로컬 API. */
export const DEFAULT_API_BASE_URL = 'http://localhost:3000';

/** connect-src에 더할 API origin. 빈 값(API 없음)과 상대 경로(같은 origin)는 더하지 않는다. */
function apiOrigin(apiBaseUrl: string): string[] {
  if (!/^https?:\/\//i.test(apiBaseUrl)) return [];
  return [new URL(apiBaseUrl).origin];
}

export function buildCsp(apiBaseUrl: string = DEFAULT_API_BASE_URL): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'none'"],
    'script-src': ["'self'"],
    // Ant Design이 실행 중에 <style>을 넣는다. 정적 호스팅에서는 요청별 nonce를 만들 수 없다.
    'style-src': ["'self'", "'unsafe-inline'"],
    // Vite는 작은 자산을 data: URL로 넣는다.
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...apiOrigin(apiBaseUrl)],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    // 화면의 입력은 스크립트가 fetch로 보낸다. 브라우저의 폼 전송은 쓰지 않는다.
    'form-action': ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}
