import { Alert, Button, Flex, Form, Input, Spin, Typography } from 'antd';
import { Link, Navigate, useLocation } from 'react-router';
import { env } from '../../shared/env';
import { AuthCard } from './AuthCard';
import { useRestoredAuth } from './AuthContext';
import { errorMessage } from './messages';
import { returnPath } from './returnPath';
import { SubmitButton } from './SubmitButton';
import { useSubmit } from './useSubmit';

const NOTICES = {
  expired: '세션이 끝났습니다. 다시 로그인하세요.',
  'no-membership': '사용할 수 있는 소속이 없습니다. 관리자에게 문의하세요.',
  'logged-out': '로그아웃했습니다.',
};

export function LoginPage() {
  const { session, status, notice } = useRestoredAuth();
  const { state } = useLocation();
  const { submit, pending, error, wait } = useSubmit();

  if (status === 'authenticated') return <Navigate to={returnPath(state)} replace />;

  const disabled = status === 'disabled' || env.apiBaseUrl === '';
  return (
    <AuthCard title="로그인">
      <Flex vertical gap={12}>
        {disabled ? (
          <Alert type="warning" title="이 환경에서는 로그인을 사용할 수 없습니다." />
        ) : status === 'unknown' || status === 'restoring' ? (
          <Flex align="center" gap={8} role="status">
            <Spin />
            <Typography.Text>
              세션 확인 중… 서버가 잠들어 있으면 1분 정도 걸릴 수 있습니다.
            </Typography.Text>
          </Flex>
        ) : (
          <>
            {notice && <Alert type="info" title={NOTICES[notice]} />}
            {status === 'unavailable' && (
              <Alert
                type="warning"
                title="서버에 연결할 수 없습니다."
                action={<Button onClick={() => void session.restore()}>다시 시도</Button>}
              />
            )}
            {error !== null && <Alert type="error" title={errorMessage(error)} role="alert" />}
            <Form
              layout="vertical"
              requiredMark={false}
              onFinish={({ email, password }: { email: string; password: string }) =>
                void submit(() => session.login(email, password))
              }
            >
              <Form.Item
                name="email"
                label="이메일"
                rules={[{ required: true, message: '이메일을 입력하세요.' }]}
              >
                <Input type="email" autoComplete="username" autoFocus maxLength={254} />
              </Form.Item>
              <Form.Item
                name="password"
                label="비밀번호"
                rules={[{ required: true, message: '비밀번호를 입력하세요.' }]}
              >
                <Input.Password autoComplete="current-password" maxLength={128} />
              </Form.Item>
              <SubmitButton label="로그인" pending={pending} wait={wait} />
            </Form>
          </>
        )}
        <Link to="/">처음으로</Link>
      </Flex>
    </AuthCard>
  );
}
