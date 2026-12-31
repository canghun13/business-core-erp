# 03. 테넌시와 데이터 모델 원칙

상태: 설계(미구현). 결정 배경은 [ADR-0002](../adr/0002-tenant-isolation-composite-keys.md) 참조.

## 1. 계층

```mermaid
erDiagram
  TENANT ||--o{ COMPANY : owns
  COMPANY ||--o{ SITE : has
  COMPANY ||--o{ ORG_UNIT : has
  ORG_UNIT ||--o{ ORG_UNIT : parent
  SITE ||--o{ WAREHOUSE : has
  SITE |o--o{ ORG_UNIT : located
```

| 개념 | 의미 | 경계 역할 |
| --- | --- | --- |
| 테넌트 | 서비스 이용 계약 단위 | 데이터 격리의 최상위 경계 |
| 기업 | 법인·사업자 | 장부·원장·문서번호·기준정보의 경계 |
| 사업장 | 기업의 물리적 영업 장소 | 창고 소속, 권한 범위 |
| 조직 | 부서 트리(사업장과 별개 축) | 결재·예산·경비·권한 범위 |
| 창고 | 재고 보관 위치 | 재고 수량 잔액 단위(원가 평가는 기업 × 품목 기본안) |

- 기준정보(거래처, 품목, 계정과목)는 기업 단위로 둔다. 기업 간 공유와 기업 간 거래는 초기 범위가 아니다.
- 조직 트리는 `parent_id`와 경로(`path`)를 함께 저장하고 깊이를 10으로 제한한다. 순환을 금지한다.
- 계층 항목은 사용 이력이 생기면 삭제하지 않고 비활성화한다.

## 2. 데이터 분류

| 분류 | 필수 컬럼 | 예 |
| --- | --- | --- |
| 전역 | 없음 | 사용자 계정, 플랫폼 관리자, 권한 코드 |
| 테넌트 | `tenant_id` | 기업, 멤버십, 역할 |
| 기업 | `tenant_id`, `company_id` | 거의 모든 업무 데이터 |

## 3. 키 설계

- 기업 데이터의 기본키: `(tenant_id, company_id, id)`. 테넌트 데이터: `(tenant_id, id)`.
- `id`는 UUIDv7(`CHAR(36)`, `utf8mb4_bin`). 순번(auto increment)을 외부에 노출하지 않는다.
- 업무 유일 제약은 항상 범위 컬럼을 앞에 둔다. 예: `UNIQUE (tenant_id, company_id, item_code)`.
- 사용자 입력 코드는 저장 전에 정규화(공백 제거, 대문자)한다. 이메일은 소문자로 저장한다.

## 4. 외래키

- 업무 테이블 간 참조는 **범위 컬럼을 포함한 복합 외래키**로 건다. 다른 테넌트·기업의 행을 참조하는 것이 DB 수준에서 불가능해야 한다.

```text
sales_order_line (tenant_id, company_id, item_id)
  → item (tenant_id, company_id, id)
```

- 삭제·갱신 동작은 `RESTRICT`를 기본으로 한다. `CASCADE`는 초안 문서의 헤더-라인처럼 소유 관계가 분명한 곳에만 쓴다. 원장에는 쓰지 않는다.
- 복합 FK 중 하나라도 NULL이면 검사되지 않으므로, 선택 참조는 참조 ID만 NULL 허용하고 범위 컬럼은 NOT NULL로 둔다.
- 여러 종류를 가리키는 원천 참조(`source_type`, `source_id`)는 FK를 걸 수 없다. 서비스에서 같은 범위인지 확인하고 대사로 점검한다.
- Prisma의 `@relation`에는 `onDelete`와 `onUpdate`를 명시한다. 생략하면 갱신 동작이 `CASCADE`로 생성된다([10](10-verification-plan.md#2026-12-31-prisma-마이그레이션-sql-생성-db-접속-없음)).
- Prisma는 `relationMode = "foreignKeys"`(DB FK)를 사용한다. TiDB FK는 v8.5.0부터 GA이므로 대상 인스턴스 버전 확인이 선행 조건이다([10](10-verification-plan.md) V1).

## 5. 공통 컬럼

`version`(낙관적 잠금), `created_at`, `created_by`, `updated_at`, `updated_by`. 원장 테이블은 갱신하지 않으므로 생성 정보만 둔다.

## 6. 제약의 위치

- DB: PK, UNIQUE, FK, NOT NULL, 타입.
- 애플리케이션: 값 범위, 차대 일치, 잔량 초과 금지 등. TiDB의 CHECK는 기본 비활성이고 Prisma 스키마로 표현되지 않으므로 **CHECK에 의존하지 않는다**.
- TiDB는 트리거와 저장 프로시저를 지원하지 않는다. 사용하지 않는다.

## 7. 격리 적용(심층 방어)

1. 요청 컨텍스트에서 `TenantScope { tenantId, companyId }`를 서버가 생성한다. 요청 본문의 범위 값은 신뢰하지 않는다.
2. 모든 repository 메서드는 `TenantScope`를 필수 인자로 받고 모든 조회·변경 조건에 포함한다. ID만으로 조회·수정하지 않는다.
3. `PrismaService`는 repository 밖에서 직접 쓰지 않는다(lint 검사).
4. raw SQL은 파라미터 바인딩만 쓰고 범위 조건을 반드시 포함한다.
5. 복합 FK가 교차 참조를 차단한다.
6. 모든 업무 API에 "다른 테넌트/기업 ID로 접근하면 404" 통합 테스트를 둔다.

TiDB에는 행 수준 보안(RLS)이 없으므로 조회 누락은 DB가 막아주지 않는다. 2·6번이 주된 방어선이다.

## 8. 인덱스

- 실제 조회 조건에 맞춰 `(tenant_id, company_id, …)`로 시작하는 복합 인덱스를 만든다.
- 목록은 정렬 컬럼과 `id`까지 포함해 keyset 조회를 지원한다.
- FK에 필요한 인덱스를 확인하고, 사용하지 않는 인덱스는 만들지 않는다(쓰기 RU·저장 용량 소모).
- 주요 조회는 `EXPLAIN ANALYZE`로 확인한다.
