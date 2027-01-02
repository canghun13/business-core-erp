/** 로그인 뒤 이동할 곳. 앱 안의 경로만 허용한다. */
export function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && /^\/(?![/\\])/.test(from) && from !== '/login'
    ? from
    : '/account';
}
