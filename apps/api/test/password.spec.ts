import { describe, expect, it, jest } from '@jest/globals';
import { createLoginThrottle } from '../src/common/auth/login-throttle.js';
import {
  createPasswordHasher,
  createTaskGate,
  HASH_PARAMS,
  passwordViolations,
} from '../src/common/auth/password.js';

const identity = { email: 'hong.gildong@example.invalid', displayName: '홍길동님' };

describe('비밀번호 정책', () => {
  it.each([
    ['a1b2c3d4e5f', ['TOO_SHORT']],
    ['a1b2c3d4e5f6', []],
    ['가나다라마바사아자차카타', []],
    ['   공백 허용 문장 암호   ', []],
    ['x'.repeat(129), ['TOO_LONG', 'REPEATED_CHARACTER']],
    ['zzzzzzzzzzzz', ['REPEATED_CHARACTER']],
    ['Password1234', ['COMMON']],
    ['my-HONG.GILDONG-pw', ['CONTAINS_IDENTITY']],
    ['여기는홍길동님의암호입니다', ['CONTAINS_IDENTITY']],
  ])('%s → %o', (password, expected) => {
    expect(passwordViolations(password, identity)).toEqual(expected);
  });

  it('최소 길이는 올릴 수 있고 12보다 낮출 수 없다', () => {
    expect(passwordViolations('a1b2c3d4e5f6', identity, 16)).toEqual(['TOO_SHORT']);
    expect(passwordViolations('a1b2c3d4', identity, 8)).toEqual(['TOO_SHORT']);
  });

  it('길이는 NFC 정규화한 문자 수다', () => {
    // 분해형 한글 6자는 정규화 전에는 12 code point를 넘는다.
    expect(passwordViolations('가나다라마바'.normalize('NFD'), identity)).toEqual(['TOO_SHORT']);
  });
});

