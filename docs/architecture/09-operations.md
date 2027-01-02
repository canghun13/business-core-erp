# 09. 배포·자원 보호·백업·이전

상태: 설계(미구현). 단, 11절의 DB 계정 구성과 인증정보 도구 설치는 적용했다. 배경은 [ADR-0006](../adr/0006-free-hosting-and-environments.md), [ADR-0010](../adr/0010-single-business-db-account.md). 아래 외부 한도는 2026-12-30 공식 문서 확인 값이며 바뀔 수 있다. 계정의 실제 값은 미확인이다.

## 1. 구성

```text
브라우저 → GitHub Pages (정적 SPA)
        → Render Free (NestJS 컨테이너 1개) ─┐
집·회사의 개발 실행, DB 통합 테스트(명시 실행) ─┴→ TiDB Cloud Starter 인스턴스 1개, 논리 DB 1개
일반 자동 검사(로컬·CI) → DB 접속 없음
```

## 2. 알아야 할 무료 한도

| 항목 | 값 |
| --- | --- |
| TiDB Starter 무료 할당 | 인스턴스당 행 5GiB, 컬럼 5GiB, 월 5천만 RU. 초과 시 새 연결 거부 |
| TiDB 연결 | 동시 400, 30분 이상 유지된 연결은 끊길 수 있음, AWS 공개 엔드포인트 유휴 340초 |
| TiDB 트랜잭션 | 최대 30분 |
| Render Free | 0.1 CPU / 512MB, 워크스페이스당 월 750시간, 15분 유휴 시 중지(재기동 약 1분), 디스크 비영속, 일회성 작업 미지원 |

**개발·테스트·공개 시연이 하나의 DB와 RU·저장·연결 한도를 공유한다.** 개발 중의 쓰기와 대량 작업은 공개 시연에 바로 영향을 준다. 이 DB에 대량 데이터 생성과 부하 시험을 실행하지 않는다.

금지: 로컬 MySQL, DB 컨테이너, 추가 논리 DB, 전체 DB 초기화·삭제, 승인 없는 데이터 삭제·변경.

## 3. 비용 0원 원칙

- 결제 수단 등록과 spending limit 설정을 하지 않는다. 한도 초과는 과금이 아니라 중단이 되어야 한다.
- 유료 애드온, 영구 디스크, 별도 캐시·큐·모니터링 서비스를 쓰지 않는다.
- 잠들지 않게 하는 주기 ping을 만들지 않는다.

## 4. 연결 풀

- 인스턴스는 `erp-dev`, 논리 DB는 기존 `test`를 사용한다.
- TLS 설정은 경로마다 다르다. 앱(MariaDB 드라이버)은 `DATABASE_SSL=true`로 인증서와 호스트 이름을 검증한다. Prisma CLI는 URL에 `sslaccept=strict`가 없으면 TLS 없이 접속하므로 [prisma.config.ts](../../apps/api/prisma.config.ts)가 `DATABASE_SSL=true`일 때 붙인다.
- 두 경로 모두 **`DATABASE_SSL`이 정확히 `true`일 때만** TLS를 쓴다. 빠지거나 다른 값이면 TLS 없이 접속을 시도한다. TiDB Cloud는 거부하지만 서버가 허용하면 암호화 없이 연결되므로, DB에 접속하는 환경마다 값을 확인한다.

- API 프로세스당 풀 상한 5(환경 변수), 개발 실행은 3. 연결 한도는 모든 실행 위치가 공유한다.
- 유휴 연결은 300초에 폐기(`idleTimeout`, `minimumIdle: 0`).
- TiDB는 연결 최대 수명 5분을 권장하지만 현재 MariaDB 드라이버 풀에는 해당 옵션이 확인되지 않는다. 장시간 연결의 끊김 처리는 V2에서 검증한다.
- 연결 획득·쿼리 대기 시간을 제한하고 초과 시 503.
- 종료 신호 시 새 요청을 받지 않고 풀을 닫는다.

## 5. 요청 제한 (시작값)

