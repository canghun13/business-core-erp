import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Flex, Form, Input, Spin, Tag, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../shared/api/client';
import type { ApiEndpoints } from '../../shared/api/schema';
import { useAuth } from '../auth/AuthContext';
import { errorMessage } from '../auth/messages';
import { NewPasswordFields } from '../auth/PasswordFields';
import { SubmitButton } from '../auth/SubmitButton';
import { useSubmit } from '../auth/useSubmit';

const ME = '/api/v1/auth/me' satisfies keyof ApiEndpoints;
const CHANGE = '/api/v1/auth/password/change' satisfies keyof ApiEndpoints;

export function AccountPage() {
  return (
    <Flex vertical gap={16} style={{ maxWidth: 720, marginInline: 'auto' }}>
      <Profile />
      <PasswordChange />
    </Flex>
  );
}

const tags = (values: string[]) =>
  values.length ? values.map((value) => <Tag key={value}>{value}</Tag>) : '없음';

function Profile() {
  const { session, user, tenantId } = useAuth();
  const me = useQuery({
    queryKey: ['me', user?.id, tenantId],
    queryFn: () => session.call('get', ME),
    // 거절은 다시 보내도 같다.
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });

  return (
    <Card
      title="내 정보"
      extra={
        <Button loading={me.isFetching} onClick={() => void me.refetch()}>
          새로고침
        </Button>
      }
    >
      {me.isPending ? (
        <Spin aria-label="내 정보 불러오는 중" />
      ) : me.isError ? (
        <Alert type="error" role="alert" title={errorMessage(me.error)} />
      ) : (
        <Descriptions
          column={1}
          layout="vertical"
          items={[
            { key: 'name', label: '이름', children: me.data.user.displayName },
            { key: 'tenant', label: '테넌트', children: me.data.tenant?.name ?? '없음' },
            {
              key: 'companies',
              label: '접근 가능 기업',
              children: tags(me.data.companies.map((company) => company.name)),
            },
            {
              key: 'permissions',
              label: '테넌트 권한',
              children: <div>{tags(me.data.permissions.tenant)}</div>,
            },
          ]}
        />
      )}
    </Card>
  );
}

function PasswordChange() {
  const { session } = useAuth();
  const [form] = Form.useForm<{ currentPassword: string; newPassword: string }>();
  const [done, setDone] = useState(false);
  const { submit, pending, error, wait } = useSubmit();

  const change = ({ currentPassword, newPassword }: Record<string, string>) =>
    submit(async () => {
      setDone(false);
      await session.call('post', CHANGE, {
        body: { currentPassword: currentPassword!, newPassword: newPassword! },
      });
      form.resetFields();
      setDone(true);
    });

  return (
    <Card title="비밀번호 변경">
      <Flex vertical gap={12}>
        <Typography.Text type="secondary">
          바꾸면 이 창을 제외한 다른 로그인은 모두 끝납니다.
        </Typography.Text>
        {done && <Alert type="success" title="비밀번호를 바꿨습니다." />}
        {error !== null && <Alert type="error" role="alert" title={errorMessage(error)} />}
        <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void change(v)}>
          <Form.Item
            name="currentPassword"
            label="현재 비밀번호"
            rules={[{ required: true, message: '현재 비밀번호를 입력하세요.' }]}
          >
            <Input.Password autoComplete="current-password" maxLength={128} />
          </Form.Item>
          <NewPasswordFields />
          <SubmitButton label="비밀번호 변경" pending={pending} wait={wait} />
        </Form>
      </Flex>
    </Card>
  );
}
