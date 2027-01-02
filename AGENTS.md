# 개발 규칙

사람과 AI 에이전트 모두에게 적용한다. 근거와 상세는 [docs/architecture](docs/architecture)를 따른다.

## 현재 단계

개발 기반 구축 완료(시작 화면, health API). 인증은 로그인·갱신·로그아웃·`me`, 초대 수락·비밀번호 변경·재설정 API와 web 화면, 요청 검사와 [운영자 CLI](docs/architecture/09-operations.md#운영자-cli)까지 구현했다(공개 환경은 꺼짐). 멤버·역할·기업 관리 API와 화면은 없다. 업무 모듈은 아직 없다. 모듈별 세부 업무 규칙은 해당 모듈 상세 설계에서 확정하며, 임의로 만들어 구현하지 않는다.

## 확정 조건

- web: React, TypeScript, Vite, Ant Design, TanStack Query, React Router
- api: NestJS, Fastify, Node 24 LTS, Prisma(`mysql`), REST, OpenAPI
- npm Workspaces 모노레포, 모듈러 모놀리스
- Jest, Playwright, ESLint, Prettier, GitHub Actions, Docker
- GitHub Pages + Render Free + TiDB Cloud Starter, 추가 비용 0원
- AI 기능 제외
- Windows CMD·PowerShell·Linux 호환, 호스팅 독립
- 인증정보 공유는 SOPS + age([ADR-0007](docs/adr/0007-credential-management-sops-age.md))

목록에 없는 기술·서비스·추상화는 필요와 대안을 ADR로 설명하고 합의한 뒤 추가한다.

## 반드시 지킬 규칙

### 경계
- 의존은 업무 → 원장 → 기준정보 → 핵심 → 공통 방향만. 순환 금지.
- 다른 모듈의 테이블에 직접 접근하지 않는다.

### 격리·보안
- `tenantId`는 토큰에서 얻는다. 모든 repository 호출에 `TenantScope`를 전달한다.
- 업무 테이블의 PK·FK·UNIQUE에 범위 컬럼을 포함한다.
- 모든 엔드포인트에 권한을 선언한다(기본 거부). 교차 테넌트 404 테스트를 함께 작성한다.
- U9를 해결하기 전에는 공개 환경의 로그인을 켜지 않는다. 검증하지 않은 클라이언트 IP 헤더를 쓰지 않는다([11](docs/architecture/11-identity-design.md#공개-로그인-차단u9)).
- 토큰을 web storage에 저장하지 않는다. 비밀값을 커밋·로그·`VITE_*`에 넣지 않는다.
- 공유하는 인증정보는 SOPS로 암호화해 Private 저장소 `erp-secrets`에만 둔다. `erp-secrets`에는 업무 계정 `erp_dev`와 환경별 `JWT_SECRET`만 저장하고 root는 어디에도 저장하지 않는다. 평문과 age 개인키는 커밋·출력·복사하지 않으며, PC마다 독립 키를 쓴다([09](docs/architecture/09-operations.md#11-인증정보와-db-계정)).
- DB 계정은 업무 계정 `erp_dev`(DML 전용, 집·회사·Render 공용)와 root뿐이다([ADR-0010](docs/adr/0010-single-business-db-account.md)). root는 관리자 작업과 수동 마이그레이션에만 쓴다. 계정·권한 변경은 사전 확인 후 수행한다.

### API 계약
- web의 API 타입은 OpenAPI 문서에서 생성한다([02](docs/architecture/02-api-contract.md#6-openapi), [ADR-0008](docs/adr/0008-openapi-type-generation.md)). 계약을 바꾸면 `npm run api:types`로 다시 만들어 함께 커밋하고, 생성 파일은 직접 고치지 않는다.
- 요청 DTO의 모든 필드에 `@ApiProperty`(선택 필드는 `@ApiPropertyOptional`)를 선언한다. NestJS Swagger 플러그인을 쓰지 않으므로 없으면 타입에서 빠진다.
- 모든 성공 응답(204 제외)에 `@ApiOkResponse`·`@ApiCreatedResponse` 등으로 `type` 또는 `schema`를 지정한다. 금액·수량은 문자열 스키마로 적는다.
- 오류 응답은 `@ApiProblemResponse(상태)`로 선언한다([02](docs/architecture/02-api-contract.md#4-오류)).
- web의 호출 경로는 `satisfies keyof ApiEndpoints`로 적고 요청·응답 타입을 `ApiEndpoints`에서 가져온다.

### 데이터 무결성
- 금액·수량에 `number`를 쓰지 않는다. `Prisma.Decimal`과 문자열을 쓴다.
- `DECIMAL` 열에 Prisma의 `increment`·`decrement`·`multiply`·`divide`와 조건 비교를 쓰지 않는다. 기본은 행 잠금 후 `Prisma.Decimal` 계산과 값 저장이다. 직접 SQL은 바인딩·`CAST`·범위 조건·교차 접근 시험을 갖춘다. 곱셈·나눗셈은 전역 설정을 바꾸지 않고 유효숫자 40자리 복제본으로 한다([ADR-0014](docs/adr/0014-decimal-handling.md)).
- 확정 거래와 원장은 수정·삭제하지 않고 역거래한다. 예외는 테스트 전용 테넌트의 선택 정리뿐이다.
- 원장 반영은 업무 확정과 같은 트랜잭션. 부작용 `POST`는 `Idempotency-Key` 필수. 예외는 로그인·갱신·로그아웃·비밀번호 요청이며, 토큰·링크가 담긴 응답을 저장하지 않고 회전·일회용 소비·잠금으로 중복을 막는다([02](docs/architecture/02-api-contract.md#5-동시-수정과-멱등성)).
- 한도 값은 잔액 행을 잠그고 갱신한다. `SUM()` 후 삽입으로 통제하지 않는다.
- 확정된 원가·전표는 소급 입력에도 고치지 않고 조정 기록을 추가한다.
- CHECK, 트리거, 저장 프로시저, gap lock에 의존하지 않는다.

### 자원
- 무제한 조회 금지(최대 100건). 주기 폴링·keep-alive ping 금지.
- 대량 데이터 생성과 부하 시험을 DB에서 실행하지 않는다.
- 유료 플랜·결제 수단·spending limit을 설정하지 않는다.

### DB
- TiDB 인스턴스 1개, 논리 DB 1개를 집·회사·Render가 함께 쓴다. 개발·공개·테스트 DB를 나누지 않는다.
- 로컬 MySQL과 DB 컨테이너를 사용하지 않는다.
- 논리 백업은 `npm run backup:db`로 만든다. 덤프 중에는 DDL을 실행하지 않는다. 옛 백업을 자동 삭제하지 않는다([ADR-0011](docs/adr/0011-logical-backup.md)).
- 운영자 CLI의 쓰기 명령은 공유 DB의 실제 계정을 바꾼다. AI 에이전트는 확인 없이 실행하지 않고, 비밀번호·링크를 대신 만들거나 입력하지 않는다.
- 전체 DB 초기화와 승인 없는 데이터 삭제를 하지 않는다. `migrate reset`, `migrate dev`, `db push`를 사용하지 않는다.
- 마이그레이션은 데이터 보존과 복구 방법을 갖추고 적용한다. 데이터를 잃거나 바꾸는 단계는 명시적 승인이 필요하다([09](docs/architecture/09-operations.md#데이터-보존과-복구)).
- 테스트 데이터 정리는 테스트 전용 테넌트만 대상으로 한다([09](docs/architecture/09-operations.md#테스트-데이터-선택-정리)).
- DB 통합 테스트는 테스트 전용 테넌트와 식별자(`TEST-` + 실행 ID)만 사용한다([09](docs/architecture/09-operations.md#6-데이터-격리)).
- Prisma `mysql` provider와 MySQL 호환성을 유지한다.

### 호환성
- npm script에 특정 셸 문법을 쓰지 않는다. 호스팅 전용 API를 쓰지 않는다.

## 검증과 기록

- 실행해 확인한 것만 "검증 완료"로 기록한다. 문서 조사는 "문서 확인"으로 구분한다.
- 검증 결과는 [10-verification-plan.md](docs/architecture/10-verification-plan.md)에 일자·버전·근거와 함께 남긴다.
- 설계를 바꾸면 관련 문서를 같은 변경에서 갱신한다. 승인된 ADR은 고쳐 쓰지 않고 새 ADR로 대체한다.

## 작업 방식

- `main`에 직접 커밋하지 않고 기능 브랜치에서 작업한다.
- DB 마이그레이션 적용 파일은 수정하지 않는다.
- DB 스키마 적용, `test:db` 실행, 외부 서비스 설정 변경은 사전 확인 후 수행한다.
- 테스트 대상: 계산 규칙(단위), 격리·권한·트랜잭션(TiDB 통합), 핵심 흐름(Playwright).
- 일반 자동 검사는 DB에 접속하지 않는다. DB가 필요한 테스트는 `*.db-test.ts`로 작성한다.
- 커밋 전 `npm run check`를 통과시킨다. 명령 목록은 [README](README.md#실행)에 있다.
