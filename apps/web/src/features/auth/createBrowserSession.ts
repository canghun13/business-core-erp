import { waitForLiveness } from '../../shared/api/health';
import { createAuthSession } from './session';

const NAME = 'erp-auth';

/** 브라우저의 잠금과 채널을 쓰는 세션. 지원하지 않으면 이 탭 안에서만 직렬화한다. */
export function createBrowserSession(onReset: () => void) {
  let tail: Promise<unknown> = Promise.resolve();
  const inTab = <T>(task: () => Promise<T>) => {
    const run = tail.then(task, task);
    tail = run.catch(() => {});
    return run;
  };
  return createAuthSession({
    onReset,
    wake: () => waitForLiveness(),
    lock: <T>(task: () => Promise<T>) =>
      'locks' in navigator ? (navigator.locks.request(NAME, task) as Promise<T>) : inTab(task),
    channel: typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME),
  });
}
