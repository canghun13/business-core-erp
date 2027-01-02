import { createContext, use, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { AuthSession } from './session';

const AuthContext = createContext<AuthSession | null>(null);

export function AuthProvider({ session, children }: { session: AuthSession; children: ReactNode }) {
  return <AuthContext value={session}>{children}</AuthContext>;
}

export function useAuth() {
  const session = use(AuthContext);
  if (!session) throw new Error('AuthProvider가 없습니다.');
  const state = useSyncExternalStore(session.subscribe, session.getState);
  return { session, ...state };
}

/** 세션이 필요한 화면에서 처음 한 번 되살린다. */
export function useRestoredAuth() {
  const auth = useAuth();
  const { session } = auth;
  useEffect(() => {
    void session.restore();
  }, [session]);
  return auth;
}
