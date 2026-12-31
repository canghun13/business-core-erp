import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { env } from '../../shared/env';
import { StartPage } from './StartPage';

beforeAll(() => {
  // Ant Design이 사용하는 matchMedia는 jsdom에 없다.
  Object.defineProperty(window, 'matchMedia', {
    value: () => ({
      matches: false,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
});

afterEach(cleanup);

function renderWithFetch(fetchImpl: () => Promise<unknown>) {
  globalThis.fetch = jest.fn(fetchImpl) as unknown as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <StartPage />
    </QueryClientProvider>,
  );
}

describe('StartPage', () => {
  it('API가 응답하면 정상을 표시한다', async () => {
    renderWithFetch(async () => ({ ok: true, json: async () => ({ status: 'ok' }) }));
    expect(await screen.findByText('API 정상')).toBeTruthy();
  });

  it('API 주소가 없으면 호출하지 않고 알려 준다', () => {
    const original = env.apiBaseUrl;
    env.apiBaseUrl = '';
    try {
      renderWithFetch(async () => ({ ok: true }));
      expect(screen.getByText('API가 아직 연결되지 않았습니다.')).toBeTruthy();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      env.apiBaseUrl = original;
    }
  });

  it('API에 연결할 수 없으면 다시 시도를 제공한다', async () => {
    renderWithFetch(async () => {
      throw new Error('network');
    });
    expect(await screen.findByText('API에 연결할 수 없습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });
});
