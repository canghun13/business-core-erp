import { Result, Spin } from 'antd';
import { lazy, Suspense, type ComponentType } from 'react';
import { Link, type RouteObject } from 'react-router';
import { StartPage } from '../features/start/StartPage';

/** 인증 화면은 시작 화면의 번들에 넣지 않는다. */
function later(load: () => Promise<ComponentType>) {
  const Page = lazy(async () => ({ default: await load() }));
  return (
    <Suspense fallback={<Spin style={{ display: 'block', margin: 48 }} />}>
      <Page />
    </Suspense>
  );
}

export const routes: RouteObject[] = [
  { path: '/', element: <StartPage /> },
  {
    path: '/login',
    element: later(async () => (await import('../features/auth/LoginPage')).LoginPage),
  },
  {
    path: '/invite',
    element: later(async () => (await import('../features/auth/InvitePage')).InvitePage),
  },
  {
    path: '/reset-password',
    element: later(
      async () => (await import('../features/auth/ResetPasswordPage')).ResetPasswordPage,
    ),
  },
  {
    element: later(async () => (await import('../features/auth/RequireSession')).RequireSession),
    children: [
      {
        path: '/select-tenant',
        element: later(
          async () => (await import('../features/auth/SelectTenantPage')).SelectTenantPage,
        ),
      },
      {
        path: '/account',
        element: later(async () => (await import('../features/account/AccountPage')).AccountPage),
      },
    ],
  },
  {
    path: '*',
    element: (
      <Result
        status="404"
        title="페이지를 찾을 수 없습니다."
        extra={<Link to="/">처음으로</Link>}
      />
    ),
  },
];
