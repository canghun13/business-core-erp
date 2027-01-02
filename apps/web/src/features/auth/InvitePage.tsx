import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Flex, Form, Input, Spin, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { send } from '../../shared/api/client';
import type { ApiEndpoints } from '../../shared/api/schema';
import { AuthCard } from './AuthCard';
import { errorMessage } from './messages';
import { NewPasswordFields } from './PasswordFields';
import { SubmitButton } from './SubmitButton';
import { useLinkToken } from './useLinkToken';
import { useSubmit } from './useSubmit';

const INSPECT = '/api/v1/auth/invitations/inspect' satisfies keyof ApiEndpoints;
const ACCEPT = '/api/v1/auth/invitations/accept' satisfies keyof ApiEndpoints;

const INVALID = {
  NOT_FOUND: '링크가 올바르지 않거나 만료·사용된 링크입니다.',
};

interface Values {
  displayName?: string;
  password?: string;
  newPassword?: string;
}

export function InvitePage() {
  const token = useLinkToken();
  return (
    <AuthCard title="초대 수락">
      <Flex vertical gap={12}>
        {token ? (
          <Invitation key={token} token={token} />
        ) : (
          <Alert type="warning" title="받은 초대 링크를 다시 열어 주세요." />
        )}
        <Link to="/login">로그인 화면으로</Link>
      </Flex>
    </AuthCard>
  );
}

function Invitation({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const { submit, pending, error, wait } = useSubmit();
  const invitation = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => send('post', INSPECT, { body: { token } }),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
    enabled: !done,
  });

  if (done) {
    return <Alert type="success" title="초대를 수락했습니다. 이메일과 비밀번호로 로그인하세요." />;
  }
  if (invitation.isPending) return <Spin aria-label="초대 확인 중" />;
  if (invitation.isError) {
    return (
      <Alert
        type="error"
        role="alert"
        title={errorMessage(invitation.error, INVALID)}
        action={<Button onClick={() => void invitation.refetch()}>다시 시도</Button>}
      />
    );
  }

  const { tenantName, email, accountExists } = invitation.data;
  const accept = ({ displayName, password, newPassword }: Values) =>
    submit(async () => {
      await send('post', ACCEPT, {
        body: accountExists
          ? { token, password: password! }
          : { token, displayName, password: newPassword! },
      });
      setDone(true);
    });

  return (
    <>
      <Typography.Paragraph style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>
        <strong>{tenantName}</strong>에서 <strong>{email}</strong> 계정을 초대했습니다.
      </Typography.Paragraph>
      {error !== null && <Alert type="error" role="alert" title={errorMessage(error, INVALID)} />}
      <Form layout="vertical" requiredMark={false} onFinish={(values) => void accept(values)}>
        {/* 비밀번호 관리자가 계정을 알 수 있게 둔다. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        {accountExists ? (
          <Form.Item
            name="password"
            label="이 계정의 기존 비밀번호"
            rules={[{ required: true, message: '비밀번호를 입력하세요.' }]}
          >
            <Input.Password autoComplete="current-password" maxLength={128} />
          </Form.Item>
        ) : (
          <>
            <Form.Item
              name="displayName"
              label="표시 이름"
              rules={[{ required: true, whitespace: true, message: '이름을 입력하세요.' }]}
            >
              <Input autoComplete="name" maxLength={100} />
            </Form.Item>
            <NewPasswordFields label="비밀번호" />
          </>
        )}
        <SubmitButton label="초대 수락" pending={pending} wait={wait} />
      </Form>
    </>
  );
}
