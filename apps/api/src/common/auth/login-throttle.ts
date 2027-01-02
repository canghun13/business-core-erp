// 계정 단위 로그인 지연(U28). 11의 8절. 프로세스 메모리만 쓰며 DB에 쓰지 않는다.
// 키는 정규화한 이메일의 해시다. 계정이 있는지와 관계없이 똑같이 적용한다.
import { createHash } from 'node:crypto';

const FREE_FAILURES = 4;
const DELAYS_MS = [30_000, 60_000, 120_000, 300_000];
const MINUTE_MS = 60_000;
const PER_MINUTE = 5;
const FORGET_MS = 24 * 60 * MINUTE_MS;
const MAX_ENTRIES = 10_000;

interface Entry {
  failures: number;
  blockedUntil: number;
  windowStart: number;
  attempts: number;
  touchedAt: number;
}

export function createLoginThrottle(now: () => number = Date.now, capacity = MAX_ENTRIES) {
  // Map의 순서를 마지막 사용 순서로 유지한다.
  const entries = new Map<string, Entry>();
  // 비밀번호를 확인 중인 요청 수. 항목을 지우거나 버려도 유지한다.
  const pending = new Map<string, number>();
  const keyOf = (email: string) => createHash('sha256').update(email).digest('base64url');

  /** 지연 중이 아닌 오래된 항목부터 버린다. 모두 지연 중이면 새 키는 한 칸을 함께 쓴다. */
  function slot(key: string, time: number): string {
    if (entries.has(key) || entries.size < capacity) return key;
    for (const [old, entry] of entries) {
      if (entry.blockedUntil <= time) {
        entries.delete(old);
        return key;
      }
    }
    return '';
  }

  function load(email: string): [string, Entry, number] {
    const time = now();
    const key = slot(keyOf(email), time);
    let entry = entries.get(key);
    if (!entry || time - entry.touchedAt >= FORGET_MS) {
      entry = { failures: 0, blockedUntil: 0, windowStart: time, attempts: 0, touchedAt: time };
    }
    entries.delete(key);
    entries.set(key, entry);
    return [key, entry, time];
  }

  const seconds = (ms: number) => Math.ceil(ms / 1000);

  return {
    /**
     * 비밀번호를 확인하기 전에 부른다. 0이면 진행하고, 아니면 다시 시도할 때까지의 초다.
     * 0을 받았으면 결과를 기록(fail·clear)한 뒤 반드시 release를 부른다.
     */
    attempt(email: string): number {
      const [, entry, time] = load(email);
      if (entry.blockedUntil > time) return seconds(entry.blockedUntil - time);
      if (time - entry.windowStart >= MINUTE_MS) {
        entry.windowStart = time;
        entry.attempts = 0;
      }
      if (entry.attempts >= PER_MINUTE) return seconds(entry.windowStart + MINUTE_MS - time);
      // 확인 중인 요청이 모두 실패해도 순차 시도보다 많이 확인하지 않게 한다.
      // 지연이 시작되기까지 남은 실패 수만큼, 지연이 끝난 뒤에는 한 번에 하나만 받는다.
      const account = keyOf(email);
      const running = pending.get(account) ?? 0;
      if (running >= Math.max(1, FREE_FAILURES + 1 - entry.failures)) return 1;
      pending.set(account, running + 1);
      entry.attempts += 1;
      return 0;
    },
    /** 이번 실패로 지연이 시작됐으면 true(인증 이벤트를 한 번만 남기기 위한 값). */
    fail(email: string): boolean {
      const [, entry, time] = load(email);
      entry.failures += 1;
      entry.touchedAt = time;
      const step = entry.failures - FREE_FAILURES;
      if (step > 0) entry.blockedUntil = time + DELAYS_MS[Math.min(step, DELAYS_MS.length) - 1]!;
      return step === 1;
    },
    /** 비밀번호 확인이 끝났다. 확인하지 못하고 끝난 경우에도 부른다. */
    release(email: string): void {
      const account = keyOf(email);
      const running = pending.get(account) ?? 0;
      if (running > 1) pending.set(account, running - 1);
      else pending.delete(account);
    },
    /** 로그인 성공 또는 재설정 완료. */
    clear(email: string): void {
      entries.delete(keyOf(email));
    },
  };
}