| 대상 | 제한 |
| --- | --- |
| 비밀번호·토큰 확인 | 접속 주소당 분 20회, 계정당 분 5회와 [점진 지연](11-identity-design.md#8-요청-제한과-로그인-방어) |
| 세션 갱신·로그아웃 | 접속 주소당 분 120회 |
| 인증한 일반 API | 사용자당 분 120회 |
| 그 밖의 익명 요청 | 접속 주소당 분 30회 |
| 본문 크기 | 1MB(인증 경로 4KB) |
| 페이지 | 기본 20, 최대 100 |
| 조회 기간 | 원장·거래 최대 1년 |

익명 요청의 IP 제한과 본문 크기는 구현했다([04](04-security-and-access.md#11-api-보안-기반)). 로그인·사용자 제한과 묶음 분리는 인증과 함께 구현한다.

인스턴스가 하나이므로 메모리 기반으로 제한한다. 프록시 뒤의 IP는 `TRUST_PROXY`를 배포 환경에 맞게 설정해 얻는다. 파일 업로드는 초기 범위가 아니다.

web은 TanStack Query의 `staleTime`을 설정하고 자동 폴링·무분별한 재조회를 하지 않는다. 콜드 스타트 동안 안내 화면을 보여주며, 변경 요청은 같은 멱등 키로만 재시도한다.

## 6. 데이터 격리

DB가 하나이므로 시연·테스트 데이터는 **테넌트**로 분리한다.

| 구분 | 테넌트·식별자 | 규칙 |
| --- | --- | --- |
| 공개 시연 | 시연 전용 테넌트 | 합성 데이터만. 시연 계정은 제한 역할만 가진다 |
| 자동 테스트 | 테스트 전용 테넌트, 코드 접두어 `TEST-` | 실행마다 고유한 실행 ID를 붙인다 |
| 그 밖의 기존 데이터 | — | 테스트와 시드가 읽거나 바꾸지 않는다 |

- 테넌트가 없는 전역 테이블(사용자 등)의 테스트 행도 `test-` 접두어와 실행 ID로 식별한다.
- 테스트는 가능하면 트랜잭션을 롤백한다. 커밋이 필요한 동시성 테스트의 데이터는 테스트 테넌트에 만들고 아래 절차로 선택 정리한다.
- 시드는 대상 테넌트에 **없는 행만 추가**한다. 기존 행을 갱신·삭제하지 않는다.
- 시연 데이터의 초기화 작업은 두지 않는다. 훼손을 줄이기 위해 시연 계정의 쓰기 권한을 제한한다.
- 화면에 "실제 개인정보·영업정보를 입력하지 말 것"을 표시한다. 플랫폼 관리자 자격 증명은 공개하지 않고 자가 가입은 열지 않는다.

### 테스트 데이터 선택 정리

범용 정리 도구는 설계이며 아직 구현하지 않았다. [identity-schema.db-test.ts](../../apps/api/test/identity-schema.db-test.ts)는 자기 실행의 행만 아래 조건으로 지우며, 중간에 강제 종료되면 행이 남는다. 테스트 전용 테넌트의 데이터에 한해 원장을 포함한 삭제를 허용한다.

- 대상 테넌트는 생성할 때 **테스트 유형으로 표시**하고 이 값은 바꿀 수 없다. 유형 표시와 `TEST-` 접두어가 모두 맞아야 정리한다. 하나라도 다르면 중단한다.
- 정리 단위는 테넌트와 실행 ID를 명시해 고른다. 조건 없는 삭제, `TRUNCATE`, `DROP`은 쓰지 않는다.
- 먼저 대상 테이블별 행 수를 보여주고(dry-run), 확인 후 실행한다. 실행 중인 테스트의 데이터는 제외한다.
- 모든 삭제 조건에 `tenant_id`를 포함하고, 외래키의 자식부터 작은 묶음으로 지운다.
- 전역 테이블의 행은 `test-` 접두어와 실행 ID가 맞고 다른 테넌트가 참조하지 않을 때만 지운다.
- 실행자, 대상, 삭제 행 수를 테스트 테넌트 밖에 남는 기록으로 보존한다.
- 업무 계정의 원장 `DELETE` 권한을 제한하게 되면 정리를 어떤 권한으로 실행할지 V3에서 정한다.

## 7. 배포와 마이그레이션

- 런타임은 DML 전용 업무 계정을 쓰고, 마이그레이션만 root로 [수동 실행](#수동-마이그레이션)한다. 계정과 권한은 [11절](#11-인증정보와-db-계정)을 따른다.
- 적용은 `prisma migrate deploy`만 사용한다. `migrate dev`, `migrate reset`, `db push`는 사용하지 않는다(초기화 위험, shadow DB 필요).
- 마이그레이션 SQL은 DB를 만들지 않는 방식(이전 스키마와 새 스키마의 `prisma migrate diff`)으로 생성하고 검토한다. 이 절차는 V2에서 확인한다.
- 생성 SQL은 `-o <파일>`로 저장하고 다음을 검토·수정한다. Prisma 7.10.1은 테이블을 `utf8mb4_unicode_ci`로 만들므로 [03](03-tenancy-and-data.md#3-키-설계)의 `utf8mb4_bin`에 맞게 고친다. 필드 이름 변경은 `DROP COLUMN`과 `ADD COLUMN`으로 생성되어 값이 사라지므로 [데이터 보존](#데이터-보존과-복구) 절차로 바꾼다.
- 적용은 개발 PC에서 사람이 한 번에 하나씩 한다. CI, Render의 배포 단계, 앱 기동에서 자동 실행하지 않는다.
- 추가뿐 아니라 열 변경·제거와 데이터 변환도 허용한다. 조건은 아래의 데이터 보존과 복구 가능성이다.
- 순서: 백업 → 마이그레이션 → API 배포 → web 배포. 적용된 마이그레이션 파일은 수정하지 않는다.
- TiDB 공개 엔드포인트의 IP 허용 목록은 여러 실행 위치의 가변 IP 때문에 적용이 어려울 수 있다(확인 필요).

### 데이터 보존과 복구

DB가 하나이므로 스키마 변경은 배포 중인 API에 바로 영향을 준다.

| 단계 | 조건 |
| --- | --- |
| 계획 | 영향 테이블·행 수, 데이터 손실 가능성, 실패 시 복구 방법을 적는다 |
| 호환 | 확장 → 데이터 이전 → 전환 → 제거로 나눈다. 배포 중인 API가 동작하는 상태를 유지한다 |
| 백업 | 적용 직전에 대상 데이터를 포함한 백업을 만든다 |
| 이전 | 다시 실행해도 안전하게 작성한다. TiDB DDL은 묶어서 롤백할 수 없으므로 중간 실패 상태에서의 재개·복구를 정한다 |
| 검증 | 전후의 행 수·합계를 대조하고 [08](08-financial-integrity.md#8-원장-대사) 대사를 실행한다 |
| 제거 | 검증 후 별도 승인으로 수행한다 |

- 데이터를 잃거나 값을 바꾸는 변경(열·테이블 제거, 타입 축소, 일괄 갱신)은 **명시적 승인**이 필요하다.
- 백업 복원이 검증되지 않은 동안에는 백업만을 복구 수단으로 삼지 않는다. 원래 값을 DB 안의 기존 열이나 사본 테이블에 남기고, 그 사본의 제거도 승인 대상으로 한다.
- 확정 거래와 원장의 값은 마이그레이션에서도 의미를 바꾸지 않는다.

### GitHub Pages 배포

[ci.yml](../../.github/workflows/ci.yml)의 `pages-build`, `pages-deploy` 작업이다. 2026-12-31에 `main`(8658a94)에서 성공했다.

| 항목 | 방식 |
| --- | --- |
| 조건 | `main`의 push 또는 수동 실행이고, `check`·`image` 성공, 문서만 바뀐 것이 아님 |
| api만 바뀐 경우 | web도 다시 배포한다. 배포를 빠뜨리지 않기 위해 범위를 더 나누지 않는다 |
| 순서 역전 | 그사이 `main`에 코드가 더 올라왔으면 건너뛴다. 문서만 더 올라왔으면 배포한다. 배포는 한 번에 하나만 한다 |
| 권한 | 빌드는 `contents: read`, 배포만 `pages: write`·`id-token: write`. secret을 쓰지 않는다 |
| 공개 빌드 | [pages-build.mjs](../../scripts/pages-build.mjs)가 API 주소 형식, 자산 경로, `404.html`, [CSP](04-security-and-access.md#web-csp)의 위치와 `connect-src`·`script-src`, 인증정보로 보이는 문자열, 로컬 주소 잔존을 검사한다 |
| SPA 경로 | `404.html`은 `index.html`의 복사본이다. 직접 접근한 깊은 경로는 화면이 정상이어도 **HTTP 상태가 404**다 |

- API 주소(`VITE_API_BASE_URL`)는 CSP의 `connect-src`에도 들어간다. 주소를 바꾸면 web을 다시 빌드·배포해야 한다.
- 되돌리기: 문제 커밋을 `git revert`해 `main`에 올린다. 이전 실행을 다시 실행하면 위 조건 때문에 배포되지 않는다.
- 새 커밋의 검사가 실패하면 그 전 커밋의 배포도 건너뛰었을 수 있다. 수정 커밋이 통과하면 함께 배포된다.
- web을 먼저, API를 나중에 배포하는 순서가 되지 않게 한다. 계약이 바뀌면 [02](02-api-contract.md#6-openapi)의 호환 규칙을 따른다.
- 자체 서버에서는 `VITE_BASE_PATH`, `VITE_API_BASE_URL`로 `npm run build`하고 SPA fallback을 웹 서버에 설정한다. `404.html`에 의존하지 않는다.

### Render 백엔드 배포

결정은 [ADR-0009](../adr/0009-render-deployment.md), 설정은 [render.yaml](../../render.yaml)이다. 공개 API는 `https://business-core-erp-api.onrender.com`이다. 응답·CORS·헤더·요청 제한은 2026-12-31에 확인했다([검증 기록](10-verification-plan.md#2026-12-31-render-공개-환경-보안-검증)). 아래의 그 밖의 Render 동작은 문서로만 확인했다.

#### 배포 조건

| 항목 | 내용 |
| --- | --- |
| 대상 | `main` 브랜치, 저장소 루트의 Dockerfile, Free 플랜, `singapore` |
| 자동 배포 | 그 커밋의 GitHub 검사가 모두 통과한 뒤(`checksPass`). `success`, `skipped`, `neutral`이 통과다. 검사가 하나도 없거나 하나라도 실패하면 배포하지 않는다 |
| 배포 필터 | 이미지에 영향을 주는 파일(`buildFilter`)이 바뀐 때만. 문서·web만 바뀌면 배포하지 않는다. [.dockerignore](../../.dockerignore)에 파일을 추가하면 함께 고친다 |
| Pages와의 관계 | 같은 커밋의 `pages-build`·`pages-deploy`가 실패하거나 취소되면 API도 배포하지 않는다(실패·취소는 문서 확인, [U18](10-verification-plan.md#2027-01-01-pages-실패와-api-배포-관문u18)). `skipped`는 통과다. 이 관계는 작업이 모두 [ci.yml](../../.github/workflows/ci.yml) 한 곳에 있고 `continue-on-error`가 없는 데 의존하며, [ci-scope.test.mjs](../../scripts/ci-scope.test.mjs)가 확인한다 |
| 상태 점검 | `/health/live`. 5초 안의 2xx·3xx가 정상이다 |
| 마이그레이션 | 배포와 분리한다. 앱 기동과 Render의 배포 단계에서 실행하지 않는다 |

#### 환경 변수

| 변수 | 값 | 넣는 곳 |
| --- | --- | --- |
| `DATABASE_URL` | 업무 계정 `erp_dev`의 접속 문자열. 원본은 `erp-secrets`의 `dev.env` | Dashboard에 입력([복사 방법](#render에-접속값-넣기)). render.yaml, 이 저장소, 문서, 채팅에 적지 않는다 |
| `DATABASE_SSL` | `true` (인증서·호스트 이름 검증) | render.yaml |
| `DATABASE_POOL_SIZE` | `5` | render.yaml |
| `CORS_ORIGINS` | `https://canghun13.github.io` (경로·끝 `/` 없음) | render.yaml |
| `API_DOCS_ENABLED` | `false` | render.yaml |
| `HSTS_MAX_AGE` | `31536000`(초) | render.yaml([04](04-security-and-access.md#11-api-보안-기반)) |
| `TRUST_PROXY` | **설정하지 않는다.** [아래](#프록시와-요청-제한) | — |
| `PORT` | Render가 지정(기본 `10000`) | 설정하지 않는다 |
| `NODE_ENV`, `NODE_OPTIONS` | `production`, `--max-old-space-size=384` | Dockerfile |

- 비밀번호의 `@ : / ? # %` 등은 URL 인코딩한다. 계정 이름은 TiDB의 접두어를 포함한다.
- Render는 환경 변수를 Docker build 인자로도 전달한다. Dockerfile에서 비밀값을 `ARG`로 받지 않는다(현재 `ARG` 없음).
- root는 Render에 등록하지 않는다.

#### Render에 접속값 넣기

PowerShell에서 저장소 루트 기준으로 실행한다. 값은 화면에 출력되지 않고 클립보드에만 담긴다.

```powershell
sops exec-env ..\erp-secrets\dev.env 'node -e process.stdout.write(process.env.DATABASE_URL) | clip'
```

Dashboard의 Environment에서 `DATABASE_URL`에 붙여 넣고 재배포가 포함된 저장을 고른다. 끝나면 `Set-Clipboard -Value $null`로 비우고, 클립보드 기록을 켰다면 그 항목도 지운다. `/health/ready` 200만으로는 계정을 알 수 없으므로 Dashboard에서 계정 이름도 확인한다.

#### 서비스 생성

사용자가 직접 한다. 결제 수단을 등록하지 않는다. **생성 과정에서 결제 수단이나 유료 플랜을 요구하면 중단한다**(Free 생성에 카드가 필요한지는 문서에 없다).

1. **대상 `main` 커밋의 CI가 성공한 것을 확인한 뒤에만 생성한다.** `render.yaml`이 그 커밋에 있어야 한다. 검사가 실행 중이거나 실패했으면 진행하지 않는다. 최초 생성 때의 배포는 검사를 기다린다고 가정하지 않는다(문서에 없음).
2. `dev.env`를 복호화할 수 있는지 확인한다([보관 범위](#보관-범위)).
3. Render Dashboard에서 New → Blueprint를 고르고 이 저장소만 접근을 허용해 연결한다.
4. 표시된 내용이 서비스 1개, Free, Singapore인지 확인하고 `DATABASE_URL`을 [입력](#render에-접속값-넣기)한다. **리전은 생성 후 바꿀 수 없다.** `sync: false` 값은 처음 만들 때만 묻는다. 이후에는 서비스의 Environment에서 고친다.
5. 생성 직후 Blueprint의 Settings에서 **Auto Sync를 No**로 바꾼다.
6. 서비스의 Auto-Deploy가 "After CI Checks Pass"인지 확인한다.
7. 배정된 주소로 확인한다. `/health/live` 200, `/health/ready` 200.
8. GitHub 저장소 변수 `VITE_API_BASE_URL`에 그 주소를 넣고 CI를 `main`에서 수동 실행한다([Pages 배포](#github-pages-배포)). 주소를 추측해 미리 넣지 않는다.

**Blueprint Manual sync는 `render.yaml`을 바꾼 때에만 필요하다.** Auto Sync가 꺼져 있어 누르지 않으면 바뀐 설정(환경 변수 등)이 서비스에 반영되지 않는다. 코드·Dockerfile만 바꾼 변경은 자동 배포 대상이며 sync가 필요 없다. `render.yaml`을 바꾼 경우에는 `main`의 CI 통과를 확인하고 sync한 뒤 값이 반영됐는지 확인한다. **수동 배포(Manual Deploy, Manual sync)는 대상 `main` 커밋의 CI 성공을 확인한 뒤에만 실행한다.** Render가 검사를 대신 확인한다고 가정하지 않는다. 배포 대상 커밋이 확인한 커밋과 같은지도 본다.

#### 실패 대응

| 증상 | 확인 | 대응 |
| --- | --- | --- |
| 배포가 시작되지 않음 | 커밋의 검사 결과, 배포 필터에 해당하는 변경인지 | 검사를 고치거나 Manual Deploy(CI 성공 확인 후) |
| Pages 작업이 실패·취소돼 API가 배포되지 않음 | 실패한 커밋에 배포 필터 대상 변경이 있었는지, Render의 배포 커밋 | 원인을 고친 뒤 **API에 배포할 변경이 남았는지 확인한다.** 수정 커밋이 배포 필터 밖만 바꾸면 자동 배포되지 않을 수 있다(미확인). 남았으면 대상 `main` 커밋의 CI 성공을 확인하고 Manual Deploy |
| 빌드 실패 | Render의 빌드 로그. CI의 `image` 작업과 비교 | 코드 수정. 무료 빌드 시간을 쓰므로 같은 빌드를 반복하지 않는다 |
| 상태 점검 실패로 배포 취소 | 런타임 로그, `PORT` 바인딩, 메모리 | 15분 안에 정상이 안 되면 취소되고 기존 인스턴스가 유지된다(문서 확인) |
| **프로세스 장애**: `live`가 응답 없음 | 로그의 종료·메모리 초과 | Render가 재시작한다. 반복되면 [되돌린다](#되돌리기와-자동-배포-재개) |
| **DB 장애**: `live` 200, `ready` 503 | 로그의 `reason`: `NETWORK`, `TLS`, `AUTHENTICATION`, `UNKNOWN` | 재배포하지 않는다. 접속 문자열, TiDB 상태·무료 한도를 확인한다. `reason`이 없으면 `DATABASE_URL`이 없는 것이다 |
| 기동 직후 종료 | `DATABASE_URL 형식`, `CORS_ORIGINS`, `TRUST_PROXY` 오류 메시지 | 해당 변수를 고친다. 메시지에 접속 문자열은 나오지 않는다 |
| 모든 무료 서비스 중지 | 월 사용 시간·전송량 소진 | 다음 달까지 기다린다. 결제 수단을 등록하지 않는다 |

#### 되돌리기와 자동 배포 재개

Rollback 관련 동작은 Render 문서([Rollbacks](https://render.com/docs/rollbacks), [Deploys](https://render.com/docs/deploys))로만 확인했고 실행해 보지 않았다([U19](10-verification-plan.md#2027-01-01-render-rollback과-자동-배포-재개u19)).

기본은 문제 커밋을 `git revert`해 `main`에 올리는 것이다. 검사를 거치고 web과 API가 함께 맞춰진다. 급할 때만 아래 방법을 쓴다.

| 방법 | 환경 변수 | 빌드 | 자동 배포 |
| --- | --- | --- | --- |
| Rollback | **대상 배포 때의 값으로 돌아간다** | 하지 않음(이전 산출물) | 꺼진다 |
| Manual Deploy → Deploy a specific commit | 저장된 현재 값 | 다시 빌드(빌드 시간 사용) | 꺼진다(CLI·API 호출은 유지) |

> **2027-01-01 01:23 UTC(`e04b17b`의 계정 전환 재배포)보다 앞선 배포로 Rollback하지 않는다.** 그때의 `DATABASE_URL`은 root다. 그보다 앞선 코드가 필요하면 Deploy a specific commit을 쓴다.

Rollback 대상은 한 번 Live였던 배포이며 산출물이 남아 있어야 한다. Free 서비스의 산출물은 현재 Live가 아니면 만든 지 7일 뒤 만료되고, Hobby 워크스페이스는 직전 5개까지 보관한다. 만료됐으면 `git revert`한다.

**절차** (Dashboard에서 사용자가 실행한다)

1. 대상 배포의 커밋과 시각을 확인한다. 위 시각 이후인지, 지금의 web이 쓰는 API 계약과 DB 스키마에 맞는지 본다.
2. Deploys에서 Rollback한다. **실패해도 자동 배포는 꺼진다.**
3. `/health/live`와 `/health/ready`가 200인지, Environment의 접속 계정 이름이 `erp_dev`인지 확인한다(값을 복사·기록하지 않는다).
4. 복귀 전까지 **Blueprint Manual sync를 누르지 않는다.** `render.yaml`의 `autoDeployTrigger: checksPass`가 꺼 둔 설정을 덮어써 문제 커밋이 다시 배포될 수 있다.

**최신 버전으로 복귀**

1. 수정 또는 `git revert`를 PR로 `main`에 병합하고, **그 커밋의 CI 성공**과 배포 대상 파일의 반영을 확인한다.
2. Settings의 Auto-Deploy를 **After CI Checks Pass**로 되돌린다. Render는 연결 브랜치의 최신 커밋을 다시 배포한다. 즉시인지 다음 push인지, 이때 검사를 보는지는 문서에 없으므로 **`main`이 정상일 때만 켠다.**
3. 배포가 시작되지 않으면 검사를 다시 확인한 뒤 Manual Deploy → Deploy latest commit을 실행한다.
4. 배포 커밋이 `main`의 확인한 커밋인지, `/health/live`·`/health/ready`와 공개 화면이 정상인지, Auto-Deploy가 켜져 있는지 확인한다. Rollback 뒤의 일반 배포는 저장된 현재 설정을 다시 적용한다.

**주의**

- Manual Deploy, deploy hook, API, Rollback, Blueprint sync가 CI 검사를 확인한다는 설명은 문서에 없다. **확인하지 않는 것으로 보고** 사람이 먼저 확인한다.
- Rollback은 Pages를 되돌리지 않는다. API만 과거로 가면 새 web이 없는 API를 부를 수 있다. web도 되돌리려면 `git revert`가 필요하다.
- DB 스키마와 데이터는 되돌아가지 않는다. 마이그레이션이 생기면 되돌릴 대상 코드가 현재 스키마에서 동작하는지 먼저 확인한다([데이터 보존과 복구](#데이터-보존과-복구)).
- Free에서 Rollback을 쓸 수 있고 별도 요금 설명은 없다. 다시 빌드하는 복구는 월 500분의 빌드 시간을 쓰며, 결제 수단이 없으면 소진 뒤 새 빌드가 그달 말까지 막힌다.

#### 무료 자원 보호

| 자원 | 조치 |
| --- | --- |
| 메모리 512MB | heap 상한 384MB, 본문 1MB, 요청 제한의 키 상한 |
| 0.1 CPU | `HEALTHCHECK`·주기 작업 없음. 비밀번호 해시 비용은 인증 구현 때 측정한다(V6) |
| DB 연결 | 풀 5, 처음 쿼리할 때 연결, 유휴 300초에 폐기. 배포 중에는 두 인스턴스가 잠시 겹친다 |
| DB 통신량(RU) | 기동과 `/health/live`는 DB를 조회하지 않는다. `/health/ready`는 배포 확인·장애 확인 때만 부른다 |
| 월 750시간 | 워크스페이스의 모든 Free 서비스가 함께 쓴다. 서비스 1개만 둔다 |
| 빌드 500분/월 | 배포 필터로 불필요한 빌드를 줄인다 |

- 15분 동안 요청이 없으면 중지하고 다음 요청에서 약 1분 걸려 깨어난다. **강제로 깨워 두는 ping을 만들지 않는다.** 상태 점검이 절전에 영향을 주는지는 문서에 없다.
- 성능은 **절전 복귀 시간과 정상 실행 응답 시간을 따로** 기록한다. 복귀 직후의 첫 요청을 정상 성능에 섞지 않는다(V6).
- 종료: 새 인스턴스로 전환한 뒤 `SIGTERM`을 보내고 30초 안에 끝나지 않으면 강제 종료한다(문서 확인). 앱은 새 연결을 닫고 DB 풀을 해제한다.

#### 절전 해제 중의 web 연결

시작 화면은 `/health/live`가 `{"status":"ok"}`를 돌려줄 때까지 안내를 유지하며 다시 시도한다([health.ts](../../apps/web/src/shared/api/health.ts)). `/health/ready`는 DB를 조회해 RU를 쓰므로 부르지 않는다. 따라서 "API 정상"은 DB 연결을 뜻하지 않는다.

| 항목 | 값 | 근거 |
| --- | --- | --- |
| 전체 대기 상한 | 120초 | Render 문서의 "약 1분"에 여유를 둔 값. 성능 목표가 아니다 |
| 한 번의 시도 | 최대 60초(남은 시간 이내) | 앞단이 깨어날 때까지 요청을 붙잡는 경우 |
| 간격 | 2, 4, 8초 뒤 10초 | 빠르게 실패해도 화면당 최대 14회 |
| 다시 시도 | 네트워크 오류, 시간 초과, 429·502·503·504, API 응답이 아닌 200 | |
| 즉시 실패 | 그 밖의 오류 상태 | 기다려도 낫지 않는다 |

- 요청은 한 번에 하나이며, 화면을 벗어나면 요청과 대기를 취소한다. 상한 뒤에는 자동으로 다시 부르지 않고 **다시 시도** 버튼이 같은 절차를 새로 시작한다.
- CORS 헤더가 없는 응답은 브라우저에서 네트워크 오류가 되어 상태 코드를 읽을 수 없다. 절전 해제, 서버 중지, CORS 설정 오류를 구분하지 못하므로 상한까지 낫지 않으면 장애로 본다. 상태 코드별 구분은 CORS 헤더가 있는 응답에만 적용된다.
- 열어 둔 화면의 주기 확인이나 keepalive가 아니다. 성공하면 요청을 멈춘다.
- 운영 절전 복귀는 `c514c4b`에서 한 번 성공을 확인했다([10](10-verification-plan.md#2026-12-31-운영-절전-복귀와-자동-배포-관찰u20u16)). 요청 한 번이 응답을 받아 503·429 재시도 경로는 운영에서 검증되지 않았다.

#### 프록시와 요청 제한

`TRUST_PROXY`가 비어 있는 현재, **서로 다른 네트워크의 사용자가 분당 30회를 함께 쓴다**(`/health/live` 제외, 2026-12-31 두 네트워크로 확인). 위조를 허용하는 것보다 안전해 검증 전에는 그대로 둔다. U9를 해결하기 전에는 [공개 로그인을 켜지 않는다](11-identity-design.md#공개-로그인-차단u9)(V6).

#### 프록시 주소와 전달 헤더 검증

**결론(2026-12-31):** 전달 구조는 한 차례 관찰했으나 신뢰 범위는 확정하지 않았다. `TRUST_PROXY`와 요청 제한 정책은 바꾸지 않는다. [U9](10-verification-plan.md#2-2-미해결-사항)는 미해결이다.

##### 관찰 결과

임시 진단([PR #14](10-verification-plan.md#2026-12-31-render-프록시-운영-진단))으로 한 프로세스에서 14건을 봤다. 진단 코드와 환경 변수는 제거했다.

| 위치(소켓에 가까운 순서) | 관찰 |
| --- | --- |
| 소켓 | IPv4 loopback. 모든 요청이 같음 |
| XFF 1 | 사설 IPv4. 요청마다 다름 |
| XFF 2 | Cloudflare 게시 대역 IPv4. 요청마다 다름 |
| XFF 3 | 공인 IPv4. 클라이언트 후보 |
| XFF 4 | 위조해 보낸 표시값(위조 요청만). 왼쪽에 그대로 남음 |

| 헤더 | 관찰 |
| --- | --- |
| `CF-Connecting-IP` | 14건 모두 XFF 3과 일치. 클라이언트가 위조해 보낸 요청은 앱에 오기 전에 **403** |
| `True-Client-IP` | XFF 3과 일치. 위조해 보낸 값은 XFF 3의 값으로 바뀜 |
| `X-Real-IP` | 위조해 보낸 값이 앱에 전달되지 않음 |
| `Forwarded` | 위조해 보낸 값이 **그대로 전달됨**. 쓰지 않는다 |

##### 공식 근거

| 근거 | 내용 |
| --- | --- |
| [Cloudflare HTTP 헤더](https://developers.cloudflare.com/fundamentals/reference/http-headers/) | `CF-Connecting-IP`는 Cloudflare에 접속한 클라이언트 IP다. XFF는 뒤에 덧붙이며, 클라이언트가 넣은 항목은 믿을 수 없다 |
| 같은 문서, Workers | 다른 zone으로 가는 Worker 요청의 `CF-Connecting-IP`는 고정 주소 `2a06:98c0:3600::103`이다. 같은 zone의 값은 Worker가 바꿀 수 있다 |
| [Cloudflare 오류 1000](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1000/) | 요청에 `CF-Connecting-IP`가 있으면 차단 원인이 된다(상태 코드는 적혀 있지 않음) |
| [True-Client-IP](https://developers.cloudflare.com/network/true-client-ip-header/) | Enterprise 기능이다. 클라이언트가 보낸 값의 처리는 적혀 있지 않다 |
| [Pseudo IPv4](https://developers.cloudflare.com/network/pseudo-ipv4/) | 덮어쓰기 설정이면 IPv6 클라이언트의 `CF-Connecting-IP`가 가짜 IPv4가 된다 |
| [Render DDoS](https://render.com/docs/ddos-protection) | Cloudflare를 뒤에서 사용한다. **모든 요청이 거친다거나 어떤 헤더를 전달한다는 설명은 없다** |
| [Render Free](https://render.com/docs/free) | Free 웹 서비스는 사설망 요청을 **받을 수 없다** |

##### 신뢰 설정별 Fastify 동작

설치된 Fastify 5.12.10에 관찰한 구조를 문서용 주소로 재현했다. 같은 클라이언트의 요청 3건이다.

| `TRUST_PROXY` | `request.ip` | 결과 |
| --- | --- | --- |
| 미설정(현재) | 셋 다 loopback | 모두가 한도를 함께 씀 |
| `loopback` | 요청마다 다른 사설 주소 | **제한이 사실상 사라짐** |
| `loopback,uniquelocal` | 요청마다 다른 Cloudflare 주소 | **제한이 사실상 사라짐** |
| `loopback,uniquelocal,<Cloudflare 대역>` | 셋 다 클라이언트 주소, 앞의 위조 값 무시 | 동작하지만 아래 이유로 채택하지 않음 |

**일부만 신뢰하는 설정은 미설정보다 나쁘다.** 마지막 방식은 사설 대역 전체를 믿어야 하고, 변하는 Cloudflare 대역 목록을 관리해야 하며, Render가 그 구조를 보증하지 않는다. hop 수 방식은 설치된 Fastify가 지원하지 않는다.

##### 권장 방안 (미구현)

앞단이 덮어쓰는 **단일 헤더**를 설정으로 지정해 요청 제한의 키로 쓴다. 구현하려면 ADR과 승인이 필요하다.

| 항목 | 설계 |
| --- | --- |
| 설정 | 헤더 이름과, 그 헤더를 읽을 소켓 주소를 환경 변수로 받는다. 기본은 둘 다 없음(현재 동작). Render 후보 값은 `cf-connecting-ip`, `loopback` |
| 조건 | 소켓 주소가 지정 범위이고 값이 주소 하나일 때만. 그 밖에는 소켓 주소를 쓴다(한도를 함께 쓰는 쪽으로 실패) |
| 키 | 기존 규칙. IPv4는 주소, IPv6은 /64 |
| 거부 | 이름이 `x-forwarded-for`, `forwarded`이거나 소켓 범위가 없는 설정은 기동 실패 |
| 다른 호스팅 | 설정하지 않으면 `TRUST_PROXY` 방식 그대로다. 앞단이 헤더를 덮어쓰지 않는 서버에서 켜면 위조로 우회된다 |

채택 전 조건:

1. Render에 아래를 문의해 답을 받는다(식별 정보 없이 물을 수 있다).
   - Free 웹 서비스의 모든 공개 요청(`onrender.com`, 사용자 도메인)이 Cloudflare를 거치는가
   - 앱에 도달하는 `CF-Connecting-IP`는 항상 앞단이 정하며 클라이언트 값이 남지 않는가
   - 앱의 접속 주소가 loopback인 것은 유지되는 구조인가
2. 배포한 뒤 아래 3단계 방식의 위조 방어 검사를 통과한다.

답을 받지 못하면 현재 설정을 유지하고 [공개 로그인을 켜지 않는다](11-identity-design.md#공개-로그인-차단u9).

##### Render 문의

Render 지원 채널에 아래 문안을 보낸다. 계정·서비스 이름, 주소, IP를 넣지 않는다. **아직 보내지 않았다.**

```text
Subject: Reliable client IP identification on Free web services

We need to rate-limit requests per client on a Free web service and do not want
to trust any header a client can control. Could you confirm:

1. Does every public request to a Free web service (onrender.com and custom
   domains) pass through Cloudflare?
2. Is the CF-Connecting-IP header that reaches the app always set by your edge,
   so that a client-supplied value can never survive?
3. Is it a stable part of the platform that the app sees the connecting socket
   address as loopback?
4. If CF-Connecting-IP is not the supported way, what method do you officially
   support for identifying the real client IP?
```

남는 위험: 유료 플랜이나 같은 작업 공간의 다른 서비스가 생기면 사설망에서 헤더를 만들 수 있으므로 다시 검토한다. 구조가 바뀌어 헤더가 사라지면 한도 공유로 돌아간다.

##### 현재 동작 확인 (코드·설정 변경 없음)

없는 경로는 DB를 조회하지 않고 요청 제한에 포함된다. 네트워크 A에서 아래 명령을 실행한다(CMD·PowerShell·bash 공통).

```text
node -e "(async()=>{const u='https://business-core-erp-api.onrender.com/api/v1/proxy-check';for(let i=1;i<=31;i++){const r=await fetch(u);if(r.status===429){console.log('429 at',i,'retry-after',r.headers.get('retry-after'));return}}console.log('no 429')})()"
```

`429 at N retry-after S`가 나오면 S초 안에 다른 공인 IP의 네트워크 B(휴대전화, Wi-Fi 끔)에서 같은 주소를 연다. 화면의 `status`가 429면 구분되지 않는 것이다. S가 30보다 작으면 S초를 기다려 다시 한다.

##### 설정을 바꾼 뒤의 확인

- 네트워크 A가 429가 된 상태에서도 B는 404다.
- A에서 `X-Forwarded-For`, 식별에 쓰는 헤더를 요청마다 다르게 위조해도 429가 유지되거나 요청이 거부된다.

하나라도 실패하면 설정을 지우고 원인을 다시 확인한다. 금지: 모두를 믿는 값(`true`, `/0`, hop 수), 추측한 대역, IP·인증 헤더·쿠키의 기록, 상시 상세 로그.

#### 다른 Docker 호스팅으로 이전

1. `docker build -t erp-api .`로 같은 이미지를 만든다.
2. 위 환경 변수를 그 호스팅의 secret 기능으로 넣는다. `PORT`가 다르면 지정한다. 메모리에 맞게 `NODE_OPTIONS`를 바꾼다.
3. HTTPS와 상태 점검(`/health/live`)을 설정하고, 종료 유예를 확보한다. `TRUST_PROXY`는 그 호스팅의 프록시에 맞춘다.
4. 새 주소에서 `live`, `ready`, CORS를 확인한 뒤 `VITE_API_BASE_URL`을 바꿔 web을 다시 배포한다.
5. 확인 후 Render 서비스를 중지하고 비밀번호를 재발급한다. 자동 배포와 CI 게이트는 새 호스팅에서 다시 구성한다. `render.yaml`은 쓰지 않는다.

DB까지 옮길 때는 [9절](#9-서버-이전)의 순서를 따른다.

## 8. 백업과 복원

- TiDB 무료 Starter 자동 백업은 **보관 1일**, 새 인스턴스로의 스냅샷 복원만 가능하고 사용자·권한은 복원되지 않는다. 이것만으로는 부족하다.
- 논리 백업(SQL dump)을 [별도로](#논리-백업) 만든다([ADR-0011](../adr/0011-logical-backup.md)). 실제 DB의 첫 백업은 2027-01-01에 **테이블이 없는 상태**에서 확인했다([U1](10-verification-plan.md#2027-01-01-실제-tidb-백업-검증u1)).
- 시점: 마이그레이션 전 필수, 그 외 주 1회.
- 덤프는 암호화해 저장소 밖에 보관한다. 공개 저장소의 커밋·Actions artifact에 올리지 않는다. 절차는 [아래](#덤프의-암호화와-무결성)를 따른다.
- 계정 생성·권한 SQL과 환경 변수 목록을 문서로 관리한다. 비밀번호는 문서에 적지 않고 [11절](#11-인증정보와-db-계정)의 암호화 파일로 관리한다.
- 복원 연습에 쓸 별도 DB가 없다. 덤프의 생성 성공, 파일 무결성, 테이블·행 수를 확인하며 2027-01-02에 시험 백업(4개 테이블 14행)을 빈 DB에 적재해 **복원을 확인했다**([U1](10-verification-plan.md#2027-01-02-u1-실제-복원과-동시-쓰기-검증)). 업무 스키마의 복원은 **미검증**이고, 업무 데이터가 생기면 같은 DB에서 연습할 수 없다. 실제 복원은 별도 승인 후 [아래 절차](#복원)로 수행하고 [08](08-financial-integrity.md#8-원장-대사) 대사를 실행한다.
- 기존 DB 위에 덮어쓰는 복원은 하지 않는다.

### 덤프의 암호화와 무결성

더미 파일로 확인한 절차다([기록](10-verification-plan.md#2027-01-01-백업복원-검토u1)).

1. 덤프 파일의 SHA-256을 기록한다.
2. 집·회사 PC의 age **공개키 둘 다**를 수신자로 암호화한다: `age -r <공개키1> -r <공개키2> -o <파일>.age <파일>`. 파일이 여러 개면 하나로 묶은 뒤 암호화한다.
3. 암호문의 SHA-256도 기록해 따로 둔다. 공개키를 아는 누구나 복호화되는 파일을 만들 수 있으므로 age만으로는 만든 사람을 알 수 없다.
4. 복호화해 1의 값과 같은지 확인한 뒤 평문을 지운다.

- **`-o`를 쓴다.** Windows PowerShell 5.1의 `>`는 암호문을 깨뜨려 복호화할 수 없게 한다.
- **복호화의 종료 코드가 0이 아니면 출력 파일을 버린다.** 변조·잘린 파일은 실패하면서도 앞부분의 평문을 남긴다. 복호화 결과를 DB에 바로 파이프하지 않는다.
- 두 PC의 개인키를 모두 잃으면 백업을 열 수 없다. 키를 교체해도 옛 백업은 옛 키로 암호화된 상태다.

### 논리 백업

| 구분 | 역할 | 한계 |
| --- | --- | --- |
| TiDB 자동 백업 | 최근 하루 안의 장애를 새 인스턴스로 복원 | 보관 1일, 인스턴스를 삭제하면 되살릴 방법이 안내되지 않음, 다른 서버로 옮길 수 없음 |
| 논리 백업 | 마이그레이션·실수에 대비한 장기 사본, MySQL 이전의 입력 | 사람이 실행, 덤프 중 DDL 금지, 복원은 시험 데이터로만 확인 |

도구는 MySQL 8.4의 `mysqldump`([받는 법](#mysqldump-받는-법))와 age, 실행은 [backup-db.mjs](../../scripts/backup-db.mjs)다. 계정은 `erp_dev`만 쓴다. 권한이 모자라면 root로 바꾸지 않고 중단해 다시 정한다.

#### 덤프의 일관성과 조건

덤프는 접속 직후 고정한 시점(`tidb_snapshot`)을 읽으므로 **DB 쓰기를 멈추지 않고 실행한다.** TiDB에서는 `mysqldump`의 `--single-transaction`이 `UNLOCK TABLES` 때문에 실패해 이 방식을 쓴다([기록](10-verification-plan.md#2027-01-01-tidb-스냅샷-백업-실제-확인u1)). 덤프 중의 쓰기가 결과에서 빠지고 테이블 사이가 맞는 것은 [시험 테이블로 확인했다](10-verification-plan.md#2027-01-02-u1-실제-복원과-동시-쓰기-검증).

- **덤프 중에는 DDL을 실행하지 않는다**(마이그레이션 포함). 스크립트는 이를 검사하지 않는다.
- 덤프는 GC 보존(기본 10분) 안에 끝나야 한다. 시점이 그보다 오래되면 실패한다.
- 스냅샷 설정이 거부되면 접속이 실패해 백업을 만들지 않는다. 스냅샷 없이 계속하지 않는다.
- 백업 시점(시작 1초 전) 뒤의 쓰기는 백업에 없다.

#### 실행

저장소 루트에서 실행한다. PowerShell 예시다.

```powershell
$env:ERP_BACKUP_DIR = '../erp-backups'   # Git 작업 폴더 밖의 이미 있는 폴더
$env:ERP_BACKUP_RECIPIENTS = '<공개키1>,<공개키2>'   # erp-secrets의 .sops.yaml에 있는 두 PC의 공개키
npm run backup:db -- --check
sops exec-env ../erp-secrets/dev.env "npm run backup:db -- --kind weekly"
```

위험 변경 전에는 `--kind pre-change --label <마이그레이션 이름>`를 쓴다. `--check`는 도구 탐색과 버전만 확인하며 접속 값을 읽지 않는다.

| 환경 변수 | 내용 |
| --- | --- |
| `ERP_BACKUP_DIR` | 필수, 기본값 없음. Git 작업 폴더 안이면 거부한다 |
| `ERP_BACKUP_RECIPIENTS` | 백업에 필수. age 공개키 둘 이상(쉼표 구분) |
| `ERP_AGE_IDENTITY` | `--inspect`에 필수. 이 PC의 age 개인키 파일 위치(SOPS 기본 위치는 Windows `%AppData%\sops\age\keys.txt`, Linux `~/.config/sops/age/keys.txt`) |
| `ERP_MYSQLDUMP`, `ERP_AGE` | 선택. 없으면 `../erp-tools/mysql-8.4/bin/`과 `PATH`에서 찾는다 |

상대 경로는 저장소 루트 기준이다.

#### 스크립트가 하는 일

1. `DATABASE_URL`을 읽는다. `erp_dev`가 아니면 접속하지 않는다.
2. 비밀번호는 **`mysqldump` 자식의 `MYSQL_PWD`**로만 넘긴다. `DATABASE_URL`은 자식에게 넘기지 않고 `age`에는 둘 다 넘기지 않는다. 호스트와 계정 이름은 명령 인자에 보인다.
3. `mysqldump` 옵션은 둘로 나눠 둔다. `--force`는 쓰지 않는다.
   - 공통(MySQL 호환): `--no-defaults --no-login-paths --ssl-mode=VERIFY_IDENTITY --ssl-ca=<CA 파일> --no-tablespaces --skip-lock-tables --skip-triggers --set-gtid-purged=OFF --column-statistics=0 --skip-extended-insert`
   - TiDB 전용: `--init-command=SET SESSION tidb_snapshot = NOW(6) - INTERVAL 1 SECOND`. 거부되면 접속이 실패해 백업을 만들지 않는다. 시점이 GC 보존(기본 10분)보다 오래되면 실패하고, 백업 시작 직전 1초의 쓰기는 들어가지 않는다. **MySQL로 옮기면** 이 옵션을 `--single-transaction`으로 바꾸고 다시 검증한다.
4. 출력은 파일로 쓰지 않고 `age`의 표준 입력으로 바로 잇는다.
5. 두 프로세스의 종료 코드 0, 파이프 오류 없음, 마지막 줄 `-- Dump completed`일 때만 `.partial`을 최종 이름으로 바꾸고, 체크섬 파일을 함께 만든다. 같은 이름은 덮어쓰지 않는다.
6. 오류와 경고 출력에서 접속 문자열, 비밀번호, 호스트, 계정 접두어, IP를 가린다.

- 파일은 `erp-<UTC>-weekly.sql.age` 또는 `erp-<UTC>-pre-change-<이름>.sql.age`와 `<같은 이름>.sha256`이다. 체크섬 파일의 첫 줄은 암호문(`sha256sum -c`로 확인), 주석 줄은 평문의 SHA-256이다.
- 한 폴더에서 하나만 실행한다(`erp-backup.lock`). 강제 종료로 남은 `.partial`과 CA 임시 폴더는 다음 실행이 지운다. 백업이 실행 중이 아닌데 거부되면 잠금 파일을 확인해 지운다.
- PC의 age 키는 양자내성 하이브리드 키(`age1pq1…`)라 이를 지원하는 age가 필요하다(1.4.0에서 확인).
- 범위는 논리 DB의 테이블 스키마와 데이터(마이그레이션 기록 테이블 포함)다. 계정·권한·환경 변수와 `CREATE DATABASE`는 들어가지 않는다.

#### 백업 뒤 확인

```powershell
$env:ERP_AGE_IDENTITY = "$env:APPDATA\sops\age\keys.txt"
npm run backup:db -- --inspect ../erp-backups/<파일>.sql.age
```

암호문·평문의 SHA-256, 완료 표시를 확인하고 테이블별 행 수를 센다. 복호화 결과는 파일로 쓰지 않는다. 스크립트는 DB와 비교하지 않는다. **행 수를 DB에서 따로 센 값과 맞춰 보려면 그동안 쓰기가 없어야 한다.** 쓰기가 있으면 차이가 날 수 있다.

#### 보관

- 두 PC 각각의 Git 작업 폴더·클라우드 동기화 폴더 밖 전용 폴더에 같은 사본을 둔다. `.sql.age`와 `.sha256`을 함께 USB처럼 사용자가 직접 옮기고, 받은 PC에서 `--inspect`(또는 `sha256sum -c`)로 확인한다. `erp-secrets`와 공개 저장소에 넣지 않는다.
- 주간 백업은 최근 4개, 위험 변경 전 백업은 **그 변경의 검증 후 30일**까지 남긴다. 검증한 날은 `<백업 파일>.verified`에 `YYYY-MM-DD` 한 줄로 직접 적는다. 이 파일이 없으면 계속 보관한다.
- `npm run backup:db -- --retention`은 보관 대상과 정리 후보를 보여 주기만 한다. **자동 삭제는 하지 않는다.** 체크섬이 없거나 다른 파일은 "확인 필요"로 표시하고 4개에 세지 않는다.
- 주기 실행을 자동화하지 않는다.
- 한 PC가 고장 나면 다른 PC의 사본과 키로 연다. 새 PC의 키는 [11절](#age-키-분실유출)에 따라 추가하되, **옛 백업은 옛 수신자로만 열린다.**

**백업 시점:** 주 1회, 모든 마이그레이션 직전(첫 적용 포함), 데이터를 고치거나 지우는 작업 전, 테스트 데이터 선택 정리 전, 서버 이전 전. 백업이 실패하면 그 작업을 하지 않는다.

#### 복원

[restore-db.mjs](../../scripts/restore-db.mjs)를 쓴다([ADR-0013](../adr/0013-logical-restore.md)). 2027-01-02에 시험 백업으로 적재와 대조를 [실제 확인했다](10-verification-plan.md#2027-01-02-u1-실제-복원과-동시-쓰기-검증).

```powershell
$env:ERP_AGE_IDENTITY = "$env:APPDATA\sops\age\keys.txt"
$B = '../erp-backups/<파일>.sql.age'
npm run restore:db -- plan $B                                          # DB 접속 없음
sops exec-env ../erp-secrets/dev.env "npm run restore:db -- apply $B"   # root 비밀번호 숨김 입력
sops exec-env ../erp-secrets/dev.env "npm run restore:db -- verify $B"  # erp_dev, 읽기 전용
```

- `apply`는 테이블이 하나도 없는 DB에만 적재하고 `DROP`을 실행하지 않는다. 기존 DB 위에 덮어쓰지 않는다.
- 실패하면 문장 번호, 테이블, 오류 번호, 남은 테이블을 출력하고 멈춘다. 지우지 않는다. 남은 테이블은 승인받아 정리한 뒤 처음부터 다시 적재한다.
- `verify`가 통과해야 복원한 것으로 본다. 적재 성공만으로는 외래키가 맞는지 알 수 없다.
- 계정·권한과 `CREATE DATABASE`는 백업에 없다. 새 서버면 먼저 만든다.

#### mysqldump 받는 법

로그인 없이 `https://cdn.mysql.com/Downloads/MySQL-8.4/<파일>`에서 받는다. 2027-01-01에 **Windows에서 받기·서명 검증·압축 해제·`--version`·`--help` 실행을 확인했다**([기록](10-verification-plan.md#2027-01-01-mysqldump-확보와-실행-확인u1)). Linux 절차는 실행하지 않았다.

| OS | 파일 | 받는 크기 | 다운로드 페이지의 MD5 | 꺼내 쓰는 파일 |
| --- | --- | --- | --- | --- |
| Windows x64 | `mysql-8.4.13.1-winx64.zip` | 약 268MB | `d05e97a33b1bb0f49d88f09447bc3f9c` | `bin/mysqldump.exe`, `bin/libssl-3-x64.dll`, `bin/libcrypto-3-x64.dll`(합 약 15MB) |
| Linux x86_64 (glibc 2.28 이상) | `mysql-8.4.13.1-linux-glibc2.28-x86_64-minimal.tar.xz` | 약 76MB | `3cddbb125559af4e109c3203cc9e549c` | `bin/mysqldump`, `lib/private`의 `libssl.so.3`·`libcrypto.so.3`(폴더 구조 유지) |

**1. 받기와 검증.** 빈 임시 폴더에서 실행한다. Windows는 Git Bash, Linux는 셸을 쓴다. Linux는 `F`만 바꾼다.

```bash
F=mysql-8.4.13.1-winx64.zip
curl -fO "https://cdn.mysql.com/Downloads/MySQL-8.4/$F"
curl -fO "https://cdn.mysql.com/Downloads/MySQL-8.4/$F.asc"
curl -f -o mysql-key.asc https://repo.mysql.com/RPM-GPG-KEY-mysql-2025
mkdir gnupg
gpg --homedir "$PWD/gnupg" --import mysql-key.asc
gpg --homedir "$PWD/gnupg" --fingerprint
gpg --homedir "$PWD/gnupg" --status-fd 1 --verify "$F.asc" "$F"
md5sum "$F"
```

- 키 지문이 [MySQL 문서](https://dev.mysql.com/doc/refman/8.4/en/checking-gpg-signature.html)의 `BCA4 3417 C3B4 85DD 128E  C6D4 B7B3 B788 A8D3 785C`와 같고 결과에 `GOODSIG`가 있어야 한다. `EXPKEYSIG`, `BADSIG`, `REVKEYSIG`, `ERRSIG`면 풀지 않는다. `gpg`의 종료 코드는 만료된 키에도 0이므로 상태 줄을 본다. MD5 대조는 서명을 대신하지 않는다.
- `RPM-GPG-KEY-mysql-2023` 파일은 2025-10-22에 만료된 사본이라 쓰지 않는다. 지금 키의 만료일은 2027-10-23이며, 그 뒤에는 공식 사이트에서 갱신된 키를 다시 받는다.
- `gpg`는 Git for Windows와 Linux에 있는 것을 쓰고 임시 `--homedir`로 개인 키링을 바꾸지 않는다.

**2. 필요한 파일만 꺼내기.** Windows는 저장소 루트의 PowerShell에서 실행한다. `$zip`에는 받은 파일의 위치를 넣는다.

```powershell
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dest = Join-Path (Resolve-Path ..).Path 'erp-tools\mysql-8.4\bin'
New-Item -ItemType Directory -Force $dest | Out-Null
$z = [IO.Compression.ZipFile]::OpenRead($zip)
foreach ($n in 'mysqldump.exe', 'libssl-3-x64.dll', 'libcrypto-3-x64.dll') {
  $e = $z.GetEntry("mysql-8.4.13.1-winx64/bin/$n")
  [IO.Compression.ZipFileExtensions]::ExtractToFile($e, (Join-Path $dest $n))
}
$z.Dispose()
```

Linux(실행하지 않음)는 저장소 루트에서 `$F`에 받은 파일의 위치를 넣는다.

```bash
T=mysql-8.4.13.1-linux-glibc2.28-x86_64-minimal
mkdir -p ../erp-tools/mysql-8.4
tar -xJf "$F" -C ../erp-tools/mysql-8.4 --strip-components=1 \
  "$T/bin/mysqldump" "$T/lib/private/libssl.so.3" "$T/lib/private/libcrypto.so.3"
```

**3. 실행 확인과 정리.** 확인한 뒤 압축 파일, 서명, 키, 임시 `gnupg` 폴더를 지운다.

```text
..\erp-tools\mysql-8.4\bin\mysqldump.exe --no-defaults --no-login-paths --version   (CMD·PowerShell)
../erp-tools/mysql-8.4/bin/mysqldump --no-defaults --no-login-paths --version        (Linux)
```

- Windows는 Microsoft Visual C++ 런타임(`msvcp140.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`)이 있어야 한다. 없으면 설치가 필요하다(별도 승인). 14.44.35211이 설치된 PC에서 실행됐고 최소 버전은 확인하지 못했다.
- 저장소 **옆** 폴더(예: `../erp-tools/`)에 두고 실행 스크립트가 상대 경로나 환경 변수로 찾는다. 절대 경로를 적지 않고, 바이너리를 저장소에 커밋하지 않는다.
- **CA:** `--ssl-ca`에는 Node의 내장 루트 인증서(`tls.rootCertificates`, ISRG Root X1 포함)를 실행할 때 임시 PEM 파일로 써서 넘긴다. 공개 값이라 비밀이 아니며 별도 다운로드가 필요 없다. 실패하면 [ISRG Root X1](https://letsencrypt.org/certs/isrgrootx1.pem)을 받는다.

## 9. 서버 이전

- API는 표준 Docker 이미지, 설정은 환경 변수(12-factor). 로컬 파일 상태 없음.
- web은 정적 파일. API 주소와 base 경로를 빌드 변수로 주입한다.
- DB는 Prisma `mysql` provider. TiDB 전용 기능(`AUTO_RANDOM`, TiFlash 등)에 의존하지 않는다. MySQL 8 이전 가능성은 열어두되, 격리·잠금 동작이 다르므로(gap lock) 이전 시 동시성 테스트를 다시 수행한다.
- 이전 절차: 쓰기 중지 → 백업 → 복원 → 대사 → 설정 전환 → 확인.

### API 이미지

- [Dockerfile](../../Dockerfile)은 저장소 루트를 컨텍스트로 하는 멀티스테이지 빌드다. 실행 단계에는 빌드 결과와 프로덕션 의존성만 두고 `node` 사용자로 실행한다.
- [.dockerignore](../../.dockerignore)는 허용 목록 방식이다. API 빌드에 파일을 추가하면 목록도 갱신한다.
- 컨테이너 `HEALTHCHECK`는 두지 않는다(주기 실행이 작은 CPU를 쓴다). 호스팅의 상태 점검 경로를 `/health/live`로 설정한다.
- 마이그레이션 도구는 이미지에 없으므로 마이그레이션은 [7절](#7-배포와-마이그레이션)대로 이미지 밖에서 실행한다.
- Render는 이 Dockerfile을 [render.yaml](../../render.yaml)로 배포한다([절차](#render-백엔드-배포), [ADR-0009](../adr/0009-render-deployment.md)).

## 10. 관측

구조화 JSON 로그(요청 ID, 테넌트 ID, 경로, 상태, 지연)를 표준 출력으로 남긴다. TiDB RU·저장 용량과 Render 시간·전송량은 콘솔에서 주기적으로 확인한다.

## 11. 인증정보와 DB 계정

결정은 [ADR-0007](../adr/0007-credential-management-sops-age.md). 이 절에는 비밀번호, 개인키, 접속 문자열, 계정 접두어를 적지 않는다.

### 계정과 권한

| 계정 | 용도 | 권한 |
| --- | --- | --- |
| `erp_dev` | 업무 계정. 집·회사의 개발 실행, DB 통합 테스트, Render 런타임 | `test` DB의 `SELECT`, `INSERT`, `UPDATE`, `DELETE` |
| root | 관리자 작업, 수동 마이그레이션 | 전체 |

- `erp_dev`에는 전역 권한, `GRANT OPTION`, DDL, `DROP`이 없고 추가하지 않는다.
- `erp_app`과 `erp_migrate`는 DB에 남아 있지만 **쓰지 않는다.** 삭제·잠금·권한 변경은 별도 승인 사항이다.
- `erp_dev`의 TLS 1.3 연결과 권한 목록을 2026-12-30에 확인했다([검증 기록](10-verification-plan.md#2026-12-30-db-계정-분리와-외래키-인수인계)).
- `erp_dev`의 계정별 설정은 `REQUIRE NONE`이다([U4](10-verification-plan.md#2027-01-01-db-tls-강제와-계정-설정u4)). 비TLS 접속은 계정이 아니라 **TiDB Cloud의 서버 정책**(`require_secure_transport=1`)이 막는다. 다른 MySQL로 옮기면 서버의 `require_secure_transport=ON`과 계정의 `REQUIRE SSL`을 설정하고 확인한다.
- 권한은 DB 단위라 새 테이블과 `_prisma_migrations`에도 DML이 적용된다([확인](10-verification-plan.md#2027-01-02-첫-업무-마이그레이션-적용과-검증)). 테이블 단위로 좁히는 것은 결정하지 않았다(U4).

접속 경로의 TLS는 [4절](#4-연결-풀)을 따른다. 앱은 `DATABASE_SSL=true`로 인증서와 호스트 이름을 검증하고, Prisma CLI는 `sslaccept=strict`를 쓴다.

### 보관 범위

| 인증정보 | 보관 |
| --- | --- |
| `erp_dev` | 원본은 `erp-secrets`의 SOPS 암호화 파일 `dev.env`. Render Dashboard에는 같은 값을 둔다 |
| `JWT_SECRET`, `AUTH_ENVIRONMENT` | 환경별 SOPS 암호화 파일 `<환경>.env`로 `erp-secrets`에 둔다. 지금은 `home.env`만 있다. Render Dashboard에는 `public` 값만, U9 해결 뒤에 둔다([11](11-identity-design.md#jwt_secret의-생성과-보관)) |
| 관리자(root) | 파일, `erp-secrets`, Render, GitHub에 저장하지 않는다 |

주입한 환경 변수는 `apps/api/.env`의 같은 항목보다 우선한다. 우선순위는 항목 단위라서 주입하지 않은 항목은 `.env` 값이 적용된다([검증 기록](10-verification-plan.md#2027-01-01-주입한-환경-변수와-env의-우선순위u5)).

### 인증 키 만들기와 실행

키는 환경마다 한 번만 만들고 계속 재사용한다. 두 PC 모두 `erp-secrets`를 이 저장소 옆 폴더에 둔다. 아래는 이 저장소 루트에서 실행한다.

1. **받기:** `git -C ../erp-secrets pull --ff-only`. `<환경>.env`가 이미 있으면 만들지 않고 그대로 쓴다.
2. **만들기(파일이 없을 때만):** 자기 환경 이름으로 실행한다. 파일이 있으면 [스크립트](../../scripts/auth-secret.mjs)가 거부하며 값을 바꾸지 않는다. 스크립트는 내 PC의 파일만 보므로 1번을 먼저 한다.

   ```text
   node scripts/auth-secret.mjs office
   ```

3. **동기화:** 만든 파일을 `erp-secrets`에 커밋해 푸시한다. 다른 PC는 1번으로 받는다. 받기 전의 PC에는 그 파일이 없다.

   ```text
   git -C ../erp-secrets add office.env
   git -C ../erp-secrets commit -m "office 인증 키 추가"
   git -C ../erp-secrets push
   ```

암호화 파일은 `.sops.yaml`의 두 PC 공개키를 수신자로 가지므로 옮겨 적거나 다시 암호화하지 않는다. 수신자를 바꾸면 `dev.env`뿐 아니라 **모든 `.env` 파일**에 `sops updatekeys`를 실행한다.

DB 접속값과 함께 주입해 실행한다. [with-auth.mjs](../../scripts/with-auth.mjs)가 두 번째 `sops exec-env`를 맡는다(PowerShell 5.1에서 중첩 따옴표가 깨지기 때문이다).

```text
sops exec-env ../erp-secrets/dev.env "node scripts/with-auth.mjs home npm run dev"
```

`home`은 집 PC, `office`는 회사 PC가 쓴다. `public`은 [U9](11-identity-design.md#공개-로그인-차단u9) 해결 전에는 만들거나 Render에 넣지 않는다.

### web 로그인과 화면 시험

로컬 로그인은 인증 키를 더해 개발 서버를 실행한 뒤 http://localhost:5173/login 에서 한다.

```text
sops exec-env ../erp-secrets/dev.env "node scripts/with-auth.mjs home npm run dev"
```

| 시험 | 명령 | 비고 |
| --- | --- | --- |
| 화면(DB 없음) | `npm run test:e2e` | CI에서도 실행 |
| 실제 API·시험 계정 | `sops exec-env ../erp-secrets/dev.env "npm run test:e2e:db"` | DB에 시험 행을 쓰고 지운다. 약 6분 |
| 실제 계정 | `sops exec-env ../erp-secrets/dev.env "node scripts/with-auth.mjs home npm run test:e2e:real"` | 열린 창에 사람이 두 번 로그인한다 |

- 세 가지 모두 3000·4173 포트가 비어 있어야 한다. Chromium은 `npm run e2e:install`로 받은 것을 쓴다.
- 실제 계정 시험은 시험 실행기를 쓰지 않아 trace·screenshot·video를 만들지 않는다. 비밀번호는 창에만 입력하며 터미널에 붙여 넣지 않는다.
- 실제 계정 시험은 세션과 인증 이벤트를 만든다. 끝에 로그아웃하며 계정·권한은 바꾸지 않는다.

### 운영자 CLI

계정과 테넌트의 초기 구성, 복구에 쓴다. 업무 계정 `erp_dev`와 TLS가 아니면 접속하지 않는다. **집·회사·공개 환경이 DB 하나를 함께 쓰므로 여기서 만든 계정은 모든 환경에 있다.**

```text
sops exec-env ../erp-secrets/dev.env "npm run operator -- <명령>"
```

| 명령 | 내용 |
| --- | --- |
| `help`, `status` | 사용법. 플랫폼 관리자 수와 테넌트 목록(읽기 전용) |
| `admin create`, `admin reset-password` | 플랫폼 관리자 |
| `tenant create` | 테넌트 개설. 유형은 `NORMAL`(기본), `TEST` |
| `invite create`, `invite revoke`, `invite accept` | 테넌트 관리자 초대(72시간). 다시 만들려면 `--reissue` |
| `reset-link create`, `reset-link revoke`, `reset-link use` | 비밀번호 재설정(30분) |
| `account disable`, `account enable` | 계정 상태. 비활성화는 모든 세션과 링크를 거둔다 |

- 비밀번호와 링크는 명령 인자로 받지 않고 입력창에서만 받는다. 터미널이 아니면 받지 않으며 Git Bash(mintty)는 안 될 수 있다.
- 링크는 한 번만 출력한다. 터미널 밖으로 보내면(파일, 파이프) 만들기 전에 멈춘다. 사용한 뒤 터미널 화면을 지운다.
- 이메일·코드·이름은 생략하면 묻는다.

플랫폼 관리자와 테넌트 계정은 같은 이메일이어도 별개다. `admin reset-password`는 테넌트 계정의 비밀번호를 바꾸지 않는다.

처음 구성하는 순서:

```text
sops exec-env ../erp-secrets/dev.env "npm run operator -- status"
sops exec-env ../erp-secrets/dev.env "npm run operator -- admin create"
sops exec-env ../erp-secrets/dev.env "npm run operator -- tenant create"
sops exec-env ../erp-secrets/dev.env "npm run operator -- invite create"
sops exec-env ../erp-secrets/dev.env "npm run operator -- invite accept"
```

### 수동 마이그레이션

root는 모든 권한을 가지므로 승인, 백업, SQL 검토가 유일한 보호 수단이다. 시험 테이블로 한 번 실행했고([U6](10-verification-plan.md#2027-01-01-u6-실제-마이그레이션과-무결성-검증)) 첫 업무 마이그레이션은 [2027-01-02에 적용했다](10-verification-plan.md#2027-01-02-첫-업무-마이그레이션-적용과-검증). 실패·부분 적용의 복구는 [작성 기록](10-verification-plan.md#2027-01-02-첫-업무-마이그레이션-작성db-미적용)의 표를 따른다.

**실제 DB에서 `status`, `deploy`, `resolve`, `execute`를 확인했다**([기록](10-verification-plan.md#2027-01-01-u6-실제-마이그레이션과-무결성-검증)). `deploy`·`resolve`는 아래 승인과 순서를 따른다. Prisma 7.10.1의 `migrate` 명령은 접속 문자열(비밀번호 포함)을 schema engine의 명령 인자로 넘기므로([조사 기록](10-verification-plan.md#2027-01-01-root-마이그레이션의-명령줄-노출-조사u25)), root 마이그레이션은 아래 실행기로만 한다.

실행 방식과 관계없이 다음을 지킨다.

1. 대상 마이그레이션, 영향, 복구 방법을 적고 승인을 받는다. [데이터 보존과 복구](#데이터-보존과-복구)의 조건을 먼저 충족한다.
2. 백업을 만들고, 생성 SQL에서 `DROP`, `TRUNCATE`, 값이 바뀌는 문장을 검토한다.
3. root 비밀번호를 파일, 명령행 인자, 명령 기록, 로그에 남기지 않는다.
4. 실행 일시, 실행자, 적용한 마이그레이션을 남긴다.

**실행 방식 ([ADR-0012](../adr/0012-migration-auth-relay.md)):** [migrate.mjs](../../scripts/migrate.mjs)가 schema engine에는 로컬 중계의 일회용 비밀번호만 주고, root 비밀번호는 메모리에만 둔다. 위 3번을 바꾸지 않는다. 대역 서버와 실제 DB로 확인했다([U25](10-verification-plan.md#2027-01-01-실제-tidb의-migrate-status-확인u25), [U6](10-verification-plan.md#2027-01-01-u6-실제-마이그레이션과-무결성-검증)). ADR의 상태 줄은 채택 당시의 기록이며 최신 검증 결과는 [10](10-verification-plan.md#2027-01-01-u25-해결-처리와-u6-보류-해제)을 따른다. 마이그레이션이 없는 동안 `status`는 정상 접속이어도 "not managed by Prisma Migrate"와 종료 코드 1로 끝난다. 인증 실패는 `P1000`이다.

저장소 루트의 터미널(PowerShell, CMD, Linux)에서 실행한다. Git Bash의 mintty는 숨김 입력을 할 수 없어 거부될 수 있다.

```text
sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- status"
sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- deploy"
sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- resolve --rolled-back <마이그레이션 이름>"
sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- execute --file <SQL 파일>"
```

- `dev.env`에서는 주소, DB 이름, 계정 접두어만 쓴다. root 비밀번호는 실행할 때 입력하며 어디에도 저장하지 않는다.
- `status`, `deploy`, `resolve`에는 `--schema <파일>`을 붙일 수 있다.
- **종료 코드만 보지 않는다.** `deploy` 뒤에는 `status`를 다시 실행해 적용 상태를 확인한다.
- 실패하면 다시 실행하기 전에 `status`와 테이블 목록을 확인한다. TiDB DDL은 묶어서 롤백되지 않는다. SQL로 남은 변경을 정리한 뒤 `resolve --rolled-back`하거나, 나머지를 적용한 뒤 `resolve --applied`한다([Prisma 문서](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/patching-and-hotfixing)).
- "Prisma가 아닌 프로세스의 접속" 또는 "허용한 연결 수를 넘는 접속" 메시지가 나오면 명령이 성공했더라도 중단한다. 다른 프로세스가 접속을 시도했을 수 있다. 첫 메시지만 반복되고 다른 징후가 없으면 프로세스 확인 자체가 실패한 것일 수 있다(Windows는 `Get-NetTCPConnection`, Linux는 `/proc`). 원인을 확인하기 전에는 root 비밀번호를 재설정하고 DB의 변경을 확인한다.
- 실행 중 Ctrl+C로 중단하면 engine과 중계가 끝나고, 적용 중이던 마이그레이션은 실패 상태로 남는다. Windows에서는 "일괄 작업을 끝내시겠습니까 (Y/N)?"가 남을 수 있다. Y로 답하고, 입력이 이상하면 터미널 창을 닫는다.

**실행 순서**

1. 위 1~2번(승인, 복구 방법, [백업](#논리-백업), SQL 검토)을 마친다. 백업은 `--kind pre-change --label <이름>`이다.
2. `status`로 대상과 미적용 목록을 확인한다.
3. `deploy` 후 `status`를 확인한다.
4. 위 4번을 기록한다.

### 비밀번호 재발급

1. 관리자 계정으로 TiDB Cloud의 SQL 편집기에서 `ALTER USER ... IDENTIFIED BY ...`를 실행한다. 비밀번호를 명령행 인자, 로그, 문서, 채팅에 남기지 않는다. 관리자(root) 비밀번호는 TiDB Cloud 콘솔에서 재설정한다.
2. `erp_dev`는 `sops <암호화 파일>`로 편집해 `erp-secrets`에 반영한다. root는 `erp-secrets`에 넣지 않는다.
3. `erp_dev`를 바꾸면 Render 환경 변수와 각 PC를 함께 갱신하고 `/health/ready`로 확인한다.

### age 키 분실·유출

| 상황 | 절차 |
| --- | --- |
| 한 PC의 키 분실 | 그 PC에서 새 키를 만든다. 다른 PC에서 `.sops.yaml`의 옛 공개키를 새 공개키로 바꾸고 `sops updatekeys <파일>`, `sops rotate -i <파일>`을 실행해 반영한다 |
| 키 유출 또는 유출 의심 | 위 절차에 더해 그 파일에 있던 **모든 비밀번호를 재발급**한다. 과거 커밋의 파일은 옛 키로 계속 열린다 |
| 모든 키 분실 | 암호화 파일은 복구할 수 없다. 각 PC에서 새 키를 만들고 비밀번호를 모두 재발급해 새 파일을 만든다 |

검증 범위는 다음과 같다.

| 구분 | 상태 |
| --- | --- |
| 키 추가·제거·교체·복구 | SOPS 더미 환경에서 검증 **PASS**. 실제 인증정보 파일에는 수신자 추가만 실행했고 제거·교체·복구는 실행하지 않았다 |
| 실제 암호화 파일의 주입 실행 | 집 PC에서만 확인했다. 회사 PC와 Linux는 미검증([기록](10-verification-plan.md#2026-12-31-집-pc의-인증정보-암호화-파일-주입u5)) |
| 수동 마이그레이션 | 집 PC에서 첫 업무 마이그레이션을 적용했다([기록](10-verification-plan.md#2027-01-02-첫-업무-마이그레이션-적용과-검증)). 회사 PC와 Linux는 미실행 |
| 비밀번호 재발급 | 실행하지 않았다 |
