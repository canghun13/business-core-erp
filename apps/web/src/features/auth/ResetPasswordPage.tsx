import { Alert, Flex, Form } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { send } from '../../shared/api/client';
import type { ApiEndpoints } from '../../shared/api/schema';
import { AuthCard } from './AuthCard';
import { useAuth } from './AuthContext';
import { errorMessage } from './messages';
import { NewPasswordFields } from './PasswordFields';
import { SubmitButton } from './SubmitButton';
import { useLinkToken } from './useLinkToken';
import { useSubmit } from './useSubmit';

const COMPLETE = '/api/v1/auth/password-reset/complete' satisfies keyof ApiEndpoints;

export function ResetPasswordPage() {
  const token = useLinkToken();
  return (
    <AuthCard title="비밀번호 재설정">
      <Flex vertical gap={12}>
        {token ? (
          <ResetForm key={token} token={token} />
        ) : (
          <Alert type="warning" title="받은 재설정 링크를 다시 열어 주세요." />
        )}
        <Link to="/login">로그인 화면으로</Link>
      </Flex>
    </AuthCard>
  );
}

function ResetForm({ token }: { token: string }) {
  const { session, status } = useAuth();
  const [done, setDone] = useState(false);
  const { submit, pending, error, wait } = useSubmit();

  if (done) {
    return (
      <Alert
        type="success"
        title="비밀번호를 바꿨습니다. 기존 로그인은 모두 끝났습니다. 새 비밀번호로 로그인하세요."
      />
    );
  }

  const reset = ({ newPassword }: { newPassword: string }) =>
    submit(async () => {
      await send('post', COMPLETE, { body: { token, newPassword } });
      setDone(true);
      // 이 브라우저의 세션이 그 계정의 것이면 갱신이 끝난 세션을 알려 준다.
      if (status === 'authenticated') await session.refresh().catch(() => {});
    });

  return (
    <>
      {error !== null && (
        <Alert
          type="error"
          role="alert"
          title={errorMessage(error, {
            NOT_FOUND:
              '링크가 올바르지 않거나 만료·사용된 링크입니다. 방금 바꿨다면 새 비밀번호로 로그인해 보세요.',
          })}
        />
      )}
      <Form layout="vertical" requiredMark={false} onFinish={(values) => void reset(values)}>
        <NewPasswordFields />
        <SubmitButton label="비밀번호 바꾸기" pending={pending} wait={wait} />
      </Form>
    </>
  );
}
