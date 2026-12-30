# 07. 모듈 간 연계 계약

상태: 설계(미구현). 아래는 공통 형태이며, 업무 사건별 분개·통제 규칙은 모듈 설계에서 확정한다.

## 1. 원칙

- 업무 모듈(L4)이 흐름과 트랜잭션을 소유하고, 원장 모듈(L3)의 서비스를 호출한다.
- 원장 모듈은 호출자가 전달한 트랜잭션에 참여하며 스스로 커밋하지 않는다.
- 하나의 확정에 따른 모든 원장 반영은 **전부 성공하거나 전부 실패**한다.
- 업무 모듈은 원장 테이블에 직접 쓰지 않는다.

## 2. 공통 입력

```ts
interface PostingContext {
  tx: Tx;                    // 호출자의 DB 트랜잭션
  scope: TenantScope;        // tenantId, companyId
  actorId: string;
  businessDate: string;      // YYYY-MM-DD
  source: {
    type: string;            // 예: 'PURCHASE_RECEIPT'
    id: string;
    documentNumber: string;
  };
  reversalOf?: { type: string; id: string };
}
```

원장 기록은 `source_type`, `source_id`, `source_line_id`, 반영 종류를 저장하고 이 조합에 UNIQUE 제약을 둔다. 라인이 없는 반영은 NULL 대신 고정값을 써서 제약이 동작하게 한다.

## 3. 원장 서비스 계약

| 모듈 | 연산 | 핵심 보장 |
| --- | --- | --- |
| `accounting` | `postJournal(ctx, lines)`, `reverse(ctx)` | 차대 일치, 열린 기간, 원천당 1회 |
| `inventory` | `receive`, `issue`, `transfer`, `reverse` | 음수 금지, 원가 계산·재계산, 반영 원가와 조정액 반환 |
| `budget` | `reserve`, `consume`, `release` | 통제 정책 적용, 초과 판정 |
| `settlement` | `openItem`, `allocate`, `reverse` | 미결 잔액 초과 상계 금지 |
| `treasury` | `recordInflow`, `recordOutflow`, `reverse` | 계좌 원장 기록 |
| `assets` | `acquire`, `dispose`, `depreciate` | 자산당 기간별 1회 상각 |
| `equipment` | `register`, `assign`, `return` | 개체별 상태 일관성 |

`accounting`은 계정 ID 대신 **계정 역할**(`AP`, `AR`, `INVENTORY`, `REVENUE`, `COGS`, `EXPENSE`, `CASH` 등)을 받고 기업별 매핑으로 계정을 결정한다. 매핑이 없으면 확정 전체가 실패한다.

## 4. 사건별 연계 지도 (초안)

| 업무 사건 | 재고 | 예산 | 정산 | 자금 | 회계 | 대장 |
| --- | --- | --- | --- | --- | --- | --- |
| 구매 발주 확정 | | 예약 | | | | |
| 구매 입고 | 입고 | | | | ○ | 자산·비품 등록(해당 시) |
| 매입 확정 | | 집행 | 채무 발생 | | ○ | |
| 판매 출고 | 출고 | | | | ○(원가) | |
| 매출 확정 | | | 채권 발생 | | ○ | |
| 사내 소모품 불출 | 출고 | 집행 | | | ○ | |
| 비품 지급·회수 | | | | | | 비품 |
| 고정자산 취득 | | 집행 | 채무 발생 | | ○ | 자산 |
| 감가상각 | | | | | ○ | 자산 |
| 경비 승인·확정 | | 집행 | 채무 발생 | | ○ | |
| 서비스 및 용역 검수 | | 집행 | 채권/채무 발생 | | ○ | |
| 지급·수금 | | | 상계 | 출금/입금 | ○ | |

입고와 매입의 시점 차이(미착·가계정), 수익 인식 시점, 부가세 처리, 예약 해제 시점은 모듈 설계에서 확정한다.
