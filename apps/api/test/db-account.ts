// DB 통합 테스트는 업무 계정(erp_dev)으로만 실행한다. root 등 다른 계정은 접속 전에 거부한다.
// 메시지에 접속 문자열이나 계정 접두어를 담지 않는다.
import { isBusinessAccount } from '../src/common/db-account.js';

export function assertDevAccount(databaseUrl: string): void {
  if (!isBusinessAccount(databaseUrl)) {
    throw new Error('test:db는 erp_dev 계정으로만 실행합니다. 접속하지 않았습니다.');
  }
}
