import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Flex, Typography } from 'antd';
import { Link } from 'react-router';
import { waitForLiveness } from '../../shared/api/health';
import { env } from '../../shared/env';

export function StartPage() {
  const health = useQuery({
    queryKey: ['health', 'live'],
    queryFn: ({ signal }) => waitForLiveness(signal),
    // 재시도는 waitForLiveness가 상한을 두고 한다. 오프라인으로 보여도 시도해 결과를 표시한다.
    retry: false,
    networkMode: 'always',
    enabled: env.apiBaseUrl !== '',
  });

  return (
    <Flex justify="center" style={{ padding: 24 }}>
      <Card style={{ width: '100%', maxWidth: 560 }}>
        <Typography.Title level={1} style={{ fontSize: 24 }}>
          Business Core ERP
        </Typography.Title>
        <Typography.Paragraph>
          개발 기반 화면입니다. 업무 기능은 아직 없습니다. 실제 개인정보나 영업정보를 입력하지
          마세요.
        </Typography.Paragraph>
        {env.apiBaseUrl === '' ? (
          <Alert type="warning" title="API가 아직 연결되지 않았습니다." />
        ) : health.isFetching ? (
          <Alert type="info" title="API 확인 중… 서버가 잠들어 있으면 1분 정도 걸릴 수 있습니다." />
        ) : health.isError ? (
          <Alert
            type="error"
            title="API에 연결할 수 없습니다."
            action={
              <Button onClick={() => void health.refetch({ cancelRefetch: false })}>
                다시 시도
              </Button>
            }
          />
        ) : (
          <Alert type="success" title="API 정상" />
        )}
        <Typography.Paragraph style={{ marginTop: 16, marginBottom: 0 }}>
          <Link to="/login">로그인</Link>
        </Typography.Paragraph>
      </Card>
    </Flex>
  );
}
