import { Form, Input } from 'antd';

// 최종 판정은 서버가 한다(테넌트가 더 긴 길이를 요구할 수 있다).
export function NewPasswordFields({ label = '새 비밀번호' }: { label?: string }) {
  return (
    <>
      <Form.Item
        name="newPassword"
        label={label}
        extra="12자 이상. 이메일·이름을 넣지 않습니다."
        rules={[
          { required: true, message: '비밀번호를 입력하세요.' },
          { min: 12, message: '12자 이상이어야 합니다.' },
          { max: 128, message: '128자 이하여야 합니다.' },
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Form.Item
        name="confirm"
        label={`${label} 확인`}
        dependencies={['newPassword']}
        rules={[
          { required: true, message: '한 번 더 입력하세요.' },
          ({ getFieldValue }) => ({
            validator: (_, value) =>
              !value || value === getFieldValue('newPassword')
                ? Promise.resolve()
                : Promise.reject(new Error('두 입력이 다릅니다.')),
          }),
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
    </>
  );
}
