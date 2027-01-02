// 권한 코드와 기본 역할 템플릿(11의 6절). 권한은 테이블이 아니라 코드 상수다.
export const PERMISSIONS = [
  'identity.member:read',
  'identity.member:invite',
  'identity.member:deactivate',
  'identity.member:reset-password',
  'access.role:read',
  'access.role:manage',
  'access.role:assign',
  'tenancy.company:read',
  'tenancy.company:manage',
  'tenancy.setting:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_TEMPLATES = {
  TENANT_ADMIN: { code: 'tenant-admin', name: '테넌트 관리자', permissions: PERMISSIONS },
  COMPANY_ADMIN: {
    code: 'company-admin',
    name: '기업 관리자',
    permissions: [
      'identity.member:read',
      'identity.member:invite',
      'access.role:read',
      'access.role:assign',
      'tenancy.company:read',
    ],
  },
  USER: { code: 'user', name: '사용자', permissions: ['tenancy.company:read'] },
} as const satisfies Record<
  string,
  { code: string; name: string; permissions: readonly Permission[] }
>;

export type RoleTemplate = keyof typeof ROLE_TEMPLATES;
