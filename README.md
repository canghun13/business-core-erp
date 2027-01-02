# business-core-erp

Multi-tenant ERP system for small and medium-sized businesses

중소기업용 멀티테넌트 ERP. **개발 기반 단계를 마쳤고** 시작 화면과 health API만 있다. 업무 기능은 없다.

## 기술 구성

| 영역 | 버전 |
| --- | --- |
| 런타임 | Node 24.21 · npm 11.19 · TypeScript 6.0.3 |
| web | React 19.3.1 · Vite 8.4.6 · Ant Design 6.7.5 · TanStack Query 5.109 · React Router 8.5.5 |
| api | NestJS 12.8 (Fastify) · Prisma 7.10.1 (`mysql`, MariaDB 어댑터) · OpenAPI |
| 품질 | Jest 30.5.2 · Playwright 1.66.1 · ESLint 10.17 · Prettier 3.10 |

배포 대상은 GitHub Pages + Render Free + TiDB Cloud Starter다. web은 [GitHub Pages](#github-pages-배포)에 배포했다. API는 [Render](#render-배포)의 `https://business-core-erp-api.onrender.com`에서 응답한다. 업무 기능이 있는 공개 시연은 아직 없다.

## 실행

저장소 루트에서 실행한다. CMD, PowerShell, bash에서 명령이 같다.

```text
npm ci
npm run dev
```

- web: http://localhost:5173
- API: http://localhost:3000/health/live

| 명령 | 내용 |
| --- | --- |
| `npm run dev` | api와 web 개발 서버 |
| `npm run build` | 전체 빌드 |
| `npm run typecheck` | 타입 검사 |
| `npm run lint` | ESLint |
| `npm run format` / `npm run format:check` | Prettier |
| `npm test` | Jest (api, web). DB 접속 없음 |
| `npm run test:db` | DB 통합 테스트(명시 실행) |
| `npm run operator -- <명령>` | 계정·테넌트 [운영자 CLI](docs/architecture/09-operations.md#운영자-cli)(DB 쓰기) |
| `npm run e2e:install` | Playwright Chromium 설치(최초 1회) |
| `npm run test:e2e` | 빌드 후 Playwright. 3000·4173 포트가 비어 있어야 한다 |
| `npm run test:e2e:db` / `npm run test:e2e:real` | 실제 API 화면 시험([09](docs/architecture/09-operations.md#web-로그인과-화면-시험), DB 쓰기) |
| `npm run check:docs` | Markdown 내부 링크와 앵커 |
| `npm run api:types` | 서버의 OpenAPI 문서로 web의 API 타입 생성 |
| `npm run check:api-types` | 커밋된 타입이 서버 계약과 같은지 확인(API 빌드 후) |
| `npm run test:ci-scope` | CI 검사 범위 판별 |
| `npm run test:backup` | DB 백업 스크립트(더미 도구·값). DB 접속 없음 |
| `npm run backup:db` | DB 논리 백업·확인·보존 조회([09](docs/architecture/09-operations.md#논리-백업)) |
| `npm run build:pages` | GitHub Pages용 web 빌드와 산출물 검사 |
| `npm run test:pages` | 위 빌드를 Pages처럼 띄워 하위 경로·직접 접근 확인(API 주소 없이 실행) |
| `npm run test:migrate` | 마이그레이션 인증 중계(대역 서버·더미 값). DB 접속 없음 |
| `npm run db:migrate` | root 수동 마이그레이션. 실제 실행은 승인 후에만 한다([09](docs/architecture/09-operations.md#수동-마이그레이션)) |
| `npm run test:restore` | 백업 복원·대조(대역 서버·더미 값). DB 접속 없음 |
| `npm run restore:db` | 백업 검사(`plan`), 빈 DB에 적재(`apply`, root), 대조(`verify`). `apply`는 승인 후에만 한다([09](docs/architecture/09-operations.md#복원)) |
| `npm run check` | 형식, 문서, 검사 범위 판별, 백업 스크립트, 마이그레이션 실행기, lint, 타입, 빌드, API 타입, 테스트 |

### 의존성 설치와 lockfile

설치는 `npm ci`를 쓴다. `npm install`(패키지 추가 포함)은 `package-lock.json`의 `node_modules/@nestjs/schematics/node_modules/chokidar` 항목을 지운다. 설치 뒤에는 lockfile의 diff를 확인한다.

- 의존성을 바꾸지 않았다면 `git restore package-lock.json`으로 되돌린다. 커밋하지 않은 lockfile 변경이 있으면 함께 사라지므로 먼저 확인한다.
- 의존성을 바꿨다면 **되살리지 않고** 그대로 커밋한다. 이 항목은 `extraneous`(필요 없는 항목)로 표시돼 있고 설치되지 않는다. PR의 CI(`npm ci`, 전체 검사, 이미지)가 통과하는지 본다.

근거와 확인 범위는 [10](docs/architecture/10-verification-plan.md#2027-01-01-의존성-관리-잔여-확인u8u13)에 있다.

### API 타입

서버의 API 계약(경로, 요청, 응답)을 바꾸면 `npm run api:types`를 실행해 [schema.ts](apps/web/src/shared/api/schema.ts)를 같이 커밋한다. 다르면 `npm run check`와 CI가 실패한다([02](docs/architecture/02-api-contract.md#6-openapi)). `check:api-types`를 따로 실행할 때는 API를 먼저 빌드한다. 빌드 결과를 읽으므로 빌드가 낡으면 낡은 계약과 비교한다.

### CI

[.github/workflows/ci.yml](.github/workflows/ci.yml)이 PR과 `main` 푸시 때 Linux에서 `npm ci`, `npm run check`, Playwright E2E를 실행한다. DB와 secret을 사용하지 않으며 DB 통합 테스트는 실행하지 않는다. 이 검사가 통과하면 API 이미지를 빌드해 런타임 의존성, 비루트 실행, 512MB·0.1 CPU에서의 기동·health 응답·정상 종료를 확인한다. 이미지는 게시하지 않는다. 같은 PR의 이전 실행은 취소하고, `main` 푸시는 커밋마다 끝까지 실행한다. 작업별 실행 시간은 15분·10분으로 제한한다.

**문서만 바꾼 경우**(저장소 루트와 `docs/` 아래의 `.md`만) `check` 작업은 판별 테스트와 문서 링크 검사만 하고 `image` 작업은 건너뛴다. PR은 PR 전체의 변경으로, `main` 푸시는 직전 커밋과의 차이로 판별한다. 그 밖의 파일이 하나라도 있거나 판별하지 못하면 전체를 검사한다([ci-scope.mjs](scripts/ci-scope.mjs)). Markdown은 Prettier 대상이 아니다.

### GitHub Pages 배포

`main`에 올라간 커밋의 `check`와 `image` 작업이 모두 성공하면 CI가 web을 빌드해 `https://<계정>.github.io/business-core-erp/`에 배포한다. 문서만 바뀐 커밋은 배포하지 않는다. 절차와 판단 기준은 [09](docs/architecture/09-operations.md#github-pages-배포)에 있다.

저장소에서 한 번 설정한다. **병합하기 전에** 1번을 하지 않으면 배포 작업이 실패한다.

1. Settings → Pages → Build and deployment → Source를 **GitHub Actions**로 바꾼다.
2. API를 배포하기 전에는 변수를 만들지 않는다. 화면은 "API가 아직 연결되지 않았습니다"를 표시한다.

| 저장소 변수(Settings → Secrets and variables → Actions → Variables) | 용도 |
| --- | --- |
| `VITE_API_BASE_URL` | 공개 API의 `https` 주소. **secret이 아니며 번들에 공개된다** |
| `PAGES_BASE_PATH` | 기본 `/business-core-erp/`가 아닐 때만(사용자 도메인이면 `/`) |

변수를 바꾼 뒤에는 Actions → CI → Run workflow를 `main`에서 실행한다.

`build:pages`를 로컬에서 실행하면 `apps/web/dist`가 하위 경로 빌드가 된다. 이어서 `npm run e2e`만 실행하지 말고 `npm run test:e2e`를 쓴다. Git Bash는 `/`로 시작하는 환경 변수를 Windows 경로로 바꾸므로 `VITE_BASE_PATH`를 직접 줄 때는 CMD나 PowerShell을 쓴다.

### API 컨테이너

[Dockerfile](Dockerfile)은 API만 담는다. 이미지는 CI에서 검증한다([검증 기록](docs/architecture/10-verification-plan.md)).

```text
docker build -t erp-api .
docker run --rm --init -p 3000:3000 --memory=512m --cpus=0.1 erp-api
```

- `/health/live`는 200, `DATABASE_URL`이 없으면 `/health/ready`는 503이다.
- 설정은 실행 시 환경 변수로만 주입한다. 이미지에 `.env`를 넣지 않는다.

| 변수 | 컨테이너 기본값 | 비고 |
| --- | --- | --- |
| `PORT` | `3000` | 호스팅이 지정하면 그 값을 쓴다 |
| `NODE_OPTIONS` | `--max-old-space-size=384` | 512MB 인스턴스 기준. 메모리에 맞게 바꾼다 |
| `CORS_ORIGINS` | 없음(모두 거부) | web의 정확한 origin |
| `DATABASE_URL` | 없음 | 비밀값. 업무 계정(`erp_dev`) |
| `DATABASE_SSL` | `false` | TiDB는 `true` |
| `DATABASE_POOL_SIZE` | `3` | 배포 시 `5` 이하 |
| `API_DOCS_ENABLED` | `false` | |
| `HSTS_MAX_AGE` | 없음(붙이지 않음) | HTTPS로만 서비스할 때 초 단위. Render는 `31536000` |
| `RATE_LIMIT_PER_MINUTE` | `30` | IP당. `/health/live` 제외 |
| `TRUST_PROXY` | 없음(신뢰 안 함) | 프록시 주소·CIDR. 프록시 뒤에서는 설정해야 사용자별로 제한된다([04](docs/architecture/04-security-and-access.md#11-api-보안-기반)) |

### Render 배포

[render.yaml](render.yaml)이 이 Dockerfile을 Render Free에 배포하는 설정이다. `main`의 CI가 모두 통과한 커밋 중 API에 영향을 주는 변경만 자동 배포한다. 서비스 생성, 환경 변수, 실패 대응, 다른 호스팅으로의 이전은 [09](docs/architecture/09-operations.md#render-백엔드-배포)를 따른다.

- 생성 직후 Blueprint의 **Auto Sync를 No**로 바꾼다. 켜 두면 `render.yaml` 변경이 CI와 관계없이 반영될 수 있다.
- `DATABASE_URL`(`erp_dev`)은 Render Dashboard에 입력한다. root를 넣지 않는다.

### 환경 변수

기본값만으로 시작 화면과 `/health/live`가 동작한다. 바꿀 때만 [apps/api/.env.example](apps/api/.env.example), [apps/web/.env.example](apps/web/.env.example)을 같은 폴더의 `.env`로 복사한다.

API 문서 화면은 `API_DOCS_ENABLED=true`일 때 http://localhost:3000/api/docs 에서 열린다.

### DB

TiDB 인스턴스 1개, 논리 DB 1개를 집·회사·Render가 함께 사용한다. 로컬 MySQL과 DB 컨테이너는 사용하지 않는다. **이 DB에 쓰는 내용은 공개 시연과 공유된다.**

`npm run check`, `npm test`, `npm run test:e2e`는 DB에 접속하지 않는다. `DATABASE_URL`이 없으면 API는 기동하고 `/health/ready`는 503을 반환한다.

DB 통합 테스트는 접속 정보를 `apps/api/.env`(또는 셸 환경 변수)에 설정한 뒤 명시적으로 실행한다.

```text
npm run test:db
```

`identity-schema.db-test.ts`, `identity-login.db-test.ts`, `identity-session.db-test.ts`, `identity-operator.db-test.ts`는 인증 업무 테이블에 테스트 행을 쓰고 자기 행만 지운다. 나머지 연결 테스트는 TLS·인증서 검증, 서버 버전, DB 접근, 권한 조회, Prisma 타입, 연결 종료, `/health/ready` 응답을 읽기 전용으로 확인한다([검증 기록](docs/architecture/10-verification-plan.md)). `DATABASE_SSL=true`여야 하며, 이 값은 Prisma CLI의 인증서 검증도 켠다. 접속 계정은 root가 아니라 업무 계정(`erp_dev`)을 쓴다. 테이블이 생긴 뒤의 테스트는 [격리 규칙](docs/architecture/09-operations.md#6-데이터-격리)을 따른다.

### 인증정보

공유하는 인증정보는 SOPS 3.13.3과 age 1.4.0으로 암호화해 Private 저장소 `erp-secrets`에 둔다([ADR-0007](docs/adr/0007-credential-management-sops-age.md)). `erp-secrets`에는 업무 계정 `erp_dev`와 환경별 `JWT_SECRET`만 저장한다. `erp_dev`는 집·회사·Render가 함께 쓰고 `JWT_SECRET`은 환경마다 다르다([ADR-0010](docs/adr/0010-single-business-db-account.md), [보관 범위](docs/architecture/09-operations.md#보관-범위)). root는 관리자 작업과 수동 마이그레이션에만 쓰고 저장하지 않는다. 이 저장소에는 암호화 파일도 넣지 않는다.

1. SOPS와 age를 설치한다. Windows는 `winget install SecretsOPerationS.SOPS`, `winget install FiloSottile.age` 후 터미널을 새로 연다.
2. PC마다 키를 한 번 만든다. CMD 예: `mkdir "%APPDATA%\sops\age"` 후 `age-keygen -o "%APPDATA%\sops\age\keys.txt"`. 폴더나 키가 이미 있으면 그대로 쓴다.
3. 공개키만 `erp-secrets`의 `.sops.yaml` 수신자로 등록한다. 개인키는 옮기지 않는다.
4. 복호화한 파일을 만들지 않고 환경 변수로 주입해 실행한다.

```text
sops exec-env <erp-secrets의 암호화 .env 파일> "npm run test:db"
```

주입한 환경 변수는 `apps/api/.env`의 같은 항목보다 우선한다(Windows에서 더미 값으로 확인). 암호화 파일 주입은 집 PC에서만 확인했고([검증 기록](docs/architecture/10-verification-plan.md#2026-12-31-집-pc의-인증정보-암호화-파일-주입u5)), 회사 PC에서의 사용과 Linux 실행은 아직 검증하지 않았다. 로그인 API를 켜고 실행하는 방법은 [09의 인증 키](docs/architecture/09-operations.md#인증-키-만들기와-실행)를 따른다. 키 분실과 비밀번호 재발급은 [09 운영](docs/architecture/09-operations.md#11-인증정보와-db-계정)을 따른다.

## 문서

개발 규칙: [AGENTS.md](AGENTS.md) · 환경 구성 요약: [ERP_개발환경_구성요약.txt](ERP_개발환경_구성요약.txt)

| 설계 문서 | 내용 |
| --- | --- |
| [01 구조와 모듈](docs/architecture/01-structure-and-modules.md) | 모노레포, 모듈 경계, 의존성 |
| [02 API 계약](docs/architecture/02-api-contract.md) | 경로, 오류, 페이지, 버전 |
| [03 테넌시와 데이터](docs/architecture/03-tenancy-and-data.md) | 계층, 격리, 복합 키·FK |
| [04 보안과 권한](docs/architecture/04-security-and-access.md) | 관리자 분리, RBAC, 토큰, CORS·CSRF·XSS |
| [05 사용자 정의](docs/architecture/05-customization.md) | 유형·속성·정책과 고정 규칙 |
| [06 문서 수명주기](docs/architecture/06-document-lifecycle.md) | 채번, 상태, 부분 처리, 역거래, 감사 |
| [07 모듈 연계](docs/architecture/07-module-integration.md) | 원장 연계 계약 |
| [08 무결성](docs/architecture/08-financial-integrity.md) | 회계, 원가, 트랜잭션, 멱등성, 대사 |
| [09 운영](docs/architecture/09-operations.md) | 무료 자원, 배포, 백업·복원, 이전 |
| [10 검증 계획](docs/architecture/10-verification-plan.md) | 미검증 항목과 통과 기준 |
| [11 인증 상세 설계](docs/architecture/11-identity-design.md) | 계정, 세션, 권한, API·DB 계약, 구현 순서 |

| 결정 기록 | 내용 |
| --- | --- |
| [ADR-0001](docs/adr/0001-modular-monolith-monorepo.md) | 모듈러 모놀리스 |
| [ADR-0002](docs/adr/0002-tenant-isolation-composite-keys.md) | 테넌트 격리 |
| [ADR-0003](docs/adr/0003-auth-tokens-cross-site.md) | 토큰과 교차 사이트 세션 |
| [ADR-0004](docs/adr/0004-transactions-and-idempotency.md) | 트랜잭션과 멱등성 |
| [ADR-0005](docs/adr/0005-money-and-costing.md) | 금액과 원가 |
| [ADR-0006](docs/adr/0006-free-hosting-and-environments.md) | 무료 호스팅과 환경 |
| [ADR-0007](docs/adr/0007-credential-management-sops-age.md) | 인증정보 관리(DB 계정 부분은 ADR-0010이 대체) |
| [ADR-0008](docs/adr/0008-openapi-type-generation.md) | web의 API 타입 생성 |
| [ADR-0009](docs/adr/0009-render-deployment.md) | Render 배포 방식 |
| [ADR-0010](docs/adr/0010-single-business-db-account.md) | 단일 업무 DB 계정 |
| [ADR-0011](docs/adr/0011-logical-backup.md) | DB 논리 백업 방식과 보관 정책 |
| [ADR-0012](docs/adr/0012-migration-auth-relay.md) | root 마이그레이션의 로컬 인증 중계 |
| [ADR-0013](docs/adr/0013-logical-restore.md) | 논리 백업의 복원 방식 |
| [ADR-0014](docs/adr/0014-decimal-handling.md) | 금액·수량의 연산·비교·합계 처리 |
| [ADR-0015](docs/adr/0015-client-identification-for-rate-limit.md) | 요청 제한의 클라이언트 식별(제안) |

> 공개 시연 환경이 제공되면 합성 데이터만 사용한다. 실제 개인정보나 영업정보를 입력하지 않는다.
