import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { waitForLiveness } from './health';

const ok = { ok: true, status: 200, json: async () => ({ status: 'ok' }) };
const status = (code: number) => ({ ok: false, status: code });

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<unknown>;

function useFetch(impl: Fetch) {
  const mock = jest.fn(impl);
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

/** 중단될 때까지 응답하지 않는 요청. */
const hang: Fetch = (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  });

/** 결과를 기다리지 않고 나중에 확인할 수 있게 담는다. */
function start(signal?: AbortSignal) {
  const result: { value?: unknown; error?: unknown } = {};
  void waitForLiveness(signal).then(
    (value) => (result.value = value),
    (error: unknown) => (result.error = error),
  );
  return result;
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('waitForLiveness', () => {
  it('네트워크 오류, 503, 429, API가 아닌 200 뒤에 준비되면 성공한다', async () => {
    const replies = [
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => status(503),
      async () => status(429),
      async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('html');
        },
      }),
      async () => ok,
    ];
    const mock = useFetch(() => replies.shift()!());
    const result = start();
    await jest.advanceTimersByTimeAsync(2_000 + 4_000 + 8_000 + 10_000);
    expect(result.value).toEqual({ status: 'ok' });
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it('기다려도 낫지 않는 상태는 다시 시도하지 않는다', async () => {
    const mock = useFetch(async () => status(404));
    const result = start();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(result.error).toBeInstanceOf(Error);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('계속 실패하면 상한 안에서 멈추고 더 요청하지 않는다', async () => {
    const mock = useFetch(async () => status(503));
    const result = start();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(result.error).toBeInstanceOf(Error);
    const calls = mock.mock.calls.length;
    // 2+4+8초 뒤 10초 간격
    expect(calls).toBe(14);
    await jest.advanceTimersByTimeAsync(600_000);
    expect(mock).toHaveBeenCalledTimes(calls);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('응답 없는 요청은 1분에 끊고, 겹치지 않게 다시 보낸다', async () => {
    const mock = useFetch(hang);
    const result = start();
    await jest.advanceTimersByTimeAsync(59_999);
    expect(mock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(2_001);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock.mock.calls[0]![1].signal.aborted).toBe(true);
    await jest.advanceTimersByTimeAsync(58_000);
    expect(result.error).toBeInstanceOf(Error);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    ['요청 중', hang],
    ['다음 시도를 기다리는 중', (async () => status(503)) as Fetch],
  ])('%s에 취소하면 바로 끝낸다', async (_name, impl) => {
    const mock = useFetch(impl);
    const controller = new AbortController();
    const result = start(controller.signal);
    await jest.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await jest.advanceTimersByTimeAsync(0);
    expect(result.error).toBeInstanceOf(Error);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
