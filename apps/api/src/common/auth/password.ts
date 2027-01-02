// 비밀번호 정책과 해시. 11의 3절. 파라미터는 Render 실측 전 잠정값이며 임의로 낮추지 않는다.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { RetryableException } from '../problem.filter.js';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const HASH_PARAMS = { N: 16_384, r: 8, p: 5 } as const;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

// 12자 이상에서 흔히 쓰는 값. 소문자로 비교한다.
const COMMON = new Set([
  '123456789012',
  '1234567890123',
  '123123123123',
  '1q2w3e4r5t6y',
  'abcdefghijkl',
  'abcd12345678',
  'admin1234567',
  'iloveyou1234',
  'password1234',
  'password12345',
  'passwordpassword',
  'qwer1234asdf',
  'qwerty123456',
  'qwertyuiop12',
]);

export type PasswordViolation =
  'TOO_SHORT' | 'TOO_LONG' | 'CONTAINS_IDENTITY' | 'REPEATED_CHARACTER' | 'COMMON';

const normalize = (password: string) => password.normalize('NFC');
const length = (value: string) => [...value].length;

/** 새 비밀번호의 위반 항목. minLength는 12보다 작게 낮출 수 없다. */
export function passwordViolations(
  password: string,
  identity: { email: string; displayName?: string },
  minLength: number = MIN_PASSWORD_LENGTH,
): PasswordViolation[] {
  const value = normalize(password);
  const lower = value.toLowerCase();
  const found: PasswordViolation[] = [];
  if (length(value) < Math.max(minLength, MIN_PASSWORD_LENGTH)) found.push('TOO_SHORT');
  if (length(value) > MAX_PASSWORD_LENGTH) found.push('TOO_LONG');
  const parts = [identity.email, identity.email.split('@')[0], identity.displayName]
    .map((part) =>
      normalize(part ?? '')
        .trim()
        .toLowerCase(),
    )
    // 한두 글자는 우연히 겹치므로 보지 않는다.
    .filter((part) => length(part) >= 3);
  if (parts.some((part) => lower.includes(part))) found.push('CONTAINS_IDENTITY');
  if (/^(.)\1*$/su.test(value)) found.push('REPEATED_CHARACTER');
  if (COMMON.has(lower)) found.push('COMMON');
  return found;
}

/** 해시 계산을 한 번에 active개만 실행하고 waiting개까지 줄 세운다. */
export function createTaskGate(active = 1, waiting = 5) {
  let running = 0;
  const queue: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running < active) {
      running += 1;
    } else {
      if (queue.length >= waiting) throw new RetryableException(503, 'AUTH_BUSY', 2);
      // 앞 작업이 자리를 넘겨준다.
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    try {
      return await task();
    } finally {
      const next = queue.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

type Params = { N: number; r: number; p: number };

function derive(password: string, salt: Buffer, { N, r, p }: Params): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // 필요한 메모리(128*N*r)에 여유를 둔다. 기본 상한 32MiB에 기대지 않는다.
    const maxmem = 128 * N * r * 2;
    scrypt(password, salt, HASH_BYTES, { N, r, p, maxmem }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

const FORMAT = /^scrypt\$N=(\d{1,6}),r=8,p=(\d{1,2})\$([A-Za-z0-9+/]{22}==)\$([A-Za-z0-9+/]{43}=)$/;

/** 저장값을 읽는다. 손상됐거나 비용이 범위를 벗어나면 null. */
function parse(stored: string) {
  const match = FORMAT.exec(stored);
  if (!match) return null;
  const [, n, p, salt, hash] = match;
  const params = { N: Number(n), r: 8, p: Number(p) };
  const powerOfTwo = (params.N & (params.N - 1)) === 0;
  if (!powerOfTwo || params.N < 16_384 || params.N > 131_072 || params.p < 1 || params.p > 10) {
    return null;
  }
  return { params, salt: Buffer.from(salt!, 'base64'), hash: Buffer.from(hash!, 'base64') };
}

export function createPasswordHasher(gate = createTaskGate()) {
  return {
    async hash(password: string): Promise<string> {
      const value = normalize(password);
      if (length(value) > MAX_PASSWORD_LENGTH) throw new Error('password is too long');
      const salt = randomBytes(SALT_BYTES);
      const key = await gate(() => derive(value, salt, HASH_PARAMS));
      const { N, r, p } = HASH_PARAMS;
      return `scrypt$N=${N},r=${r},p=${p}$${salt.toString('base64')}$${key.toString('base64')}`;
    },

    /**
     * stored가 null(계정·비밀번호 없음)이거나 손상됐거나 입력이 너무 길어도
     * 같은 비용을 계산해 응답 시간으로 구분되지 않게 한다.
     */
    async verify(
      password: string,
      stored: string | null,
    ): Promise<{ valid: boolean; needsRehash: boolean }> {
      const value = normalize(password);
      const tooLong = length(value) > MAX_PASSWORD_LENGTH;
      const record = stored === null || tooLong ? null : parse(stored);
      const key = await gate(() =>
        derive(
          tooLong ? '' : value,
          record?.salt ?? Buffer.alloc(SALT_BYTES),
          record?.params ?? HASH_PARAMS,
        ),
      );
      const valid = record !== null && timingSafeEqual(key, record.hash);
      const weaker = valid && (record.params.N < HASH_PARAMS.N || record.params.p < HASH_PARAMS.p);
      return { valid, needsRehash: weaker && record.params.N <= HASH_PARAMS.N };
    },
  };
}
