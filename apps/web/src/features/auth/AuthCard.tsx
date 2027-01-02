import { Card, Flex, Typography } from 'antd';
import type { ReactNode } from 'react';

/** 로그인 전 화면의 공통 틀. 좁은 화면에서 가로로 넘치지 않는다. */
export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Flex justify="center" style={{ padding: 16 }}>
      <Card style={{ width: '100%', maxWidth: 420 }}>
        <Typography.Title level={1} style={{ fontSize: 22 }}>
          {title}
        </Typography.Title>
        {children}
      </Card>
    </Flex>
  );
}
