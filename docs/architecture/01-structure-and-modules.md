# 01. 모노레포 구조와 모듈 경계

상태: 설계(미구현). 결정 배경은 [ADR-0001](../adr/0001-modular-monolith-monorepo.md) 참조.

## 1. 저장소 구조

```text
business-core-erp/
├─ apps/
│  ├─ web/                 React + Vite SPA (GitHub Pages 배포)
│  │  └─ src/
│  │     ├─ app/           라우터, 프로바이더, 레이아웃
│  │     ├─ features/      업무 모듈별 화면·훅
│  │     └─ shared/        공통 컴포넌트, API 클라이언트, 생성 타입
│  └─ api/                 NestJS(Fastify) 모듈러 모놀리스
│     ├─ prisma/           schema, migrations, seed
│     └─ src/
│        ├─ common/        설정, DB, 트랜잭션, 오류, 로깅, 금액 연산
│        ├─ generated/     Prisma 생성 코드(커밋하지 않음)
│        ├─ health/        상태 점검
│        └─ modules/<name>/  업무 모듈(아직 없음)
├─ e2e/                    Playwright
├─ scripts/                셸에 의존하지 않는 Node 스크립트
├─ docs/{architecture,adr}/
├─ .github/workflows/
└─ package.json            npm workspaces: apps/*, e2e
```

- `packages/`는 처음에 만들지 않는다. 두 워크스페이스가 실제로 같은 코드를 실행해야 할 때 추가한다.
- web과 api는 서로의 소스를 import하지 않는다. 공유 지점은 OpenAPI 문서뿐이다([02](02-api-contract.md)).
- Node는 24 LTS로 고정한다(`engines`, `.nvmrc`; CI는 `.nvmrc`를 읽는다. `Dockerfile`의 기반 이미지 태그는 `.nvmrc`와 함께 바꾼다).
- api와 web은 ESM이다. TypeScript는 6.0을 쓴다(7.x는 사용 도구의 지원 범위 밖). npm lockfile은 커밋한다.

## 2. 모듈 구성

| 계층 | 모듈 | 책임 |
| --- | --- | --- |
| L0 | `common` | 업무 지식이 없는 기술 공통 |
| L1 핵심 | `identity` | 사용자, 인증, 세션 |
| | `platform` | 플랫폼 관리자, 테넌트 개설·정지 |
| | `tenancy` | 테넌트·기업·사업장·조직·창고 |
| | `access` | 권한, 역할, 범위 |
| | `customization` | 사용자 정의 유형·분류·속성·정책 |
| | `numbering` | 문서번호 |
| | `approval` | 결재 |
| | `audit` | 감사 이력 |
| | `idempotency` | 멱등 처리 |
| L2 기준정보 | `master` | 거래처, 품목, 단위 |
| L3 원장·대장 | `accounting` | 계정과목, 전표, 회계기간 |
| | `inventory` | 재고 수불, 잔액, 원가 |
| | `budget` | 예산 편성, 통제, 집행 |
| | `treasury` | 계좌, 자금 입출 |
| | `settlement` | 채권·채무 미결 항목, 대사·상계 |
| | `assets` | 고정자산 대장, 감가상각 |
| | `equipment` | 비품 대장, 지급·회수 |
| L4 업무 | `purchasing` | 구매 |
| | `sales` | 판매 |
| | `expense` | 경비 |
| | `services` | 서비스 및 용역 |
| | `supplies` | 사내 소모품 청구·불출 |

## 3. 의존성 규칙

1. 의존은 상위 번호에서 하위 번호로만 흐른다(L4 → L3 → L2 → L1 → L0).
2. 같은 계층끼리는 의존하지 않는다. 예외는 명시한 것만 허용한다.
   - `settlement` → `treasury`, `accounting`
   - `assets` → `accounting`
   - L1 내부: 업무 흐름에 필요한 단방향 의존만 허용하고 순환을 금지한다.
3. 각 모듈은 자기 테이블만 읽고 쓴다. 다른 모듈의 데이터는 공개 서비스를 통해 접근한다.
4. 모듈 외부에는 `modules/<name>/index.ts`에서 내보낸 것만 공개한다.
5. 하위 계층이 상위 계층을 호출해야 할 것 같으면 흐름의 소유를 상위로 옮긴다. 예: 결재 승인 API는 문서를 소유한 모듈이 제공하고 `approval` 서비스를 호출한다.
6. 모듈 간 호출은 같은 프로세스의 동기 호출이며, 원장 반영은 호출자의 트랜잭션에 참여한다. 메시지 브로커·이벤트 버스·outbox는 도입하지 않는다.
7. 조회 전용 보고서가 여러 모듈의 테이블 조인을 필요로 하면, 읽기 전용 쿼리를 `reporting` 모듈에 한정해 허용한다(필요해질 때 생성).

경계는 ESLint `no-restricted-imports`로 검사한다. 현재는 web↔api 상호 import 금지만 설정했으며, 계층 규칙은 업무 모듈을 추가할 때 함께 넣는다. 별도 경계 플러그인은 필요가 확인되기 전에는 추가하지 않는다.

## 4. 모듈 내부 구조

```text
modules/<name>/
├─ <name>.module.ts
├─ <name>.controller.ts   입력 검증, 권한 선언
├─ <name>.service.ts      업무 규칙, 트랜잭션 경계
├─ <name>.repository.ts   Prisma 접근(테넌트 범위 인자 필수)
├─ dto/
└─ index.ts
```

범용 Repository 기반 클래스, CQRS, 별도 도메인/영속 모델 이중화는 도입하지 않는다. 계산 규칙(원가, 상각, 분개 검증)은 DB에 의존하지 않는 순수 함수로 분리해 Jest로 검사한다.

## 5. 플랫폼 독립성

- Windows CMD, PowerShell, Linux에서 같은 npm script가 동작해야 한다. `VAR=x cmd`, `rm -rf`, `&` 백그라운드 실행 같은 셸 전용 문법을 쓰지 않고 필요한 작업은 Node 스크립트로 작성한다.
- 줄바꿈은 `.gitattributes`로 LF 고정한다.
- 파일명 대소문자를 일치시킨다(Linux 빌드 기준).
- 호스팅 전용 SDK·API를 코드에서 사용하지 않는다. 차이는 환경 변수로만 주입한다.