describe('비밀번호 해시', () => {
  const password = '올바른 말 배터리 스테이플';

  it('정한 파라미터와 무작위 salt로 저장하고 검증한다', async () => {
    expect(HASH_PARAMS).toEqual({ N: 16384, r: 8, p: 5 });
    const hasher = createPasswordHasher();
    const [first, second] = [await hasher.hash(password), await hasher.hash(password)];
    expect(first).toMatch(/^scrypt\$N=16384,r=8,p=5\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain(password);
    await expect(hasher.verify(password, first)).resolves.toEqual({
      valid: true,
      needsRehash: false,
    });
    await expect(hasher.verify(password.normalize('NFD'), first)).resolves.toMatchObject({
      valid: true,
    });
    await expect(hasher.verify(`${password}!`, first)).resolves.toMatchObject({ valid: false });
  });

  it('낮은 파라미터의 해시는 검증 뒤 다시 해시하게 한다', async () => {
    const { scryptSync } = await import('node:crypto');
    const salt = Buffer.alloc(16, 1);
    const key = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
    const stored = `scrypt$N=16384,r=8,p=1$${salt.toString('base64')}$${key.toString('base64')}`;
    await expect(createPasswordHasher().verify(password, stored)).resolves.toEqual({
      valid: true,
      needsRehash: true,
    });
  });

  it.each([
    ['계정 없음', null],
    ['빈 값', ''],
    ['다른 형식', 'plain-text'],
    ['과도한 N', `scrypt$N=999999,r=8,p=5$${'A'.repeat(22)}==$${'A'.repeat(43)}=`],
    ['2의 거듭제곱이 아닌 N', `scrypt$N=20000,r=8,p=5$${'A'.repeat(22)}==$${'A'.repeat(43)}=`],
    ['과도한 p', `scrypt$N=16384,r=8,p=99$${'A'.repeat(22)}==$${'A'.repeat(43)}=`],
  ])('%s: 거절하되 해시 비용은 똑같이 치른다', async (_, stored) => {
    const gate = createTaskGate();
    const spy = jest.fn(gate) as unknown as typeof gate;
    await expect(createPasswordHasher(spy).verify(password, stored)).resolves.toEqual({
      valid: false,
      needsRehash: false,
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('너무 긴 입력은 해시하지 않고 거절한다', async () => {
    const hasher = createPasswordHasher();
    const long = 'x'.repeat(129);
    await expect(hasher.hash(long)).rejects.toThrow('too long');
    await expect(hasher.verify(long, null)).resolves.toMatchObject({ valid: false });
  });

  it('한 번에 하나만 실행하고 대기 5개를 넘으면 503이다', async () => {
    const gate = createTaskGate();
    let running = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const task = () =>
      gate(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>((resolve) => releases.push(resolve));
        running -= 1;
      });
    const accepted = Array.from({ length: 6 }, task);
    await expect(task()).rejects.toMatchObject({ retryAfterSeconds: 2, status: 503 });
    for (let i = 0; i < 6; i += 1) {
      while (releases.length === 0) await new Promise((resolve) => setImmediate(resolve));
      releases.shift()!();
    }
    await Promise.all(accepted);
    expect(peak).toBe(1);
  });

  it('작업이 실패해도 자리를 돌려준다', async () => {
    const gate = createTaskGate(1, 0);
    await expect(gate(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(gate(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('계정 단위 로그인 지연(U28)', () => {
  const email = 'a@example.invalid';
  function setup(capacity?: number) {
    let time = 0;
    const throttle = createLoginThrottle(() => time, capacity);
    const advance = (ms: number) => (time += ms);
    const failOnce = () => {
      const wait = throttle.attempt(email);
      if (wait === 0) {
        throttle.fail(email);
        throttle.release(email);
      }
      return wait;
    };
    return { throttle, advance, failOnce };
  }

  it('5번째 실패부터 30·60·120·300초로 늘고 300초에서 멈춘다', () => {
    const { throttle, advance, failOnce } = setup();
    for (let i = 0; i < 4; i += 1) expect(failOnce()).toBe(0);
    advance(60_000);
    for (const delay of [30, 60, 120, 300, 300]) {
      expect(failOnce()).toBe(0);
      expect(throttle.attempt(email)).toBe(delay);
      advance(delay * 1000);
    }
  });

  it('지연 중의 시도는 횟수에 넣지 않는다', () => {
    const { throttle, advance, failOnce } = setup();
    for (let i = 0; i < 5; i += 1) failOnce();
    for (let i = 0; i < 20; i += 1) expect(throttle.attempt(email)).toBeGreaterThan(0);
    advance(60_000);
    failOnce();
    expect(throttle.attempt(email)).toBe(60);
  });

  it('계정당 분 5회다', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < 5; i += 1) {
      expect(throttle.attempt(email)).toBe(0);
      throttle.release(email);
    }
    expect(throttle.attempt(email)).toBe(60);
    advance(60_000);
    expect(throttle.attempt(email)).toBe(0);
  });

  it.each([
    [0, 5],
    [2, 3],
    [4, 1],
    [5, 1],
    [7, 1],
  ])('실패 %i회 뒤의 동시 요청은 %i건만 확인한다', (failures, admitted) => {
    const { throttle, advance, failOnce } = setup();
    for (let i = 0; i < failures; i += 1) {
      advance(300_000);
      failOnce();
    }
    advance(300_000);
    const waits = Array.from({ length: 5 }, () => throttle.attempt(email));
    expect(waits.filter((wait) => wait === 0)).toHaveLength(admitted);
    expect(waits.slice(admitted)).toEqual(Array(5 - admitted).fill(1));
  });

  it('확인 중인 자리는 성공으로 지워도 남고 release로 돌려준다', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < 5; i += 1) throttle.attempt(email);
    throttle.clear(email);
    expect(throttle.attempt(email)).toBe(1);
    throttle.release(email);
    expect(throttle.attempt(email)).toBe(0);
    advance(60_000);
    expect(throttle.attempt(email)).toBe(1);
  });

  it('성공하거나 24시간 실패가 없으면 지운다', () => {
    const { throttle, advance, failOnce } = setup();
    for (let i = 0; i < 5; i += 1) failOnce();
    throttle.clear(email);
    expect(throttle.attempt(email)).toBe(0);
    for (let i = 0; i < 4; i += 1) throttle.fail(email);
    advance(24 * 60 * 60_000);
    throttle.fail(email);
    expect(throttle.attempt(email)).toBe(0);
  });

  it('가득 차면 지연 중이 아닌 항목을 버리고 지연 중인 항목은 지킨다', () => {
    const { throttle, failOnce } = setup(2);
    for (let i = 0; i < 5; i += 1) failOnce();
    for (let i = 0; i < 10; i += 1) throttle.attempt(`other-${i}@example.invalid`);
    expect(throttle.attempt(email)).toBe(30);
  });
});
