// 핸들러의 접근 선언과 요청 주체(11의 6절). 선언이 없는 핸들러는 인증 가드가 거부한다.
import { SetMetadata } from '@nestjs/common';

export const ACCESS_DECLARATION = 'erp:access';

export type AccessDeclaration =
  { kind: 'public' } | { kind: 'authenticated' } | { kind: 'permission'; permission: string };

const declare = (declaration: AccessDeclaration) => SetMetadata(ACCESS_DECLARATION, declaration);

export const Public = () => declare({ kind: 'public' });
export const Authenticated = () => declare({ kind: 'authenticated' });
export const RequirePermission = (permission: string) =>
  declare({ kind: 'permission', permission });

/** 토큰에서 얻은 테넌트. repository 호출에 넘긴다. */
export interface TenantScope {
  tenantId: string;
}

/** 인증 가드가 DB 상태를 확인한 뒤 채운다. */
export interface Principal {
  userId: string;
  sessionId: string;
  displayName: string;
  kind: 'NORMAL' | 'DEMO';
  /** 토큰에 tid가 없으면 null. */
  tenant: { id: string; name: string; membershipId: string } | null;
}

export interface AuthenticatedRequest {
  headers: Record<string, string | undefined>;
  params?: Record<string, string | undefined>;
  principal?: Principal;
}
