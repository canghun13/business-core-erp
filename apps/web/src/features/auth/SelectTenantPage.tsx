import { Alert, Button, Flex } from 'antd';
import { Navigate, useLocation } from 'react-router';
import { AuthCard } from './AuthCard';
import { useAuth } from './AuthContext';
import { errorMessage } from './messages';
import { returnPath } from './returnPath';
import { useSubmit } from './useSubmit';

export function SelectTenantPage() {
  const { session, tenantId, memberships } = useAuth();
  const { state } = useLocation();
  const { submit, pending, error } = useSubmit();

  if (tenantId) return <Navigate to={returnPath(state)} replace />;

  return (
    <AuthCard title="테넌트 선택">
      <Flex vertical gap={12}>
        {error !== null && <Alert type="error" role="alert" title={errorMessage(error)} />}
        {memberships.map((membership) => (
          <Button
            key={membership.tenantId}
            block
            disabled={pending}
            onClick={() => void submit(() => session.switchTenant(membership.tenantId))}
          >
            {membership.tenantName}
          </Button>
        ))}
      </Flex>
    </AuthCard>
  );
}
