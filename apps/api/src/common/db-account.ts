/** TiDB Cloud의 계정 이름은 `<접두어>.<이름>`이다. 업무 실행은 erp_dev만 쓴다. */
export function isBusinessAccount(databaseUrl: string): boolean {
  try {
    return decodeURIComponent(new URL(databaseUrl).username).split('.').pop() === 'erp_dev';
  } catch {
    // Node의 Invalid URL 오류는 원문을 담는다.
    return false;
  }
}
