// 요청 본문 검증(U11). 11의 11절 '입력 검증'. 선언하지 않은 필드를 거부하고,
// 응답의 field에는 선언한 이름만 넣는다. 입력값은 넣지 않는다.
import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { ProblemFieldError } from './problem.js';

export interface StringRule {
  optional?: boolean;
  /** 문자(code point) 수 상한. */
  max: number;
  pattern?: RegExp;
  normalize?: (value: string) => string;
}

type Shape = Record<string, StringRule>;
export type Validated<S extends Shape> = {
  [K in keyof S]: S[K]['optional'] extends true ? string | undefined : string;
};

export const fields = {
  email: {
    max: 254,
    pattern: /^[^\s@]+@[^\s@]+$/,
    normalize: (value: string) => value.trim().normalize('NFC').toLowerCase(),
  },
  /** 로그인·확인용. 새 비밀번호의 정책은 passwordViolations가 본다. */
  password: { max: 128, normalize: (value: string) => value.normalize('NFC') },
  displayName: { max: 100, normalize: (value: string) => value.trim().normalize('NFC') },
  token: { max: 43, pattern: /^[A-Za-z0-9_-]{43}$/ },
  uuid: { max: 36, pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/ },
} satisfies Record<string, StringRule>;

const fail = (errors: ProblemFieldError[]) =>
  new BadRequestException({ code: 'VALIDATION_FAILED', errors });

export class BodyPipe<S extends Shape> implements PipeTransform<unknown, Validated<S>> {
  constructor(private readonly shape: S) {}

  transform(body: unknown): Validated<S> {
    const input = body === undefined ? {} : body;
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw fail([{ field: 'body', code: 'INVALID' }]);
    }
    const errors: ProblemFieldError[] = [];
    if (Object.keys(input).some((key) => !Object.hasOwn(this.shape, key))) {
      errors.push({ field: 'body', code: 'UNKNOWN_FIELD' });
    }
    const result: Record<string, string> = {};
    for (const [field, rule] of Object.entries(this.shape)) {
      const raw = Object.hasOwn(input, field)
        ? (input as Record<string, unknown>)[field]
        : undefined;
      if (raw === undefined) {
        if (!rule.optional) errors.push({ field, code: 'REQUIRED' });
        continue;
      }
      if (typeof raw !== 'string') {
        errors.push({ field, code: 'INVALID' });
        continue;
      }
      const value = rule.normalize ? rule.normalize(raw) : raw;
      if (value === '') errors.push({ field, code: 'REQUIRED' });
      else if ([...value].length > rule.max) errors.push({ field, code: 'TOO_LONG' });
      else if (rule.pattern && !rule.pattern.test(value)) errors.push({ field, code: 'INVALID' });
      else result[field] = value;
    }
    if (errors.length > 0) throw fail(errors);
    return result as Validated<S>;
  }
}
