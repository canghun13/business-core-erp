// ADR-0014가 전제하는 Prisma.Decimal의 동작. Prisma를 바꿔도 지켜지는지 본다. DB에 접속하지 않는다.
import { describe, expect, it } from '@jest/globals';
import { Decimal } from '@prisma/client/runtime/client';

const Precise = Decimal.clone({ precision: 40 });
const value = '1234567890123.456789';
const squared = '1524157875323883675019051.998750190521';

describe('DECIMAL 계산 규칙', () => {
  it('기본 유효숫자 20자리는 큰 곱의 하위 자리를 버린다', () => {
    expect(new Decimal(value).times(value).toFixed(12)).not.toBe(squared);
  });

  it('40자리 복제본은 첫 피연산자일 때 정밀도를 지키고 전역 설정을 바꾸지 않는다', () => {
    const stored = new Decimal(value);
    expect(new Precise(stored).times(stored).toFixed(12)).toBe(squared);
    // 첫 피연산자가 기본 Decimal이면 20자리로 계산한다.
    expect(stored.times(new Precise(value)).toFixed(12)).not.toBe(squared);
    expect(Decimal.precision).toBe(20);
  });
});
