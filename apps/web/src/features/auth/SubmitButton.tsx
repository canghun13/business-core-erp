import { Button } from 'antd';

export function SubmitButton({
  label,
  pending,
  wait,
}: {
  label: string;
  pending: boolean;
  wait: number;
}) {
  return (
    <Button type="primary" htmlType="submit" block loading={pending} disabled={wait > 0}>
      {wait > 0 ? `${wait}초 뒤 다시 시도` : label}
    </Button>
  );
}
