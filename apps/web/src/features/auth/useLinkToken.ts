// 초대·재설정 링크의 토큰(11의 11절 '화면'). fragment에서 읽고 바로 주소에서 지운다.
// 메모리에만 있으므로 새로고침하면 링크를 다시 열어야 한다.
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

const TOKEN = /^#token=([A-Za-z0-9_-]{43})$/;

export function useLinkToken(): string | null {
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const found = TOKEN.exec(hash)?.[1] ?? null;
  const [token, setToken] = useState(found);
  // 같은 화면에 다른 링크를 붙여 넣은 경우.
  if (found && found !== token) setToken(found);

  useEffect(() => {
    if (hash) void navigate(pathname, { replace: true });
  }, [hash, pathname, navigate]);

  return token;
}
