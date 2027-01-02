// 폼 제출의 진행·오류·재시도 대기 상태. 입력한 비밀번호를 조회 캐시에 남기지 않는다.
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../shared/api/client';

export function useSubmit() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [wait, setWait] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function submit(action: () => Promise<void>) {
    if (busy.current || wait > 0) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure);
      setWait(failure instanceof ApiError ? (failure.retryAfter ?? 0) : 0);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return { submit, pending, error, wait };
}
