import { Result } from 'antd';
import { Link, type RouteObject } from 'react-router';
import { StartPage } from '../features/start/StartPage';
import { V4ProbePage } from '../v4-probe/V4ProbePage';

export const routes: RouteObject[] = [
  { path: '/', element: <StartPage /> },
  // 임시(V4 검증).
  { path: '/v4-probe', element: <V4ProbePage /> },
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
