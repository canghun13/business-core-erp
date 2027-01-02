// 보호 화면. 세션을 확인하기 전에는 내용을 그리지 않는다(11의 11절).
import { Alert, Button, Flex, Result, Select, Spin, Typography } from 'antd';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useRestoredAuth } from './AuthContext';
import { errorMessage } from './messages';
import { useSubmit } from './useSubmit';

export function RequireSession() {
  const auth = useRestoredAuth();
  const { session, status, notice, tenantId, memberships } = auth;
  const { pathname } = useLocation();

  if (status === 'unknown' || status === 'restoring') {
    return (
      <Flex vertical align="center" gap={12} style={{ padding: 48 }} role="status">
        <Spin />
        <Typography.Text>
          세션 확인 중… 서버가 잠들어 있으면 1분 정도 걸릴 수 있습니다.
        </Typography.Text>
      </Flex>
    );
  }
  if (status === 'unavailable') {
    return (
      <Result
        status="warning"
        title="서버에 연결할 수 없습니다."
        extra={<Button onClick={() => void session.restore()}>다시 시도</Button>}
      />
    );
  }
  if (status !== 'authenticated') {
    // 로그아웃 뒤에는 보던 화면으로 되돌리지 않는다.
    const from = notice === 'logged-out' ? undefined : pathname;
    return <Navigate to="/login" replace state={{ from }} />;
  }
  if (!tenantId && memberships.length > 1 && pathname !== '/select-tenant') {
    return <Navigate to="/select-tenant" replace state={{ from: pathname }} />;
  }
  return <Layout />;
}

function Layout() {
  const { session, user, tenantId, memberships, persistent } = useRestoredAuth();
  const navigate = useNavigate();
  const logout = useSubmit();
  const switching = useSubmit();
  const failure = logout.error ?? switching.error;

  return (
    <Flex vertical>
      <Flex
        component="header"
        wrap
        gap={12}
        align="center"
        justify="space-between"
        style={{ padding: 16 }}
      >
        <Link to="/account">Business Core ERP</Link>
        <Flex wrap gap={12} align="center">
          <Typography.Text ellipsis style={{ maxWidth: 160 }}>
            {user?.displayName}
          </Typography.Text>
          {tenantId && memberships.length > 1 && (
            <Select
              aria-label="테넌트 전환"
              style={{ width: 180 }}
              value={tenantId}
              loading={switching.pending}
              options={memberships.map((m) => ({ value: m.tenantId, label: m.tenantName }))}
              onChange={(next) =>
                void switching.submit(async () => {
                  await session.switchTenant(next);
                  await navigate('/account');
                })
              }
            />
          )}
          <Button loading={logout.pending} onClick={() => void logout.submit(session.logout)}>
            로그아웃
          </Button>
        </Flex>
      </Flex>
      <Flex vertical gap={12} style={{ padding: '0 16px 16px' }}>
        {!persistent && (
          <Alert
            type="warning"
            title="브라우저가 로그인 쿠키를 저장하지 않습니다. 10분 뒤나 새로고침하면 다시 로그인해야 합니다. 쿠키 차단 설정을 확인하세요."
          />
        )}
        {failure !== null && <Alert type="error" role="alert" title={errorMessage(failure)} />}
        <main>
          <Outlet />
        </main>
      </Flex>
    </Flex>
  );
}
