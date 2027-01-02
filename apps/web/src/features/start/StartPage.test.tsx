import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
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
      <MemoryRouter>
        <StartPage />
      </MemoryRouter>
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

  it('일시적 실패 중에는 안내를 유지하고 오류를 표시하지 않는다', async () => {
    renderWithFetch(async () => {
      throw new TypeError('network');
    });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.getByText(/API 확인 중/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
  });

  it('기다려도 낫지 않는 실패는 다시 시도를 제공한다', async () => {
    renderWithFetch(async () => ({ ok: false, status: 500 }));
    expect(await screen.findByText('API에 연결할 수 없습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });
});
