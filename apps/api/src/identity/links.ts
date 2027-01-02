// 초대·재설정 링크의 공통 값(11의 3절). 원문은 한 번만 전달하고 DB에는 해시만 둔다.
import { randomBytes } from 'node:crypto';

export const INVITATION_HOURS = 72;
export const RESET_MINUTES = 30;

export const generateLinkToken = () => randomBytes(32).toString('base64url');
/** web의 경로. 토큰은 fragment라서 web 호스트의 요청 로그에 남지 않는다. */
export const linkPath = (kind: 'invite' | 'reset-password', token: string) =>
  `${kind}#token=${token}`;
/** 붙여 넣은 링크나 토큰에서 토큰만 꺼낸다. 형식이 다르면 undefined. */
export const tokenFromLink = (value: string) =>
  /^(?:.*#token=)?([A-Za-z0-9_-]{43})$/.exec(value.trim())?.[1];
