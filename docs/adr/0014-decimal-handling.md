# ADR-0014. 금액·수량의 연산·비교·합계 처리

- 상태: **채택(2027-01-02).** 업무 코드는 아직 없다. MySQL에서의 동작은 **미검증**이다
- 일자: 2027-01-02
- 해결 대상: [10의 V2 정밀도 손실](../architecture/10-verification-plan.md#2027-01-02-v2-decimal-원인-확정과-대안-비교)

## 배경

Prisma 7.10.1의 `mariadb` 어댑터는 `DECIMAL` 값을 문자열 매개변수로 보낸다. TiDB v8.5.3은 `DECIMAL`과 문자열의 사칙연산을 `DOUBLE`로 계산한다. 그래서 모델 API의 `increment`·`decrement`가 큰 값에서 오류 없이 틀린 값을 저장한다. `Prisma.Decimal` 객체를 넘겨도 같다.

## 결정

1. **`DECIMAL` 열에 Prisma의 `increment`, `decrement`, `multiply`, `divide`를 쓰지 않는다.** 정수 열(`version` 등)은 해당하지 않는다.
2. **기본 방식:** 대화형 트랜잭션에서 잔액 행을 `FOR UPDATE`로 잠그고, 잠금 읽기의 값으로 `Prisma.Decimal` 계산을 한 뒤 값을 그대로 넣는다(`data: { qty }`). 한도 검사도 같은 트랜잭션에서 한다.
3. **예외:** 실제 성능 병목이 측정으로 확인된 곳만 직접 SQL을 쓴다. 측정값과 이유를 남긴다.
   - 값은 모두 바인딩하고 `DECIMAL` 값은 열의 자릿수로 `CAST(? AS DECIMAL(p,s))`한다. 문자열 연결로 SQL을 만들지 않는다.
   - `CAST` 전에 앱에서 자릿수와 범위를 검사한다. 넘는 값의 `CAST` 결과는 확인하지 않았으므로 DB에 맡기지 않는다.
   - **테넌트 범위(`tenant_id`)와 기업 범위(`company_id`, 해당 테이블)를 조건에 반드시 넣는다.** 한도는 `WHERE`에 넣어 갱신 행 수로 판정한다.
   - **다른 테넌트·기업의 ID로는 바뀌지 않는 것을 보는 교차 접근 회귀 시험이 필수다.**
4. **비교:** DB에서 암묵적 부동소수점 변환이 생기지 않게 한다. 모델 API의 `DECIMAL` 조건(`equals`, `in`, `gt`·`lt`류, `having`, `updateMany`의 조건 포함)은 문자열 매개변수가 되므로 **쓰지 않는다.** DB에서 비교해야 하면 3의 바인딩·`CAST`·범위 조건과 교차 접근 시험을 갖춘 SQL로, 아니면 읽은 값을 `Prisma.Decimal`로 비교한다(3의 병목 조건은 조회에는 적용하지 않는다).
5. **합계:** DB의 `SUM`(`aggregate`, `groupBy`)을 쓰고 결과를 `Prisma.Decimal`로 받는다. 한도 통제에는 쓰지 않는다([08](../architecture/08-financial-integrity.md)).
6. **곱셈·나눗셈:** 유효숫자 40자리가 기본이다.
   - `Prisma.Decimal.clone({ precision: 40 })`으로 만든 공용 클래스를 쓰고 **첫 피연산자를 그 클래스로 만든다.** 계산은 첫 피연산자의 설정을 따른다.
   - **`Decimal.set`, `Prisma.Decimal.set`처럼 전역 설정을 바꾸지 않는다.**
   - 계산마다 중간 결과의 정밀도(40자리, 중간 반올림 없음이 기본), 최종 반올림 방식과 시점, 저장 열의 자릿수·범위를 명시한다. 나눗셈은 나누어떨어지지 않으면 40자리에서 반올림된다.
7. **저장 전 반올림:** DB는 소수 자릿수 초과를 조용히 반올림한다. [ADR-0005](0005-money-and-costing.md)의 반올림 규칙으로 명시해 반올림한 값을 저장하고, 입력이 자릿수를 넘으면 거부한다.
8. `number`, `parseFloat`, `Number()`, `toNumber()`를 금액·수량에 쓰지 않는다. API와 SQL 매개변수는 문자열이다.

업무 모듈을 추가할 때 1·2·4·6을 공용 함수와 검사(lint 또는 시험)로 강제한다. `DECIMAL`을 바꾸는 코드에는 큰 값의 정확성 시험을 둔다.

## 근거와 비교

[TiDB 실측](../architecture/10-verification-plan.md#2027-01-02-v2-decimal-원인-확정과-대안-비교)이다.

| 기준 | 모델 `increment` | 잠금 후 set(2) | `CAST` 직접 SQL(3) |
| --- | --- | --- | --- |
| 정확성 | **틀림** | 시험한 값에서 정확 | 시험한 값에서 정확 |
| 동시 차감 10건(가능 5건) | 시험 안 함 | 5건만 성공 | 5건만 성공 |
| 동시 10건 / 순차 10건 | — | 2,048ms / 5,079ms | 243ms / 1,430ms |
| 읽은 값으로 하는 업무 계산(평균 원가 등) | 불가 | 가능 | 별도 조회 필요 |
| 테넌트 범위 | 모델 API | 잠금 문장만 raw | 문장 전체가 raw. 범위 조건 누락 위험 |
| MySQL 호환 | — | `FOR UPDATE`, MySQL 미실행 | `CAST(… AS DECIMAL)`은 [문서 확인](https://dev.mysql.com/doc/refman/8.4/en/cast-functions.html), MySQL 미실행 |

시간은 **이 시험 환경(집 PC → TiDB, 1회)의 결과일 뿐**이다. Render나 운영의 성능 기준이 아니며 3의 병목 판단에 쓰지 않는다.

## 결과

- 정확성을 왕복 횟수와 맞바꾼다. 느린 곳은 3으로 바꾸되 측정 근거를 남긴다.
- MySQL 문서는 `DECIMAL`과 문자열의 **비교**를 부동소수점으로 설명한다([형 변환](https://dev.mysql.com/doc/refman/8.4/en/type-conversion.html)). TiDB에서는 시험한 비교가 정확했지만 MySQL에서의 동작은 실행해 확인하지 않았다. 옮기기 전에 2·3·4·5를 MySQL에서 검증한다.
- 어댑터나 Prisma를 바꾸면 이 시험을 다시 한다. 문자열 전송이 고쳐지면 새 ADR로 대체한다.
