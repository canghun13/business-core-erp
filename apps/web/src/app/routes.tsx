import { Result } from 'antd';
import { Link, type RouteObject } from 'react-router';
import { StartPage } from '../features/start/StartPage';

export const routes: RouteObject[] = [
  { path: '/', element: <StartPage /> },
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
