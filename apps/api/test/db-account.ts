// DB 통합 테스트는 업무 계정(erp_dev)으로만 실행한다. root 등 다른 계정은 접속 전에 거부한다.
// 메시지에 접속 문자열이나 계정 접두어를 담지 않는다.
export function assertDevAccount(databaseUrl: string): void {
  let account = '';
  try {
    // TiDB Cloud의 계정 이름은 `<접두어>.<이름>`이다.
    account = decodeURIComponent(new URL(databaseUrl).username).split('.').pop() ?? '';
  } catch {
    // Node의 Invalid URL 오류는 원문을 담는다. 아래의 고정 메시지만 낸다.
  }
  if (account !== 'erp_dev') {
    throw new Error('test:db는 erp_dev 계정으로만 실행합니다. 접속하지 않았습니다.');
  }
}
