import { env } from '../env';
import type { ApiEndpoints } from './schema';

// 서버에 없는 경로면 타입 검사가 실패한다.
const LIVE = '/health/live' satisfies keyof ApiEndpoints;

type Liveness = ApiEndpoints[typeof LIVE]['get']['response'];

// 절전 해제를 기다리는 값이며 성능 목표가 아니다. 근거는 docs/architecture/09-operations.md '절전 해제 중의 web 연결'.
// 호스팅 문서의 '약 1분'에 여유를 둔 전체 상한이다.
const WAKE_LIMIT_MS = 120_000;
// 호스팅이 깨어날 때까지 요청을 붙잡을 수 있어 한 번의 시도는 1분까지 기다린다.
const ATTEMPT_LIMIT_MS = 60_000;
const FIRST_DELAY_MS = 2_000;
const MAX_DELAY_MS = 10_000;

// 앞단이 서버를 깨우는 동안에도 낼 수 있는 상태다. 그 밖의 오류 상태는 기다려도 낫지 않는다.
const TRANSIENT_STATUS = [429, 502, 503, 504];

class PermanentFailure extends Error {}

async function attempt(limitMs: number, signal?: AbortSignal): Promise<Liveness> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, limitMs);
  signal?.addEventListener('abort', abort);
  try {
    const response = await fetch(`${env.apiBaseUrl}${LIVE}`, { signal: controller.signal });
    if (!response.ok) {
      const Failure = TRANSIENT_STATUS.includes(response.status) ? Error : PermanentFailure;
      throw new Failure(`health check failed: ${response.status}`);
    }
    // 대기 화면처럼 200이어도 API의 응답이 아닐 수 있다.
    const body = (await response.json()) as Liveness;
    if (body.status !== 'ok') throw new Error('unexpected health response');
    return body;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/**
 * 서버가 응답할 때까지 간격을 늘리며 차례로 다시 시도한다.
 * 브라우저는 절전 해제 중의 응답(CORS 헤더 없음)과 실제 장애를 구분하지 못하므로,
 * 상한까지 낫지 않으면 장애로 본다.
 */
export async function waitForLiveness(signal?: AbortSignal): Promise<Liveness> {
  const deadline = Date.now() + WAKE_LIMIT_MS;
  let delay = FIRST_DELAY_MS;
  for (;;) {
    try {
      return await attempt(Math.min(ATTEMPT_LIMIT_MS, deadline - Date.now()), signal);
    } catch (error) {
      const giveUp = error instanceof PermanentFailure || Date.now() + delay >= deadline;
      if (signal?.aborted || giveUp) throw error;
    }
    await sleep(delay, signal);
    delay = Math.min(delay * 2, MAX_DELAY_MS);
  }
}
