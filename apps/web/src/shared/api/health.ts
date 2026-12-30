import { env } from '../env';

export async function fetchLiveness(signal?: AbortSignal): Promise<{ status: 'ok' }> {
  const response = await fetch(`${env.apiBaseUrl}/health/live`, { signal });
  if (!response.ok) throw new Error(`health check failed: ${response.status}`);
  return (await response.json()) as { status: 'ok' };
}
