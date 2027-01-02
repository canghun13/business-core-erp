/** 인증 이벤트에 남기는 실행 환경 이름. */
export const AUTH_ENVIRONMENT_NAME = Symbol('AUTH_ENVIRONMENT_NAME');

/** 초대 발급자인 플랫폼 관리자의 확인. platform 모듈의 구현을 앱에서 연결한다. */
export const INVITATION_ISSUERS = Symbol('INVITATION_ISSUERS');
export interface InvitationIssuers {
  isActive(platformAdminId: string): Promise<boolean>;
}
