import { DEFAULT_API_BASE_URL } from './csp';

export const env = {
  // 빈 문자열은 'API 없음'이다. 값을 아예 정하지 않으면 로컬 API를 쓴다.
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL) as string,
  basePath: import.meta.env.BASE_URL,
};
