import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import koKR from 'antd/locale/ko_KR';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { env } from '../shared/env';
import { routes } from './routes';

// 무료 자원 보호: 자동 재조회를 줄이고 폴링하지 않는다.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } },
});

const router = createBrowserRouter(routes, { basename: env.basePath });

export function App() {
  return (
    <ConfigProvider locale={koKR}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ConfigProvider>
  );
}
