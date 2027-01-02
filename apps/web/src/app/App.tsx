import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import koKR from 'antd/locale/ko_KR';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../features/auth/AuthContext';
import { createBrowserSession } from '../features/auth/createBrowserSession';
import { env } from '../shared/env';
import { routes } from './routes';

// 무료 자원 보호: 자동 재조회를 줄이고 폴링하지 않는다.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } },
});

// 로그아웃·테넌트 전환 때 조회해 둔 값을 모두 버린다.
const session = createBrowserSession(() => queryClient.clear());

const router = createBrowserRouter(routes, { basename: env.basePath });

export function App() {
  return (
    <ConfigProvider locale={koKR}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider session={session}>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </ConfigProvider>
  );
}
