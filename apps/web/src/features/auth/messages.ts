// 사용자에게 보여 줄 문구. 계정이 있는지는 구분해 알리지 않는다.
import { ApiError, NetworkError } from '../../shared/api/client';

const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: '이메일 또는 비밀번호가 올바르지 않습니다.',
  LOGIN_THROTTLED: '로그인 시도가 잠시 제한됐습니다.',
  TOO_MANY_REQUESTS: '요청이 많습니다. 잠시 뒤 다시 시도하세요.',
  AUTH_BUSY: '서버가 바쁩니다. 잠시 뒤 다시 시도하세요.',
  DATABASE_UNAVAILABLE: '데이터베이스에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.',
  NO_ACTIVE_MEMBERSHIP: '사용할 수 있는 소속이 없습니다. 관리자에게 문의하세요.',
  SESSION_EXPIRED: '세션이 끝났습니다. 다시 로그인하세요.',
  REFRESH_CONFLICT: '다른 창에서 세션을 갱신하고 있습니다. 다시 시도하세요.',
  CSRF_REJECTED: '허용되지 않은 주소에서 보낸 요청입니다.',
  CURRENT_PASSWORD_MISMATCH: '현재 비밀번호가 올바르지 않습니다.',
  PASSWORD_POLICY: '비밀번호가 정책에 맞지 않습니다.',
  ALREADY_MEMBER: '이미 이 테넌트에 속한 계정입니다.',
  VERSION_CONFLICT: '동시에 처리한 요청이 있습니다. 다시 시도하세요.',
  VALIDATION_FAILED: '입력 값을 확인하세요.',
};

const POLICY: Record<string, string> = {
  TOO_SHORT: '더 긴 비밀번호를 쓰세요(12자 이상).',
  TOO_LONG: '128자 이하로 쓰세요.',
  CONTAINS_IDENTITY: '이메일이나 이름을 넣지 마세요.',
  REPEATED_CHARACTER: '같은 글자만 반복하지 마세요.',
  COMMON: '흔히 쓰는 비밀번호입니다.',
};

export function errorMessage(error: unknown, overrides: Record<string, string> = {}): string {
  if (error instanceof NetworkError) {
    return '서버에 연결할 수 없습니다. 서버가 잠들어 있으면 1분 정도 뒤에 다시 시도하세요.';
  }
  if (!(error instanceof ApiError)) return '처리하지 못했습니다.';
  const message =
    overrides[error.code] ?? MESSAGES[error.code] ?? `처리하지 못했습니다(${error.status}).`;
  const details =
    error.code === 'PASSWORD_POLICY'
      ? error.errors.map(({ code }) => POLICY[code] ?? code).join(' ')
      : '';
  return details ? `${message} ${details}` : message;
}
