import { env } from '../env';
import type { ApiEndpoints } from './schema';

// 서버에 없는 경로면 타입 검사가 실패한다.
const LIVE = '/health/live' satisfies keyof ApiEndpoints;

type Liveness = ApiEndpoints[typeof LIVE]['get']['response'];

export async function fetchLiveness(signal?: AbortSignal): Promise<Liveness> {
  const response = await fetch(`${env.apiBaseUrl}${LIVE}`, { signal });
  if (!response.ok) throw new Error(`health check failed: ${response.status}`);
  return (await response.json()) as Liveness;
}
