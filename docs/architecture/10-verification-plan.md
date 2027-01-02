# 10. 초기 검증 계획

상태: **V1·V2·V4·V8은 확인 완료(V4는 [재정리한 범위](#2027-01-02-v4-범위와-완료-기준-재정리)의 통과, V2는 [`DECIMAL` 제한](../adr/0014-decimal-handling.md)을 둔 통과, V8은 소량의 합성 데이터), V3·V7·V10은 일부 확인, 나머지는 미검증**(2027-01-02 기준). 결과는 실행 일자, 버전, 근거와 함께 이 문서에 기록한다. 실행하지 않은 항목을 통과로 표시하지 않는다.

## 1. 순서

V1·V2·V4는 설계를 바꿀 수 있으므로 업무 모듈 구현 전에 끝낸다.

## 2. 항목

| ID | 주제 | 확인 내용 | 통과 기준 | 실패 시 |
| --- | --- | --- | --- | --- |
| V1 | TiDB 버전·기능 | Starter의 `SELECT VERSION()`, FK 강제 | FK 위반이 거부됨(v8.5.0 이상 기대) | ADR-0002 재검토 |
| V2 | Prisma 호환 | Prisma 메이저 버전과 MySQL 드라이버 어댑터 확정, TLS 접속, 복합 PK·복합 FK(범위 컬럼 공유, 선택 참조), DB를 만들지 않는 `migrate diff`와 `migrate deploy`, `FOR UPDATE` raw 쿼리, 대화형 트랜잭션, `DECIMAL`, 오류 코드 매핑, `uuid(7)` | Starter에서 `test_` 접두어 시험 테이블의 생성·변경·CRUD·롤백이 성공하고 기존 데이터에 변화 없음 | 버전 고정 또는 마이그레이션 SQL 수동 관리 |
| V3 | DB 계정 | 업무 계정의 DDL·관리 작업 차단, 계정명 접두어 규칙, 테이블 단위 권한([ADR-0010](../adr/0010-single-business-db-account.md)) | 허용 밖 작업이 모두 거부됨 | 권한 모델 조정 |
| V4 | 인증·쿠키 | Pages ↔ Render 교차 사이트에서 대표 환경(PC·모바일 Chrome)의 로그인·갱신·로그아웃, `Partitioned` 동작, 회전·재사용 탐지, CSRF 거부([범위](#2027-01-02-v4-범위와-완료-기준-재정리)) | 대표 환경에서 새로고침 후 세션 유지(PC는 타사 쿠키 차단 포함), 공격 시나리오 거부 | 동일 사이트 구성 검토(ADR-0003) |
| V5 | Pages SPA | base 경로, 딥링크 새로고침(`404.html` 방식), 정적 자산 경로, meta CSP와 Ant Design | 딥링크 진입 정상, CSP 위반 없음 | `HashRouter` 전환, CSP 조정 |
| V6 | Render 자원 | 빌드 가능 여부, 콜드 스타트, 유휴·부하 시 메모리, scrypt 지연, 동시 요청 p95, 프록시 IP | 메모리 상시 400MB 이하, 로그인 p95 2초 이하(콜드 스타트 제외) | 해시 파라미터·풀·빌드 방식 조정 |
| V7 | 격리·동시성 | 교차 테넌트·기업 접근, [08](08-financial-integrity.md#6-동시성-시나리오-테스트-필수) 시나리오를 테스트 전용 테넌트에서 실행, 교착 재시도, 멱등 재요청 | 누출·중복·음수·번호 충돌 0건 | 잠금 설계 수정 |
| V8 | 백업 | 덤프 도구 선택, 덤프 생성, 파일 무결성, 행 수 대조(복원 검증은 U1로 별도 관리) | 덤프 생성 성공, 행 수 일치 | 도구 변경 |
| V9 | RU 소모 | 로그인, 목록, 확정 1건의 RU와 마이그레이션·시드 RU | 예상 월 사용량이 할당의 50% 이하 | 쿼리·캐시·인덱스 조정 |
| V10 | 도구 구성 | Node 24, Jest와 Vite/TypeScript 구성(`import.meta`, ESM), Playwright, Windows CMD·PowerShell·Linux에서 같은 script | 세 셸과 CI에서 성공 | 설정 조정 |
| V11 | 요금·약관 | 저장소 공개 여부와 Pages·Actions 무료 조건, Render 무료 전송량, 결제 수단 없이 가능한지 | 추가 비용 0원 확인 | 구성 변경 |

## 2-1. 실행 기록

### 2026-12-30, 개발 기반 (Windows 11, Node 24.21.0, npm 11.19.0)

| 확인 | 결과 |
| --- | --- |
| 설치, Prisma client 생성(모델 없음), 타입 검사, lint, 빌드 | 성공 |
| Jest: api(ESM, 데코레이터), web(jsdom, ESM) | 성공. DB 연결 테스트는 건너뜀 |
| Playwright Chromium: 시작 화면·404 | 성공 |
| 빌드한 API의 `/health/live` 200, DB 미설정 `/health/ready` 503 | 성공 |
| CMD·PowerShell에서 `npm run check` | 성공 |
| Linux, CI | 미실행 |
| DB 연결 테스트 | 미실행 |
| TiDB 관련 항목 | 미실행 |

V10은 Linux·CI 확인이 남아 있다.

### 2026-12-30, CI 구성

`.github/workflows/ci.yml`을 작성했다. GitHub에서 **아직 실행하지 않았으므로** Linux·CI 결과는 미검증이다. 로컬에서는 워크플로의 YAML 형식과 lockfile의 Linux용 바이너리 항목만 확인했다.

### 2026-12-30, API Dockerfile (Docker 없음)

Windows와 WSL(Ubuntu 20.04)에 Docker가 없고 새로 설치하지 않았다.

| 확인 | 결과 |
| --- | --- |
| 이미지 빌드, `.dockerignore` 적용, 비루트 실행, Linux에서의 종료 신호, 컨테이너의 health 응답 | **미검증** |
| 임시 폴더에서 빌드·프로덕션 설치 단계를 재현(Windows) | 성공 |
| 재현한 결과물 기동: `/health/live` 200, DB 미설정 `/health/ready` 503 | 성공 |

Windows 재현은 이미지 검증을 대신하지 않는다.

### 2026-12-30, CI의 이미지 검증 작업

`ci.yml`에 `image` 작업을 추가했다. GitHub에서 **아직 실행하지 않았으므로** 위의 미검증 항목은 그대로다.

| 확인 항목 | 방법 |
| --- | --- |
| 이미지 빌드 | `docker build` (게시 없음) |
| 런타임 의존성 | 네트워크 없는 컨테이너에서 [check-image-runtime.mjs](../../scripts/check-image-runtime.mjs): 설치된 모든 패키지의 필수 의존성, Prisma query compiler와 MariaDB 드라이버 적재 |
| 비루트 | 이미지의 `User`, PID 1의 UID |
| 자원 제한 | `--memory=512m --cpus=0.1`, 90초 안 기동, OOM 없음 |
| health | `/health/live` 200, `/health/ready` 503 (`DATABASE_URL` 없음) |
| 종료 | `--init` 없이 `docker stop`, 종료 코드 0 또는 143 |

의존성 검사 스크립트만 Windows의 재현 폴더에서 실행했다. 정상 상태는 통과했고, `mariadb` 패키지나 MySQL query compiler를 숨기면 실패했다. CI의 0.1 CPU 제한은 Render의 실제 성능을 대신하지 않는다(V6).

### 2026-12-30, TiDB 연결·TLS·권한 (읽기 전용)

Windows 11, Node 24.21.0, Prisma 7.10.1, mariadb 3.5.4. 대상은 `erp-dev`의 `test`, 계정은 root 하나다. 데이터·스키마·권한은 바꾸지 않았다.

| 확인 | 결과 |
| --- | --- |
| 서버 버전 | TiDB v8.5.3-serverless (`8.0.11-TiDB-v8.5.3-serverless`) |
| 앱 경로 TLS | TLSv1.3, `TLS_AES_128_GCM_SHA256`, `require_secure_transport=1` |
| 앱 경로 인증서 검증 | 다른 CA와 IP 주소(이름 불일치) 접속을 거부 |
| Prisma CLI TLS | URL 그대로는 비암호화 접속을 시도해 거부됨. `sslaccept=strict`로 성공, 이름 불일치는 P1011로 거부. 설정 수정 후 `db execute` 성공 |
| 논리 DB | `test` 접근, 테이블 0개 |
| 서버 설정 | `REPEATABLE-READ`, pessimistic, `foreign_key_checks=1`, `tidb_enable_check_constraint=0`, `utf8mb4_bin` |
| 계정 권한 | root에 `SUPER`, `CREATE USER`, `DROP` 등 `*.*` 전체 권한과 `GRANT OPTION` |
| **런타임·마이그레이션 계정 분리** | **미충족** |
| Prisma 런타임 | 파라미터 바인딩, `DECIMAL(19,6)`, `DATETIME`, 오류 코드(P2010) 확인 |
| 연결 종료 | `$disconnect()` 후 1초 안에 소켓이 닫히고 프로세스가 종료 |
| 오류 처리 | 없는 사용자·닫힌 포트에서 `/health/ready` 503, 응답에 접속 정보 없음. 쿼리 실패까지 약 10초 |
| `npm run test:db` | 12건 성공 |

아래 V1·V3 상태는 계정 분리 전 시점의 것이며, 이후 결과는 [계정 분리와 외래키](#2026-12-30-db-계정-분리와-외래키-인수인계) 기록에 있다.

- V1: 버전은 확인했다. **외래키 위반 거부는 쓰기가 필요해 미확인**이다.
- V2: 접속·TLS·타입은 확인했다. 복합 키, 마이그레이션, 트랜잭션, `FOR UPDATE`, `uuid(7)`은 미확인이다.
- V3: **미충족**. 계정 생성과 권한 변경은 하지 않았다.
- 인증 실패와 접속 불가는 같은 오류 코드(P2010)이고 `isReachable`이 원인을 기록하지 않아, 로그만으로는 구분할 수 없다.
- Linux에서의 접속과 장시간 유휴 연결의 끊김은 확인하지 않았다.

### 2026-12-30, DB 계정 분리와 외래키 (인수인계)

이미 실행한 실제 검증의 결과를 인수인계받아 2026-12-31에 기록했다. 문서 작성 시 다시 실행하지 않았다. 대상은 `test` DB이고 전체 결과는 **PASS**다. 계정별 권한 목록은 [09](09-operations.md#계정과-권한)에 있다.

| 확인 | 결과 |
| --- | --- |
| `erp_dev`·`erp_app`·`erp_migrate`의 TLS 1.3 연결, 권한 목록 일치 | 확인. 전역 권한·`GRANT OPTION`·`DROP` 없음 |
| 신뢰하지 않는 CA | 거부 |
| 세 계정의 DML | 허용 |
| `erp_dev`·`erp_app`의 `CREATE`·`ALTER`·`INDEX`, DB 생성 | 거부 |
| `erp_migrate`의 `CREATE TABLE`·`ALTER TABLE`·`CREATE INDEX` | 허용 |
| `erp_migrate`의 `REFERENCES` | 권한 목록으로 확인 |
| 세 계정의 `DROP TABLE`·`DROP DATABASE`·`TRUNCATE`, `mysql.user` 접근·변경, 계정 생성, 권한 부여 | 거부 |
| 외래키를 위반하는 입력 | 거부 |
| 시험 테이블 | 삭제 완료. 시작·종료 테이블 목록 동일(0개) |
| `erp_dev`로 `npm run test:db` | 12건 통과 |

- V1: **통과**. 버전(TiDB v8.5.3)과 외래키 위반 거부를 확인했다.
- V3: **일부 확인**. 통과 기준(허용 밖 작업 거부)은 위에서 시험한 작업에 대해 충족했고 계정 분리와 런타임 DDL 차단을 확인했다. 확인 내용 중 테이블 단위 권한과 계정명 접두어 규칙은 전달된 결과가 없어 통과로 표시하지 않는다.

### 2026-12-31, 인증정보 도구 (SOPS 3.13.3, age 1.4.0)

| 확인 | 결과 |
| --- | --- |
| 집·회사 PC 설치, PC별 독립 키 생성, 각 PC에서 개별 검증 | 완료 |
| 회사 PC(Windows 11 CMD), 더미 값: 암호화·복호화 일치, `sops exec-env` 주입, 종료 코드 전달, 다른 키의 복호화 실패 | 성공 |
| 집 PC의 세부 검증 항목 | 사용자 보고(완료), 항목별 결과 미기록 |
| Private 저장소 `erp-secrets` 생성 | 완료(사용자 보고) |
| SOPS 더미 환경의 키 추가·제거·교체·복구 | **PASS**(인수인계). 실제 인증정보 대상은 **미실행** |
| 집·회사 간 실제 암호화 파일 공유 | **미완료** |
| Linux에서의 복호화·주입 | **미완료** |

age 1.4.0의 기본 키는 post-quantum 방식이며 공개키가 길어 CMD `set /p`(최대 1023자)에서 잘린다. 수신자는 `.sops.yaml`로 지정한다.

### 2026-12-31, CI 실행 시간 최적화

변경 전 기준값은 GitHub REST API로 조회한 실행 기록 8건이다(2026-12-30~31, 모두 성공, 공개 저장소, 브랜치 보호·ruleset 없음). Linux CI와 이미지 작업이 GitHub에서 성공한 것도 이 기록으로 확인했다.

| 변경 전(전체 검사가 있는 최근 6건) | 값 |
| --- | --- |
| 실행 전체 | 119~153초 |
| `check` 작업 | 48~72초 (`npm ci` 9~19초, `check` 8~15초, Chromium 설치 15~23초, E2E 2~3초) |
| `image` 작업 | 48~57초 (빌드 29~36초) |

| 로컬 확인 (Windows 11, Node 24.21.0) | 결과 |
| --- | --- |
| 판별 테스트 `npm run test:ci-scope`, 문서 검사 `npm run check:docs` | 성공(테스트 3건, 문서 19개·내부 링크 73개). 깨진 파일·앵커 링크는 실패로 처리 |
| 과거 커밋 판별: PR #5(문서), PR #4(코드) | PR #5는 `full=false`, PR #4는 `full=true`. 워크플로의 판별 단계를 얕은 복제본에서 실행해 병합 커밋이 아닌 PR과 가져올 수 없는 기준 커밋은 전체 검사임을 확인 |
| 임시 저장소: 코드→`.md` 이름 변경, 삭제, 빈 변경, 없는 커밋·0 커밋 | 모두 전체 검사. 한글 파일명의 문서만 바꾼 경우는 문서 검사 |
| `npm run check` | 성공. E2E 2건 성공 |

**미측정·미검증:** 변경한 워크플로는 GitHub에서 아직 실행하지 않았다. 문서 전용 실행 시간, `--only-shell`의 설치 시간 차이, PR·`main` 푸시에서의 판별, `image` 건너뛰기, 동시 실행 동작은 첫 실행에서 확인한다.

| 검토했으나 적용하지 않음 | 이유 |
| --- | --- |
| Docker 빌드 캐시 | 빌드가 29~36초이고, 추가 action과 캐시 저장·복원 시간이 필요해 이득이 확인되지 않는다 |
| Playwright 브라우저 캐시 | 복원 시간이 들고 OS 의존성 설치(`--with-deps`)는 그대로 필요하다 |
| `check`와 `image` 병렬화 | 실행 시간은 줄지만 검사에 실패한 커밋의 이미지까지 빌드한다 |
| npm 캐시, PR 이전 실행 취소, 중복 빌드 제거 | 이미 적용돼 있다 |

### 2026-12-31, Prisma 마이그레이션 SQL 생성 (DB 접속 없음)

회사 PC(Windows 11), Prisma 7.10.1. 저장소 밖의 시험 스키마(`test_item`, `test_balance`, `test_line`: 복합 PK, 범위 컬럼을 공유하는 선택 복합 FK, `DECIMAL(19,6)`, `uuid(7)`)로 `migrate diff`를 실행했다. 접속 URL은 연결할 수 없는 더미 값을 썼다. **SQL 생성만 확인했고 TiDB에서 실행하지 않았다.**

| 확인 | 결과 |
| --- | --- |
| 빈 상태 → 스키마, 스키마 → 스키마 diff | DB·shadow DB 없이 생성. `-o` 파일에는 SQL만 담김 |
| 생성된 문장 | `CREATE DATABASE`, `DROP`, `CHECK`, 트리거, `AUTO_INCREMENT` 없음(초기 SQL) |
| `uuid(7)` | DB 기본값 없음. 클라이언트가 생성해야 하므로 raw SQL 삽입은 값을 직접 넣는다 |
| 관계 동작 기본값 | `ON DELETE RESTRICT ON UPDATE CASCADE`. 명시하면 `RESTRICT`로 생성 |
| 테이블 콜레이션 | `utf8mb4_unicode_ci`. 설계(`utf8mb4_bin`), 서버 기본값과 다름 |
| 필드 이름 변경 | `DROP COLUMN` + `ADD COLUMN`(값 손실) |

### 2026-12-31, TiDB 통합 검증 보류

DB에 접속하지 않았고 DB를 바꾸지 않았다. 회사 PC의 `apps/api/.env`는 **root** 계정이고, `erp_dev`·`erp_migrate` 인증정보가 이 PC에 없다. `erp_dev`를 둘 `erp-secrets`는 커밋이 없는 빈 저장소이고, `erp_migrate`는 `erp-secrets`와 별도로 관리한다([09](09-operations.md#보관-범위)). root는 관리자 작업에만 쓰므로 런타임 검증을 대신하지 않았다. 비밀번호를 재발급하지 않았다.

| 보류 항목 | 선행 조건 |
| --- | --- |
| `migrate deploy` 적용, `_prisma_migrations` 동작, 생성 SQL의 TiDB 호환 | 별도 관리하는 `erp_migrate` 인증정보, 임시 `DROP` 승인 |
| 트랜잭션 커밋·롤백, `FOR UPDATE`, 동시 요청, 오류 코드 매핑 | 위 조건으로 만든 시험 테이블, `erp_dev` 인증정보 |
| 회사 PC의 `npm run test:db` | `erp_dev` 인증정보. 현재 설정으로 실행하면 root로 접속한다 |

계정에 `CREATE`가 없는 `erp_dev`만으로는 시험 테이블을 만들 수 없고, 현재 `test` DB에는 테이블이 없다(2026-12-30 기록 기준).

### U6 실행 절차

U6의 절차다. 2027-01-01에 한 번 실행했다([결과](#2027-01-01-u6-실제-마이그레이션과-무결성-검증), [준비 기록](#2027-01-01-u6-실행-준비)). **다시 실행하려면 2단계부터의 DB 변경을 새로 승인받는다.**

#### 대상

| 파일([u6-trial](../../apps/api/test/u6-trial)) | 내용 |
| --- | --- |
| `stage1` | 테이블 3개: `u6_trial_item`, `u6_trial_balance`, `u6_trial_line`(복합 FK, `RESTRICT`, `utf8mb4_bin`) |
| `stage2` | 의도한 실패 1: 같은 열을 두 번 추가(1060). 첫 문장은 남는다 |
| `stage3` | 수정본: `note` 열 추가 |
| `stage4` | 의도한 실패 2: 같은 인덱스를 두 번 생성(1061). 셋째 문장은 실행되지 않는다 |
| `undo-note.sql`, `remainder.sql` | 실패 1의 되돌리기, 실패 2의 나머지 적용 |
| `cleanup-tables.sql`, `cleanup-history.sql` | 시험 테이블 3개와 `_prisma_migrations` 삭제 |

시험 SQL은 `apps/api/prisma/` 밖에 있어 실제 마이그레이션 이력에 섞이지 않고, API 이미지와 Render 배포 필터에도 들어가지 않는다. 시나리오는 [u6-trial.u6-test.ts](../../apps/api/test/u6-trial.u6-test.ts)이며 `erp_dev`로만 실행하고 DDL을 하지 않는다. 행은 실행마다 새 테넌트에 수십 건 이내다.

#### 승인 항목

1. `test` DB에 위 테이블 3개와 `_prisma_migrations` 생성, `ALTER`·`CREATE INDEX`
2. 의도한 실패 2회와 `resolve --rolled-back`, `resolve --applied`
3. 위 네 테이블 `DROP`. `_prisma_migrations` 삭제를 승인하지 않으면 **2단계를 시작하지 않는다.** 남기면 첫 실제 마이그레이션의 이력과 섞인다.

#### 명령

저장소 루트의 PowerShell 기준이다. `dev`와 `state`를 먼저 정의한다. root 비밀번호는 `dev`를 부를 때마다 숨겨 입력한다.

```powershell
Set-Location C:\Users\cangh\portfolio\business-core-erp
$T = 'apps/api/test/u6-trial'
function dev($a) { sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- $a" }
function state { Push-Location apps/api; sops exec-env ../../../erp-secrets/dev.env "node ../../scripts/jest.mjs --config jest.u6.config.js -t state"; Pop-Location }
```

집 PC가 아니면 `Set-Location`의 경로만 바꾼다. `apps/api/.env`가 있는 PC에서도 `sops exec-env`의 값이 우선하며, 시나리오는 `erp_dev`가 아니면 접속 전에 거부한다.

#### 순서

각 단계의 기대 결과가 다르면 **멈추고 `state`를 남긴 뒤 보고한다.** 다음 단계나 정리를 임의로 진행하지 않는다.

| # | 실행 | 기대 결과 |
| --- | --- | --- |
| 0 | `main`이 최신이고 작업 폴더가 깨끗한지 확인. DB를 쓰는 개발 실행과 테스트를 멈춘다 | — |
| 1 | `state` (읽기 전용) | `tables: []`. 하나라도 있으면 중단 |
| 2 | 사전 백업과 확인(아래) | `테이블 0개, 행 0개` |
| 3 | `dev "status --schema $T/stage1/schema.prisma"` | 미적용은 `u6_trial_base` 하나 |
| 4 | `dev "deploy --schema $T/stage1/schema.prisma"` 후 `status` | 적용 성공, `up to date` |
| 5 | 시나리오(아래) 후 `state` | 전부 통과. 이력 1행, 시험 테이블에 행 있음 |
| 6 | 데이터가 있는 상태의 백업과 확인(아래) | `--inspect`의 테이블별 행 수가 5의 `state`와 같다 |
| 7 | `dev "deploy --schema $T/stage2/schema.prisma"` | `P3018`, 1060 |
| 8 | `dev "status --schema $T/stage2/schema.prisma"`, `state` | `u6_trial_note` 실패, 이력의 `finished_at`이 `null` |
| 9 | `dev "execute --file $T/undo-note.sql"` | 성공. 실패하면 `note` 열이 없다는 뜻이므로 중단 |
| 10 | `dev "resolve --rolled-back 20270102000100_u6_trial_note --schema $T/stage2/schema.prisma"` | `marked as rolled back` |
| 11 | `dev "deploy --schema $T/stage3/schema.prisma"` 후 `status` | 적용 성공, `up to date` |
| 12 | `dev "deploy --schema $T/stage4/schema.prisma"` 후 `status` | `P3018`, 1061. `u6_trial_index` 실패 |
| 13 | `dev "execute --file $T/remainder.sql"` | 성공 |
| 14 | `dev "resolve --applied 20270102000200_u6_trial_index --schema $T/stage4/schema.prisma"` | `marked as applied` |
| 15 | `dev "status --schema $T/stage4/schema.prisma"`, `dev "deploy --schema $T/stage4/schema.prisma"`, `state` | `up to date`, `No pending`. 이력 5행(실패 2개는 `rolled_back_at` 있음) |
| 16 | **`state`의 `migration_name`이 모두 `u6_trial`인지 확인** | 다른 이름이 있으면 18을 하지 않는다 |
| 17 | `dev "execute --file $T/cleanup-tables.sql"` | 성공 |
| 18 | `dev "execute --file $T/cleanup-history.sql"` | 성공 |
| 19 | `state`, `dev "status"` | `tables: []`, `not managed by Prisma Migrate`(종료 코드 1) |
| 20 | 일시, 실행자, 결과를 이 문서에 기록. 백업 두 개에 `.verified` 작성([09](09-operations.md#보관)) | — |

2와 6의 백업:

```powershell
$env:ERP_BACKUP_DIR = '../erp-backups'
$env:ERP_BACKUP_RECIPIENTS = '<erp-secrets/.sops.yaml의 두 공개키, 쉼표 구분>'
$env:ERP_AGE_IDENTITY = "$env:APPDATA\sops\age\keys.txt"
sops exec-env ../erp-secrets/dev.env "npm run backup:db -- --kind pre-change --label u6-trial --writes-stopped"
npm run backup:db -- --inspect ../erp-backups/<방금 만든 파일>
```

6에서는 `--label u6-trial-data`를 쓴다. 두 파일은 다른 PC에도 복사한다([09](09-operations.md#보관)). 백업이 실패하면 멈춘다.

5의 시나리오:

```powershell
Push-Location apps/api
sops exec-env ../../../erp-secrets/dev.env "node ../../scripts/jest.mjs --config jest.u6.config.js"
Pop-Location
```

| 시나리오 | 통과 기준 |
| --- | --- |
| 설정·스키마 | `foreign_key_checks`와 `tidb_enable_foreign_key` 켜짐, 비관적, `REPEATABLE-READ`, `utf8mb4_bin`, FK 2개 `RESTRICT` |
| 커밋·롤백 | 커밋 전에는 다른 연결에서 안 보임. 예외와 FK 위반 뒤에 행이 남지 않음 |
| 외래키 | 다른 테넌트의 행 참조 1452. 참조 중인 행의 삭제·키 변경 1451. `DECIMAL(19,6)` 값 보존 |
| 유일 제약 | 같은 코드 동시 삽입 5건 중 1건 성공(나머지 1062). 다른 테넌트, 대소문자가 다른 코드는 성공 |
| 잔액 차감 | 재고 5에 10건 요청 시 5건 성공, 잔액 0 |
| 교착 | 반대 순서 잠금에서 1213 한 번, 트랜잭션 전체 재시도로 성공 |

#### 실패했을 때

- `deploy`가 **의도하지 않게** 실패하면 다시 적용하지 않는다. TiDB DDL은 묶어서 롤백되지 않으므로 `state`로 남은 테이블을 확인하고, 승인받은 범위(시험 테이블 3개와 이력)의 정리(16~19)만 한다.
- 시나리오가 실패해도 DB 구조는 바뀌지 않는다. 원인을 기록한 뒤 7 이후를 진행할지 정한다.
- 기존 테이블과 데이터가 없어 복원할 대상은 없다. 복구는 시험 테이블 삭제다. 백업 복원은 하지 않는다.

### 2026-12-31, 의존성 보안 검토

Windows 11, Node 24.21.0, npm 11.19.0. `npm audit`와 설치된 소스로 확인했다. 의존성 버전과 lockfile은 바꾸지 않았다.

| `npm audit` | 변경 전 | 변경 후 |
| --- | --- | --- |
| 전체 | 26 (중간 22, 높음 4) | 26 (중간 22, 높음 4) |
| 운영(`--omit=dev`) | 4 (중간 4) | 4 (중간 4) |
| 미검토 설치 스크립트 | 5 | 0 |

이전에 파악한 23건과 3건 차이가 나며, 당시 목록이 저장소에 없어 늘어난 항목은 특정하지 못했다. 26은 원인 패키지 `glob`·`minimatch`·`parse5`의 권고가 상위 패키지로 전파된 수다.

| 원인 | 경로 | 직접 의존성(건수에 포함) | 실제 영향 |
| --- | --- | --- | --- |
| `glob` (중간) | 운영: `@fastify/static` | `@fastify/static`, `@nestjs/platform-fastify`, `@nestjs/swagger` | 도달하지 않음. `@fastify/static`은 `wildcard: false`일 때만 `glob`을 호출하는데 Swagger는 기본값(`true`)으로 등록하고, 앱은 정적 파일을 따로 등록하지 않는다 |
| `glob`, `minimatch` (중간) | 개발: Jest(커버리지·설정) | `jest`, `@jest/globals` | 낮음. 패턴은 저장소의 설정뿐이고 커버리지 설정이 없다 |
| `minimatch` 11.0.10 (중간) | 개발·Docker 빌드 단계: `@nestjs/cli` | `@nestjs/cli` | 낮음. 패턴은 `nest-cli.json`뿐이고 assets 설정이 없다. 실행 이미지에는 없다 |
| `parse5` 7.3.0 (**높음**) | 개발: `jest-environment-jsdom` → `jsdom` | `jest-environment-jsdom` | 낮음. 테스트가 직접 만든 DOM만 해석한다. 외부 HTML을 넣지 않으며 빌드 결과와 이미지에 없다 |

| 조치하지 않은 이유 | 내용 |
| --- | --- |
| `npm audit`의 제안 | `--force`로 이전 메이저 버전에 내리는 것(`@fastify/static` 7, `jest-environment-jsdom` 28 등) |
| `parse5` | 수정 버전 8.1.1은 `jsdom` 26이 요구하는 `^7.2.1` 밖이다 |
| `glob`, `minimatch` override | 실제 위험이 확인되지 않았고 상위 패키지가 요구하는 메이저를 벗어나는 항목이 있다 |
| `--force` 없는 `audit fix` | `babel-plugin-istanbul` 8.0.0 → 8.0.2 하나를 제안하지만, 저장소 밖에서 적용해 보니 26건 그대로였다 |

**재검토 조건:** 정적 파일을 `wildcard: false`로 등록할 때, 외부 입력을 glob 패턴이나 테스트 DOM에 넣을 때, 위 패키지의 상위 버전이 수정 버전을 채택할 때.

| 설치 스크립트 정책([04](04-security-and-access.md#10-의존성)) 확인 | 결과 |
| --- | --- |
| `npm ci --foreground-scripts` | `prisma`, `@prisma/engines`, `@swc/core`만 실행. `@scarf/scarf`, `@parcel/watcher`는 실행 안 됨 |
| Dockerfile 빌드 단계를 저장소 밖에 재현(워크스페이스 설치, API 빌드) | 같은 결과, 빌드 성공 |
| `npm run check`, E2E 2건 | 성공 |
| Linux·CI·실제 이미지 빌드 | **미실행** |

### 2026-12-31, API 보안 기반

Windows 11, Node 24.21.0, Fastify(NestJS 12.8), TypeScript 6.0.3. DB에 접속하지 않았다. 설정과 근거는 [04](04-security-and-access.md#11-api-보안-기반)에 있다.

| 확인 | 결과 |
| --- | --- |
| `npm run check` (api 테스트 40건) | 성공 |
| E2E 2건(IPv6 변경 전 실행) | 성공 |
| 제한 초과 429, `Retry-After`, CORS·보안 헤더 | 확인 |
| 신뢰 프록시 없음·신뢰하지 않는 주소의 위조 `X-Forwarded-For` | 제한을 우회하지 못함 |
| 신뢰 프록시 뒤에서 위조 값을 앞에 끼움 | 무시됨 |
| 404·400·413·415·잘못된 URL | problem+json, 요청 내용 없음. 변경 전에는 잘못된 URL만 Fastify 기본 JSON에 경로가 담겼다 |
| Chromium에서 Swagger UI 로드와 Try it out | CSP 위반 0건 |
| OpenAPI 문서 생성(TypeScript 6 빌드) | health 경로 생성 확인 |
| 접속 불가(닫힌 포트)의 로그 분류 | `NETWORK` |
| 인증 실패·TLS 실패의 로그 분류 | 가짜 오류 객체로만 확인. **실제 서버에서 미실행** |
| IPv6 /64·IPv4-mapped 주소의 제한, 저장소 상한과 창 교체 후 비움 | 확인 |
| 잘못된 `DATABASE_URL`의 `prisma validate` | 원문 없는 오류. 변경 전 CLI 출력도 `Invalid URL`만 보였고, 원문은 오류 객체의 `input`에 있었다 |
| Linux, CI, 실제 Docker 이미지, Render 프록시 | **미실행** |

### 2026-12-31, OpenAPI 타입 생성

Windows 11, Node 24.21.0, TypeScript 6.0.3, swagger-typescript-api 13.15.0. DB에 접속하지 않았다.

| 확인 | 결과 |
| --- | --- |
| `npm run check`, E2E 2건 | 성공 |
| 서버 응답 필드 변경, 경로 이름 변경, 생성 파일 수동 수정 | `check:api-types` 실패. 경로 변경은 다시 생성한 뒤 web 타입 검사도 실패 |
| 성공 응답 스키마 누락 | 생성 실패 |
| `check:api-types`를 CMD, PowerShell, bash에서 실행 | 성공 |
| Dockerfile 빌드 단계 재현(저장소 밖) | 빌드 성공, 생성기는 설치되지 않음 |
| `npm audit` | 26건(운영 4건)으로 변화 없음 |
| 요청 본문·경로 매개변수가 있는 API | 저장소 밖 시험 문서로 생성 형태만 확인. 실제 API는 아직 없다 |
| Linux, CI, 실제 Docker 이미지 | **미실행** |

#### lockfile의 `chokidar` 항목

| 항목 | 내용 |
| --- | --- |
| 지워지는 항목 | `node_modules/@nestjs/schematics/node_modules/chokidar` 6.0.1 |
| 관계 | 같은 위치의 `@angular-devkit/core` 22.3.0이 선택 peer 의존성으로 `^6.0.0`을 요구한다. 최상위에는 `chokidar` 5.0.0이 있다 |
| 확인 | 생성기를 추가하지 않은 이전 lockfile에서도 `npm install --package-lock-only`만으로 지워졌다(npm 11.19.0). 생성기가 원인이 아니다 |
| 원인 | npm이 lockfile을 다시 계산하면서 중첩된 선택 peer 항목을 제거하는 것으로 **추정**한다. npm 내부 동작은 확인하지 않았다 |
| `npm ls` | `chokidar` `invalid` 표시는 항목을 되살려도 남고 이전 lockfile에서도 같다 |
| 조치 | 이번 변경에서는 항목을 되살렸다. 되살린 상태의 `npm ci`는 성공했다. 설치 시 주의는 [README](../../README.md#의존성-설치와-lockfile) |

### 2026-12-31, GitHub Pages 배포 기반

Windows 11, Node 24.21.0. **GitHub에서 워크플로를 실행하지 않았고 공개 배포하지 않았다.** DB에 접속하지 않았다.

| 확인 | 결과 |
| --- | --- |
| `npm run check`, 기존 E2E 2건 | 성공 |
| `npm run test:pages`(Pages 동작을 흉내 낸 로컬 서버) | 3건 성공: `/` 유무, 깊은 경로 직접 접근·새로고침, 하위 경로 이동, 자산, 외부 호출 없음 |
| 잘못된 API 주소·base | 빌드 실패, 값은 출력하지 않음 |
| `apps/web/.env`에 로컬 값이 있는 상태의 Pages 빌드 | 공개 빌드에 반영되지 않음 |
| CMD, PowerShell, bash | 성공 |
| 개발 서버 | 시작 화면과 깊은 경로 정상, `http://localhost:3000` 호출 |
| 배포 건너뛰기 셸 단계(임시 저장소) | 최신이면 배포, 문서만 새로우면 배포, 코드가 새로우면 건너뜀 |
| Linux, CI, 실제 Pages, meta CSP(V5) | **미실행** |

### 2026-12-31, Render 배포 기반

Windows 11, Node 24.21.0. **Render 서비스를 만들거나 배포하지 않았고 DB에 접속하지 않았다.** 로컬 `apps/api/.env`에서 DB 리전 이름만 읽었다.

| 확인 | 결과 |
| --- | --- |
| `render.yaml`을 Render 공식 JSON Schema로 검증, 잘못된 값 거부 | 성공 |
| 배포 필터와 `.dockerignore` 허용 목록 대조 | 누락 없음(빌드 파일 2개 추가) |
| `npm run check`, 기존 E2E 2건 | 성공 |
| Dockerfile의 프로덕션 설치 단계를 `.env` 없는 임시 폴더에 재현(Windows), `PORT=10000` 기동 | `live` 200(GET·HEAD), 비loopback 주소 접속 200 |
| DB 미설정 / 접속 불가 더미 DB | 둘 다 `live` 200, `ready` 503. 접속 불가는 로그 `reason: 'NETWORK'` |
| CORS | `https://canghun13.github.io`만 허용. `/api/docs` 404 |
| 비밀값 노출(더미 비밀번호, 잘못된 URL 포함) | 응답·로그에 없음 |
| Docker 빌드·컨테이너 기동·`SIGTERM` 종료 | **로컬 미실행**(Docker 없음, Windows는 `SIGTERM` 확인 불가). `main`(8658a94)의 CI `image` 작업은 성공. 이번 변경은 이미지 입력 파일을 바꾸지 않았다 |
| Render의 Blueprint·`checksPass`·절전·Rollback 동작 | 문서 확인만 |

같은 날 `main`(8658a94)의 `pages-build`·`pages-deploy` 성공(GitHub API)과 공개 주소의 루트 200, 깊은 경로 404 상태를 확인했다. 브라우저 화면·새로고침은 확인하지 않았다.

### 2026-12-31, Render 공개 환경 보안 검증

대상 `https://business-core-erp-api.onrender.com`, 한 네트워크에서 순차 요청 약 50건(04:13~04:15 UTC). DB를 쓰는 `/health/ready`는 호출하지 않았고 공인 IP를 조회·기록하지 않았다. 배포된 커밋은 Dashboard에서 확인하지 않았다.

| 확인 | 결과 |
| --- | --- |
| HTTP 접속 | 301로 HTTPS 이동 |
| 허용 Origin `https://canghun13.github.io` | `Access-Control-Allow-Origin` 일치, `Retry-After` 노출 |
| 비허용 Origin(`https://example.invalid`), 그 preflight | `Access-Control-Allow-Origin` 없음(preflight 상태는 204) |
| 허용 Origin의 preflight | 204, 메서드 `GET,HEAD,POST` |
| 보안 헤더(200·404·429) | `nosniff`, `DENY`, `no-referrer`, API용 CSP, `no-store` |
| `/api/docs` | 404(문서 화면 꺼짐) |
| `Strict-Transport-Security` | **없음** |
| preflight의 보안 헤더 | **없음**(CORS 처리에서 응답이 끝남) |
| 요청 제한(`TRUST_PROXY` 미설정) | 새 창에서 31번째 429, `Retry-After` 있음 |
| 서로 다른 `X-Forwarded-For` 위조 5회 | 모두 429. 우회 안 됨 |
| 429 상태의 preflight, `/health/live` | 204, 200(제한 대상 아님) |
| 다른 네트워크 구분(사용자 확인): 회사 PC에서 31번째 429, 제한 시간 안에 휴대전화 5G에서 요청 | **5G도 429. 두 네트워크가 제한을 함께 씀** |

판정: `TRUST_PROXY` 미설정 상태에서 **서로 다른 네트워크의 요청 제한이 공유된다**(2026-12-31 확인). 추정: 앱이 Render 프록시의 주소를 접속 주소로 보기 때문이다. 앱이 보는 주소, 전달 헤더의 구조, 신뢰할 범위는 확인하지 않았다.

### 2026-12-31, 임시 프록시 진단 구현 (로컬)

Windows 11, Node 24.21.0. **공개 API에 요청하지 않았고 배포·환경 변수·`TRUST_PROXY`를 바꾸지 않았다.** DB에 접속하지 않았다.

| 확인 | 결과 |
| --- | --- |
| 기본 꺼짐, 실행 ID·경로·메서드 불일치 | 기록 없음 |
| 주소·헤더 값·인증 헤더·쿠키·실행 ID 미노출 | 성공(단위 테스트, 로컬 서버 로그 30줄) |
| 비정상 값, 긴 `X-Forwarded-For`, 500회 반복 | `invalid` 처리, 10개까지 분석, 50줄에서 중단 |
| 켜짐·꺼짐의 상태·헤더·본문(`traceId` 제외)과 429, 로그 출력 실패 | 동일, 요청 처리 유지 |
| `npm run check`(API 67건, web 3건), 기존 E2E 2건 | 성공 |
| `proxy-probe.mjs`를 bash·PowerShell·CMD에서 로컬 서버로 실행 | 성공 |
| Linux, CI, Render에서의 관찰 | **미실행** |

### 2026-12-31, Render 프록시 운영 진단

PR #14(`482a34d`) 병합 후 `main` CI와 Render 자동 배포가 성공했다. 아래 배포 환경의 관찰과 배포 작업은 **사용자가 실행해 전달한 결과**다. IP 원문과 태그는 기록하지 않는다.

| 확인 | 결과 |
| --- | --- |
| 기록 | 한 프로세스에서 14건(회사 PC 9건, 휴대전화 5G 5건) |
| 소켓 | 모두 같은 IPv4 loopback |
| XFF(소켓에 가까운 순) | 사설 → Cloudflare → 공인 → 위조 표시값(위조 요청만). 사설·Cloudflare 주소는 요청마다 다름 |
| 공인 주소 태그 | 회사 PC는 동일. 5G의 첫 요청은 회사 PC와 같고 이후는 서로 다름 |
| `CF-Connecting-IP`, `True-Client-IP` | 14건 모두 XFF 3과 일치 |
| 위조 `CF-Connecting-IP` | 403, 앱에 도달하지 않음 |
| 위조 `True-Client-IP`·`X-Real-IP`·`Forwarded` | 404. `True-Client-IP`는 덮어씀, `X-Real-IP`는 미전달, `Forwarded`는 전달 |
| 위조 XFF 표시값 | 위치 4에 유지 |
| `PROXY_DIAGNOSTICS` 삭제와 재배포 | 성공(40.8초, Live) |
| **재배포 후 다른 프로세스에서 구조 재현** | **미실시** |

해석: XFF 3은 클라이언트 위치의 후보이며 확정이 아니다. **5G의 첫 요청이 회사 PC와 같은 태그였던 이유는 설명되지 않았다**(측정 시점의 접속 네트워크 등은 확인하지 않음). 5G의 태그 변화는 통신사 NAT 때문일 수 있으나 추정이다. 공인 IPv6 클라이언트는 관찰하지 않았다.

검토: [09](09-operations.md#프록시-주소와-전달-헤더-검증)의 공식 근거, Fastify 재현, 권장 방안. 이 작업에서 임시 진단 코드·테스트·스크립트를 제거했고 `TRUST_PROXY`와 요청 제한은 바꾸지 않았다.

### 2026-12-31, 운영 HTTP 보안(U21·U22)

대상 `https://business-core-erp-api.onrender.com`(수정 전 배포). DB를 쓰는 경로는 부르지 않았고 요청은 `GET /health/live` 1건, preflight 4건, HTTP 접속 1건이다. 같은 요청을 같은 공개 설정의 로컬 빌드에 보내 헤더의 출처를 비교했다.

| 출처 | 헤더 |
| --- | --- |
| 애플리케이션 | `Access-Control-*`, `Vary: Origin`, `Cache-Control`, `Content-Security-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, `X-Frame-Options` |
| Render 앞단(로컬에는 없음) | `server: cloudflare`, `cf-*`, `rndr-id`, `x-render-origin-server`, `alt-svc`, 압축(`content-encoding`, `Vary: Accept-Encoding`), HTTP→HTTPS 301 |

| 확인(수정 전 운영) | 결과 |
| --- | --- |
| `Strict-Transport-Security` | **모든 응답에 없음**(301 포함). hstspreload.org 조회에서 `onrender.com`은 `unknown`(목록에 없음) |
| 허용 Origin `https://canghun13.github.io`의 preflight | 204, origin 일치, credentials, 메서드 `GET,HEAD,POST` |
| `DELETE` preflight | 허용 목록에 없어 브라우저가 차단 |
| 임의 헤더 `x-not-allowed` preflight | **요청 헤더를 그대로 허용** |
| 비허용 Origin preflight | `Access-Control-Allow-Origin` 없음(차단) |

| 수정(로컬) | 확인 |
| --- | --- |
| 허용 메서드·요청 헤더 명시 | 단위·통합 테스트: 임의 헤더·`DELETE`를 반사하지 않음 |
| `HSTS_MAX_AGE` 설정 시 HSTS | 기본 없음, 설정 시 200·404·429에 있음, 잘못된 값은 기동 거부 |
| `npm run check`, 기존 E2E 2건(브라우저의 교차 origin 호출 포함), `render.yaml` 스키마 | 성공 |

**배포 후 확인(2026-12-31):** PR #16 병합(`9dc1864`), `main` Actions 성공. 배포 경과는 사용자가 전달한 결과다.

| 배포 | 결과 |
| --- | --- |
| 자동 배포 | **실패 처리:** 기동 지연으로 8분 3초에 취소. **원인 미확정** |
| 수동 재배포 | 28.3초에 성공 |
| Blueprint Manual sync와 `HSTS_MAX_AGE` 생성 후 재배포 | 31.1초에 성공 |

운영 확인(05:50 UTC, 직접 실행). 조회 요청만 보냈고 데이터와 설정은 바꾸지 않았다.

| 확인 | 결과 |
| --- | --- |
| `/health/live` 200, 없는 경로 404 | `Strict-Transport-Security: max-age=31536000` |
| 허용 Origin의 임의 헤더·`DELETE` preflight | 헤더 목록은 고정 4개, 메서드는 `GET, HEAD, POST` |
| 비허용 Origin preflight | `Access-Control-Allow-Origin` 없음 |
| Chromium에서 GitHub Pages 화면 | "API 정상", `GET /health/live` 200, 오류 없음(`VITE_API_BASE_URL` 반영 확인) |
| 같은 화면에서 임의 헤더를 붙인 요청 | 브라우저가 차단 |

**확인하지 않은 범위:**

- 429 응답의 HSTS: 요청 제한을 소진하지 않으려고 운영에서 보내지 않았다. 로컬 테스트로만 확인했다.
- Chromium 외 브라우저.
- 절전 복귀: 서버가 깨어 있는 상태에서만 확인했다.
- 자동 배포의 정상 완료(V6, U16). 다음 자동 배포에서 확인하고, 다시 지연되면 배포 로그의 기동 구간을 본다.

### 2026-12-31, 의존성 보안 재검토(U8)

Windows 11, Node 24.21.0, npm 11.19.0. `npm audit`, GitHub Advisory Database, 설치된 소스로 확인했다. 저장소의 의존성과 lockfile은 바꾸지 않았고, 해결 후보는 저장소 밖 복사본에서만 시험했다.

#### 기존 기록과의 비교

| 구분 | [앞선 검토](#2026-12-31-의존성-보안-검토) | 재검토 |
| --- | --- | --- |
| 전체 | 26 (중간 22, 높음 4) | 동일 |
| 운영(`--omit=dev`) | 4 (중간 4) | 동일 |
| 개발 전용(차이) | 22 (중간 18, 높음 4) | 동일 |
| 원인 패키지 | `glob`, `minimatch`, `parse5` | 동일. 권고는 12건(`glob` 4, `minimatch` 7, `parse5` 1) |

앞선 검토는 권고 ID를 남기지 않아 권고 단위로는 비교할 수 없다. 12건 중 일부는 2026-12-30·31에 게시됐다.

#### 의존 관계와 영향

26건은 직접 의존성 7개와 간접 19개다. 운영 4건은 직접 3개(`@fastify/static`, `@nestjs/platform-fastify`, `@nestjs/swagger`)와 간접 `glob`이며 모두 한 경로에서 전파된다.

| 구분 | 경로(설치 버전) | 권고(GHSA 앞부분 생략) | 악용에 필요한 조건 | 이 저장소 |
| --- | --- | --- | --- | --- |
| 운영 | 위 직접 3개 → `@fastify/static` 10.1.12 → `glob` 14.0.9 | `ph72`(중간), `w4g8`(낮음) | `includeChildMatches: false`와 공격자가 정한 디렉터리 이름, 또는 사용자 정의·문자열 ignore로 하위 트리를 제외 | **도달하지 않음** |
| 개발·Docker 빌드 | `@nestjs/cli` → `minimatch` 11.0.10 | `p9q2`, `69rp`, `x3pc`(중간), `49wm`, `2mvf`(낮음) | 외부에서 온 패턴·옵션·대량 파일 이름 | 입력은 저장소의 설정과 파일뿐 |
| 개발 | `jest`, `@jest/globals` → `glob` 13.0.7, `test-exclude` → `glob` 10.5.0, `minimatch` 10.2.6·9.0.9 | `3g3m`, `qxr8`, `ph72`, `w4g8`, `g3hv`, `c859` | 외부에서 온 패턴·ignore·디렉터리 이름, 중단 신호에 의존, `escape()` 사용 | 테스트 도구. 입력은 저장소의 설정과 파일뿐 |
| 개발 | `jest-environment-jsdom` → `jsdom` 26.1.0 → `parse5` 7.3.0 | `wp8c`(**높음**) | 외부 HTML 해석. 연속된 하위 서로게이트 두 개로 `RangeError` | 테스트가 만든 DOM만 해석. 빌드 결과와 이미지에 없음 |

- 운영 경로: `@fastify/static`은 [app.ts](../../apps/api/src/app.ts)의 `apiDocsEnabled`가 참일 때 Swagger가 불러온다. [render.yaml](../../render.yaml)은 `API_DOCS_ENABLED=false`다(운영 설정 화면과 운영 API는 확인하지 않았다). 켜더라도 `wildcard` 기본값이라 `glob`을 호출하지 않는다. `wildcard: false`여도 패턴은 `**/**`이고 위 두 옵션을 쓰지 않는다.
- Dockerfile의 운영 의존성 설치를 재현하니 대상 패키지는 `glob` 14.0.9와 `minimatch` 11.0.31(취약 범위 밖)만 있었다. `@nestjs/cli`, Jest, `jsdom`, `parse5`는 없었다.
- 개발 도구의 입력을 바꾸려면 저장소를 수정해야 하며, 그 권한이 있으면 취약점 없이도 코드를 실행할 수 있다.

#### 해결 후보

상위 패키지의 최신 버전(`@fastify/static` 11.0.0, `@nestjs/cli` 12.1.0, `jest`·`jest-environment-jsdom` 30.5.2)은 수정 버전을 채택하지 않았다. `npm audit`의 제안은 모두 이전 메이저로 내리는 것이다. 남는 방법은 루트 `overrides`다. 새 서비스·비용·환경 설정은 필요 없다.

| 순위 | override | 시험 결과(전체 / 운영) | 호환성 |
| --- | --- | --- | --- |
| 1 | `@fastify/static`의 `glob` 15.0.20 | 23 / 0 | 상위 범위 `^14` 밖. `glob` 14에는 `w4g8` 수정본이 없다. `wildcard: false` 정적 응답 200 확인 |
| 2 | `@nestjs/cli`의 `minimatch` 11.0.31 | 25 / 4 | 같은 메이저의 패치. 상위는 11.0.10으로 고정 |
| 3 | `parse5` 8.1.1 | 22(높음 0) / 4 | `^7` 밖의 메이저, ESM 전용. Node 24에서 `jsdom` 26 동작과 `RangeError` 해소 확인 |
| 1~3 함께 | | 18(높음 0) / 0 | 남는 18건은 Jest 계열 |
| 보류 | `glob`·`minimatch`·`parse5` 전역 override | 0 / 0 | Jest 내부의 `glob` 10·13, `minimatch` 9·10을 다른 메이저로 바꾼다. 위험에 비해 범위가 넓다 |

순위는 실행 이미지 포함 여부, 버전 이탈 폭 순이다. 긴급한 항목은 없다.

| 시험 | 결과 |
| --- | --- |
| 순위 1·3 각각, 전역: typecheck, lint, build, `check:api-types`, 테스트(api 44, web 3), 커버리지 | 성공 |
| 1~3 함께: 위 항목 중 커버리지 제외 | 성공 |
| 순위 2 단독 | audit 건수만 확인 |
| `npm run check` 전체, E2E, Swagger UI, Docker 이미지, Linux, CI | **미실행** |

적용할 때 주의:

- 기존 lockfile에는 새 override가 반영되지 않을 수 있다(`invalid` 표시). 항목을 지우고 다시 설치했더니 `parse5`가 빠져 audit이 0건으로 잘못 나온 경우도 있었다. `npm ls`로 설치 버전을 확인한 뒤 audit 결과를 읽는다.
- `chokidar` 항목이 함께 지워진다([U13](#lockfile의-chokidar-항목)). 되살린다.
- 되돌리기는 override와 lockfile 변경을 revert한다. 상위 패키지가 수정 버전을 채택하면 override를 지운다.

**후속 조치:** 순위 1~3을 별도 변경으로 적용할지 정한다(승인 전 미적용). Jest 계열은 상위 수정을 기다린다. 재검토 조건은 앞선 검토와 같고, API 문서를 운영에서 켤 때와 override 대상의 상위 버전이 나올 때를 더한다.

### 2026-12-31, 절전 해제 후 web 연결(U20)

Windows 11, Node 24.21.0, npm 11.19.0, Playwright 1.66.1(Chromium). 운영 API는 호출하지 않았고 DB에 접속하지 않았다.

**운영 관찰(사용자가 전달한 결과, 직접 실행하지 않음):**

| 관찰 | 내용 |
| --- | --- |
| API를 20분 이상 부르지 않은 뒤 Pages 접속 | API 연결 실패. **다시 시도**를 눌러도 실패 |
| Render 로그 | 06:16:45 UTC에 NestJS 신규 기동 |
| 정상 실행 중 `/health/live` | 0.250224, 0.155297, 0.167245초 |
| 정상 실행 중 `/health/ready` | 2.914508, 0.308689, 0.608594초 |
| Render Metrics | 표시 한도 512MB, 0.15 CPU. 실제 CPU·메모리 사용량은 **미확인**. 월간 대역폭 0MB 표시 |
| 최신 Docker의 SIGTERM 검증 | 회사 PC CMD에서 `docker` 명령을 인식하지 못해 **보류** |

**원인 분석:**

| 구분 | 내용 |
| --- | --- |
| 코드에서 확인 | 요청에 시간 제한이 없고 약 1초 간격으로 2번만 시도한 뒤 오류를 표시했다. **다시 시도**도 같은 2번이다 |
| 재현 | CORS 헤더 없는 503을 3번 낸 뒤 정상화하면, 수정 전 코드는 서버가 준비돼도 오류 화면에 머물렀다(E2E 실패) |
| 추정 | 운영에서도 깨어나는 동안 앞단이 CORS 헤더 없는 503·429를 냈을 수 있다. 개발자 보고에 `x-render-routing: hibernate-wake-error`(503), `hibernate-rate-limited`(429)가 있으나 공식 문서가 아니고 이 서비스에서 확인하지 않았다 |
| **미확정** | 관찰 당시의 응답 상태와, **다시 시도**를 누른 시각이 기동 완료 전인지 후인지. 기동 완료 후에도 실패했다면 이번 수정으로 설명되지 않는다 |

**수정:** [09](09-operations.md#절전-해제-중의-web-연결)의 상한 있는 재시도. 안내 문구와 화면 구성은 그대로다. API, CORS, `TRUST_PROXY`, 요청 제한은 바꾸지 않았다. 의존성 추가는 없다.

| 확인 | 결과 |
| --- | --- |
| `npm run check`(api 44, web 10) | 성공 |
| 단위: 복구, 즉시 실패, 상한 후 중단, 시도 시간 제한과 비중복, 취소 | 성공 |
| E2E 4건: 503 3번 뒤 정상 연결, 상한 후 추가 요청 없음과 **다시 시도** 복구 포함 | 성공 |
| Pages 빌드 E2E 3건 | 성공 |
| web 테스트를 CMD, PowerShell, bash에서 실행 | 성공 |
| Linux, CI, Chromium 외 브라우저, Docker | **미실행** |
| 실제 절전 해제 시간, 운영 연결 복구 | **미검증.** Pages 배포 후 확인 |

**배포 후 확인:** 15분 넘게 요청이 없는 상태에서 Pages에 접속해, 안내가 유지되다 "API 정상"이 되기까지의 시간과 브라우저 개발자 도구의 `/health/live` 응답(상태, `x-render-routing`, CORS 헤더)을 시도별로 기록한다.

### 2026-12-31, 의존성 override 적용(U8)

Windows 11, Node 24.21.0, npm 11.19.0. [재검토](#2026-12-31-의존성-보안-재검토u8)의 1~3순위 조합을 적용했다. 근거와 관리 방법은 [04](04-security-and-access.md#버전-override)에 있다. 운영 API를 호출하지 않았고 DB에 접속하지 않았다.

| 패키지 | 이전 | 적용 |
| --- | --- | --- |
| `@fastify/static`의 `glob` | 14.0.9 | 15.0.20 |
| `@nestjs/cli`의 `minimatch` | 11.0.10 | 11.0.31(최상위 사본 공유) |
| `parse5` | 7.3.0 | 8.1.1 |
| 함께 바뀐 것 | `entities` 6.0.1, `path-scurry` 3.0.3 | 9.0.0, 4.1.8. `lru-cache` 중첩 사본 제거, `minipass`는 개발 전용이 됨 |

| `npm audit` | 적용 전 | 적용 후 | 앞선 조합 시험 |
| --- | --- | --- | --- |
| 전체 | 26 (중간 22, 높음 4) | 18 (중간 18, 높음 0) | 18, 높음 0 |
| 운영(`--omit=dev`) | 4 (중간 4) | **0** | 0 |

남은 18건은 모두 개발 전용 Jest 계열(`glob` 10.5.0·13.0.7, `minimatch` 9.0.9·10.2.6)이다.

| 확인 | 결과 |
| --- | --- |
| `npm ci`, `npm ls` | 성공, override 반영·누락 없음. `npm ls --all`의 `chokidar` `invalid`는 [기존 상태](#lockfile의-chokidar-항목)이고 lockfile 항목은 보존했다 |
| `npm run check`(api 44, web 10)를 bash, PowerShell, CMD에서 실행 | 성공 |
| E2E 4건, Pages 빌드 E2E 3건, 커버리지(api, web) | 성공 |
| Swagger UI(Chromium, `API_DOCS_ENABLED=true`)의 로드와 `/health/live` Try it out | 200, 콘솔·CSP 오류 없음 |
| `@fastify/static`의 `wildcard: false`(`glob` 호출 경로) | 파일 200, 없는 파일 404 |
| `jsdom`의 연속 하위 서로게이트 | 예외 없음(7.3.0에서는 `RangeError`) |
| Dockerfile의 운영 의존성·결과물을 저장소 밖에 재현(Windows) | [check-image-runtime.mjs](../../scripts/check-image-runtime.mjs) 통과(패키지 126개), `/health/live` 200, `/health/ready` 503, API 문서 200 |
| 실제 Docker 이미지, SIGTERM | **미검증.** `docker` 없음 |
| Linux, CI | **미검증.** WSL 1에 Linux용 Node가 없다. PR의 CI에서 확인 |

`package.json`과 lockfile은 Render 배포 필터에 들어 있어 `main`에 병합하면 API가 다시 배포된다(U16). 되돌리기는 이 변경을 revert한다.

### 2026-12-31, 운영 절전 복귀와 자동 배포 관찰(U20·U16)

운영 버전 `c514c4b`(PR #20 병합). 아래는 **사용자가 실행해 전달한 결과**이며, 이 문서 작업에서는 운영을 호출하지 않았다. 시각은 KST다.

#### 절전 복귀(U20)

| 항목 | 관찰 |
| --- | --- |
| 서버 기동 로그 | 기존 기동 16:30:06, 신규 NestJS 기동 16:54:18. 실제 절전 복귀임을 확인 |
| 절차 | API를 20분 넘게 부르지 않은 뒤 GitHub Pages 접속 |
| 화면 | 절전 복귀 안내를 표시한 뒤, 새로고침이나 **다시 시도** 없이 정상 연결로 전환 |
| Chrome Network `/health/live` | HTTP 200, 17.36초, 요청 1회, 재시도 0회 |

- **실제 절전 복귀 검증은 성공이다.**
- 17.36초는 그 요청의 소요 시간이다. 접속부터 화면이 전환되기까지의 시간은 따로 측정하지 않았다.
- **운영에서 503·429는 발생하지 않았다.** 그 재시도 경로는 로컬 테스트로만 확인한 상태이며 운영에서는 미검증이다.
- [앞서 관찰한 연결 실패](#2026-12-31-절전-해제-후-web-연결u20)의 원인은 여전히 확정하지 않는다.

#### 자동 배포(U16, V6)

| 항목 | 관찰 |
| --- | --- |
| 결과 | `c514c4b` 자동 배포 성공 |
| Render의 공식 Duration | 1분 18초 |
| 화면의 Deployed 표시 | 16:28:50 |
| NestJS 기동 로그 | 16:30:06 |
| 서비스 live | 16:30:08 |
| 진행 중 화면 | 0초 표시가 약 1~2분 지속된 것으로 관찰 |

- 0초 표시는 화면 갱신 지연일 수 있다. 실제로 무엇을 기다렸는지는 **미확정**이다.
- 이번 자동 배포는 정상 완료됐다. [`9dc1864`의 지연](#2026-12-31-운영-http-보안u21u22) 원인은 **미확정**으로 남는다.

### 2026-12-31, TiDB 트랜잭션·동시성 검증 시도(U6)

회사 PC(Windows 11, Node 24.21.0). **TiDB에 접속하지 않았고 트랜잭션·동시성은 검증하지 못했다.** 데이터·스키마·권한은 바꾸지 않았다.

| 선행 조건 | 확인한 상태 |
| --- | --- |
| `erp_dev` 인증정보 | **없음.** `apps/api/.env`는 root다. 환경 변수와 로컬의 암호화 파일에서 찾지 못했고 `erp-secrets` 원격에는 커밋이 없다 |
| 시험 테이블 | 저장소에 모델·마이그레이션이 없고, 앞선 시험 테이블은 삭제했다([기록](#2026-12-30-db-계정-분리와-외래키-인수인계)). 현재 테이블 목록은 조회하지 못했다 |
| 테이블 생성·정리 | `erp_migrate` 인증정보가 없고(U7), 이번 작업은 `DROP`을 금지해 만든 테이블을 정리할 수 없다 |

root로 대신 실행하지 않았다. [보류 검증의 시나리오](#u6-실행-절차)(커밋, 롤백, 동시 차감, 동시 삽입, 교착 재시도)는 **모두 미검증**이며 시험 코드도 만들지 않았다.

**변경:** `npm run test:db`는 접속 계정이 `erp_dev`가 아니면 접속 전에 실패한다([db-account.ts](../../apps/api/test/db-account.ts)). 이전에는 이 PC에서 root로 접속했다. 계정 이름만 확인하며 권한은 기존 읽기 전용 검증이 조회한다.

| 확인 | 결과 |
| --- | --- |
| 현재 설정(root)의 `npm run test:db`를 bash와 CMD에서 실행 | 접속 전 거부, 실행한 테스트 0건 |
| 계정 판별 단위 테스트(8건 추가, api 52건) | 성공. 거부 메시지에 접속 정보 없음 |
| `erp_dev`로 `test:db` 통과, Linux, CI | **미실행** |

**재개 조건(당시):** 이 PC에 `erp_dev`를 전달하고(U5), `erp_migrate`의 주입 방법(U7)과 시험 테이블의 생성·임시 `DROP`을 승인받는다. 이후 정책이 바뀌었다([계정 통합](#2027-01-01-db-계정-통합-전환)).

### 2026-12-31, 집 PC의 인증정보 암호화 파일 주입(U5)

집 PC(Windows, PowerShell). 아래는 **사용자가 실행해 전달한 결과**이며, 이 문서 작업에서는 DB 테스트와 앱 기동을 반복하지 않았다. **집 환경만 검증했고 U5는 완료가 아니다.**

| 확인 | 결과 |
| --- | --- |
| 기존 age 키와 암호화 파일 `dev.env` | 새로 만들지 않고 재사용 |
| `.sops.yaml`에 회사 PC의 age 공개키 추가, `sops updatekeys dev.env` | 성공 |
| `sops filestatus dev.env` | `encrypted: true` |
| Private `erp-secrets`의 최초 `main` 커밋·푸시 | 완료. 파일 3개 확인 |
| `sops exec-env ../erp-secrets/dev.env "npm run test:db"` (`erp_dev`) | 12/12 통과, 총 50.253초 |
| 위 테스트의 TLS, 인증서 검증, DB 접근, 권한 조회, Prisma 타입·오류 처리, health/ready | 통과 |
| `sops exec-env ../erp-secrets/dev.env "npm run dev"` | NestJS 컴파일 오류 0건, 정상 기동 |
| 로컬 3000번 포트, `/health/ready` | 응답 `{"status":"ok"}` |
| 검증 후 개발 서버 | 종료 |

**미검증·미완료:**

- 회사 PC의 `erp-secrets` clone, 복호화, 환경 변수 주입, DB 통합 테스트, 앱 기동
- Linux 호환성
- 주입한 환경 변수와 `.env`의 우선순위
- 기존 root `.env` 정리. 대체 환경을 검증한 뒤 진행한다.
- 트랜잭션·동시성(U6)과 마이그레이션 인증정보(U7)

### 2027-01-01, 주입한 환경 변수와 `.env`의 우선순위(U5)

Windows 11(PowerShell·CMD), Node 24.21.0, SOPS 3.13.3. **실제 DB와 실제 인증정보를 쓰지 않았다.** `apps/api/src`와 `prisma.config.ts`를 `apps/api`와 같은 배치의 임시 폴더로 변환해 더미 `.env`를 두고 실행했다. DB 주소는 로컬 TCP 서버 두 개로 대신해, 어느 쪽에 접속했는지로 판정했다. 이 PC에는 `apps/api/.env`가 없었고 만들지 않았다.

| 확인 | 결과 |
| --- | --- |
| 앱(`main.js`), 주입 없음 | `.env`의 `PORT`, `DATABASE_URL`, `CORS_ORIGINS` 적용 |
| 앱, 같은 항목을 환경 변수로 주입 | 주입한 `PORT`로 기동, 주입한 `CORS_ORIGINS` 허용, `/health/ready`가 주입한 DB 주소에만 접속(대역이라 503) |
| `.env`에만 있는 항목(`HSTS_MAX_AGE`) | 주입이 있어도 적용됨 |
| Prisma CLI 설정(`prisma.config.ts`) | 주입한 `DATABASE_URL` 우선, 주입이 없으면 `.env` 값 |
| 빈 `DATABASE_URL`을 주입 | `.env` 값으로 되돌아가지 않음(Prisma 설정) |
| 더미 값 암호화 파일의 `sops exec-env`, PowerShell·CMD | 위 앱·Prisma 설정의 우선순위와 같음. 암호화에는 기존 age 공개키를 썼고 새 키를 만들지 않았다 |
| PowerShell에 다른 `PORT`가 이미 있는 상태의 `sops exec-env` | 암호화 파일의 값이 적용됨 |
| 회귀 테스트 [env-precedence.spec.ts](../../apps/api/test/env-precedence.spec.ts) | 5/5 통과. `main.ts`가 `.env`로 덮어쓰게 임시 변경하면 1건 실패함을 확인하고 원복 |

우선순위는 **항목 단위**다. 암호화 파일에 없는 항목은 `.env` 값이 남고, 주입이 빠진 `DATABASE_URL`은 `.env`의 계정을 쓴다. DB에 접속하기 전의 계정 확인은 계속 필요하다.

**미검증:** Linux, CI, `database.db-test.ts`의 병합 경로(DB 테스트라 실행하지 않았다. 코드상 `process.env`가 `.env` 뒤에 펼쳐진다), 실제 `dev.env`와 `.env`를 함께 둔 실행. 이 결과는 회사 PC의 복호화 검증이 아니다.

### 2027-01-01, `erp_migrate` 검증 시도(U7)

`erp_migrate`의 로컬 암호화 파일 보관 방식과 읽기 전용 검사 명령을 만들어 더미 값으로 확인한 뒤 실제 접속을 시도했다. 접속은 **인증 실패**(`P2010`, `AUTHENTICATION`)였고 TLS와 권한은 확인하지 못했다. 원인을 값으로 대조해 확정하지는 않았다. 이 시도에서 만든 `migrate.env`는 삭제했고, 구현은 계정 통합 결정에 따라 **커밋하지 않고 폐기**했다. 비밀번호 재발급과 계정·권한 변경은 하지 않았다.

이후 이 PC에 남은 2026-12-30 작업 기록(당시 스크립트와 완료 보고)을 확인했다.

| 항목 | 기록 |
| --- | --- |
| 계정 | `erp_dev`, `erp_app`, `erp_migrate`를 스크립트로 생성. 비밀번호는 무작위 생성 |
| `erp_dev` 비밀번호 | `dev.env`에 암호화해 저장 |
| `erp_app`·`erp_migrate` 비밀번호 | **저장하지 않음.** 배포할 때 root로 다시 발급하기로 함 |

저장하지 않았다는 사실이 문서에 빠져 있어, 위 접속 시도는 비밀번호가 있다는 전제로 진행됐다.

### 2027-01-01, DB 계정 통합 전환

[ADR-0010](../adr/0010-single-business-db-account.md)에 따른 전환. 계정 삭제, 권한 변경, 비밀번호 재발급은 하지 않았다.

| 확인 | 결과 | 확인 방법 |
| --- | --- | --- |
| 전환 전 Render의 접속 계정 | **root** | 사용자 확인(Dashboard) |
| `dev.env` 주입 + `npm run test:db` (작업 PC, Windows) | `erp_dev`, `test` DB, TLS. 12/12 통과(46.7초) | 실행 |
| Render `DATABASE_URL`을 `erp_dev`로 변경 후 재배포 | 커밋 `e04b17b`, Live(31.8초) | 사용자 확인 |
| 전환 후 계정 이름, 클립보드 정리 | `erp_dev` 확인, 정리 완료 | 사용자 확인 |
| 전환 후 공개 `/health/ready` | 200 `{"status":"ok"}` | 사용자 확인, 별도 호출 |

**남은 확인:** 회사 PC의 `dev.env` 복호화·`test:db`·앱 기동과 root `apps/api/.env` 제거(U5), 노출 범위에 있던 root 비밀번호의 교체 여부(U23).

### 2027-01-01, root 마이그레이션의 명령줄 노출 조사(U25)

Windows 11, Node 24.21.0, Prisma 7.10.1. **실제 DB에 접속하지 않았고 실제 root 비밀번호를 쓰지 않았다.** 비밀번호를 숨겨 입력받아 Prisma 자식 프로세스의 환경 변수로만 넘기는 도구를 임시로 만들어 확인했으나, 아래 원인으로 목표를 충족하지 못해 **도구와 테스트는 커밋하지 않고 제거했다.**

**원인:** Prisma CLI는 `prisma.config.ts`의 접속 문자열을 `--datasource {"url": ...}` 인자로 schema engine에 넘긴다(설치된 `prisma/build/cli.js`로 확인). 접속값을 환경 변수로만 주입해도 engine의 명령줄에는 비밀번호가 올라간다.

| 확인 | 결과 | 방법 |
| --- | --- | --- |
| schema engine의 명령줄 | **인코딩된 더미 비밀번호가 보임.** 부모 `node` 프로세스의 명령줄에는 없음 | Windows 프로세스 조회, 응답하지 않는 로컬 서버 |
| 특수문자·한글 비밀번호 전달 | engine이 보낸 인증값이 원문과 일치 | 로컬 가짜 MySQL 서버. 이 확인만 인증서 검증을 끔 |
| TLS를 지원하지 않는 서버, 자체 서명 인증서(`sslaccept=strict`) | 인증값 수신 0건. 자체 서명은 `P1011` | 로컬 가짜 MySQL 서버 |
| 다른 전달 방법 | 찾지 못함. engine 도움말의 접속 옵션은 `--datasource`뿐이고, 실행 파일에서 `MYSQL_PWD`·`DATABASE_URL` 문자열을 찾지 못했다. 패키지의 `schema_engine_bg.wasm`은 CLI 코드에서 참조를 찾지 못했다 | 설치된 파일 확인 |

**공식 자료(2027-01-01 조회, 문서 확인):**

- [prisma/orm #30763](https://github.com/prisma/orm/issues/30763): 같은 문제가 7.10.1에 대해 보고됐고 열려 있다. 수정 PR, 수정 버전, 7.x 반영 계획을 찾지 못했다. Linux에서 다른 사용자가 `/proc/<pid>/cmdline`으로 읽을 수 있다는 것은 이 보고의 내용이며 여기서 실행해 확인하지 않았다.
- [Prisma 7 설정 문서](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference): `datasource.url`은 필수이고 `adapter`·`engine` 옵션은 제거됐다. 노출을 막는 설정은 찾지 못했다.
- [Prisma 8 지원 DB](https://www.prisma.io/docs/orm/supported-databases): MySQL은 Early Access이고 `db` 명령은 MySQL 8.4 미만 서버를 거부한다. TiDB 지원 언급은 찾지 못했다.

**대안(모두 미검증, 채택하지 않음):**

| 대안 | 장점 | 단점 | 정책 충돌 |
| --- | --- | --- | --- |
| A. GitHub Actions에서 수동 실행 | `migrate deploy` 유지, 어느 환경이든 같은 방법. 인자 노출이 일회용 runner 안에 머묾 | root를 GitHub secret에 잠시라도 저장. 공개 저장소의 로그 노출 위험. CI용 실행 수단 구현 필요 | [ADR-0010](../adr/0010-single-business-db-account.md): root를 GitHub에 저장하지 않음, 개발 PC에서 실행 |
| B. TiDB SQL 편집기로 적용 후 `erp_dev`로 `migrate resolve --applied` | root가 명령줄에 오르지 않음 | 수동 적용의 누락·불일치 위험. `erp_dev`는 인자에 노출. DML 권한으로 `resolve`가 되는지, `_prisma_migrations`가 없을 때의 동작을 모름. [핫픽스 문서](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/patching-and-hotfixing)와 [`resolve` 문서](https://www.prisma.io/docs/cli/v7/migrate/resolve)의 설명이 다름 | [09](09-operations.md#7-배포와-마이그레이션): `migrate deploy`만 사용 |
| C. 노출을 감수하고 개발 PC에서 실행 | `migrate deploy` 유지, 추가 구성 없음 | 프로세스 조회, 명령줄 감사 로그, 보안 프로그램에 남을 수 있음. 특정 PC로 한정하는 조건은 채택하지 않기로 함 | [09](09-operations.md#수동-마이그레이션): root를 명령행 인자에 남기지 않음 |
| D. Node 로컬 인증 중계 | `deploy` 유지, root가 인자에 없음 | MySQL 인증·TLS 직접 구현, 실행 중 열린 로컬 포트, 중계용 인증서 필요 | 새 구성 요소라 ADR 필요 |
| E. 수정 버전 대기 | 정책 변경과 새 위험 없음 | 일정이 없어 첫 마이그레이션이 막힐 수 있음 | 없음 |

**결정:** U25는 **미해결**로 둔다. 인증정보 관리 정책과 ADR-0010은 바꾸지 않는다. **U25가 해결될 때까지 U6의 시험 테이블 마이그레이션을 포함한 실제 마이그레이션을 보류한다.** DB 스키마를 바꾸지 않는 검증(U5의 회사 PC·Linux, U9·U10·U14·U15 등)은 이 항목과 무관하게 진행할 수 있다.

### 2027-01-01, web CSP 적용과 로컬 검증(U15)

Windows 11, Node 24.21.0, Vite 8.4.6, antd 6.7.5, Playwright 1.66.1(Chromium). **공개 배포하지 않았다.** DB에 접속하지 않았다. 정책과 근거는 [04](04-security-and-access.md#web-csp)에 있다.

**적용 전 상태(공개 환경, 읽기 요청):** Pages의 HTML에 meta CSP가 없고 응답 헤더에도 CSP·`X-Frame-Options`가 없다(HSTS는 있음). Render `/health/live`는 `default-src 'none'; frame-ancestors 'none'`을 보낸다.

| 확인 | 결과 |
| --- | --- |
| `style-src 'self'`만 쓴 시험(현재 방식) | 스타일이 막혀 화면이 깨짐(위반 14건·8건). 스크립트 위반은 없음 |
| `theme.zeroRuntime` + `antd.css` 시험(채택하지 않음) | CSS 985KB(gzip 108KB)가 늘고 `<style>` 주입이 남아 위반 5건·3건 |
| `npm run test:pages` | 5/5. 시작 화면·깊은 경로·새로고침·이동에서 위반 0건, 스타일 적용 |
| 비허용 동작 차단(위 테스트 중 2건, `index.html`과 `404.html`) | 인라인·외부 스크립트, 이벤트 속성, 문자열 `setTimeout`(eval), 외부 이미지·CSS `url()`, `object`, `base`, 외부 `fetch`, 폼 전송 모두 차단. 실행·유출 없음 |
| `npm run test:e2e`(빌드 + 실제 API, `localhost`) | 4/4. API 연결 성공, CORS 유지, 절전 해제 재시도와 다시 시도 버튼까지 위반 0건 |
| 공개 API 주소로 `build:pages` | `connect-src 'self' https://business-core-erp-api.onrender.com`, `404.html` 동일 |
| 개발 서버 HTML | meta 없음(의도) |
| `npm run check` | 통과(CSP 생성 단위 테스트 포함) |

**미검증:** 공개 Pages에서의 동작, Firefox·Safari·모바일, Linux·CI 실행, 화면에 아직 없는 Ant Design 컴포넌트(Modal, Table, Dropdown 등), Swagger UI 재확인(API는 바꾸지 않음).

**배포 후 확인(U15 해결 조건):**

1. `main` 병합 뒤 CI의 `pages-deploy` 성공을 확인한다.
2. 공개 주소의 `/`와 임의의 깊은 경로 HTML에 meta가 있고 `connect-src`가 공개 API origin인지 본다.
3. Chrome·Edge와 가능하면 Firefox·Safari에서 개발자 도구를 연 채 열어, CSP 오류 없이 화면 스타일이 적용되고 "API 정상"이 표시되는지 본다. 깊은 경로 새로고침과 "처음으로" 이동도 확인한다.
4. 콘솔에서 `fetch('https://example.com')`이 CSP로 거부되는지 본다.

### 2027-01-01, web CSP 공개 환경 확인(U15)

[PR #27](https://github.com/canghun13/business-core-erp/pull/27) 병합과 GitHub Pages 배포 뒤 **사용자가 공개 화면에서 확인해 알려 준 결과**다. 이 기록을 위해 검사를 다시 실행하거나 공개 API를 호출하지 않았다. 사용한 브라우저와 버전은 기록되지 않았다.

| 확인 | 결과 |
| --- | --- |
| GitHub Pages 배포 | 완료 |
| 공개 화면 | 스타일 적용, API 정상 표시 |
| 브라우저 콘솔의 적용 정책 | `connect-src 'self' https://business-core-erp-api.onrender.com` |
| 콘솔의 `fetch('https://example.com')` | CSP가 차단 |
| 깊은 경로 `/csp-test` | 직접 접근, 새로고침, "처음으로" 복귀 정상 |
| `favicon.ico` | 404. CSP와 무관하며 UI 작업 때 처리한다 |

**확인으로 기록하지 않는 것:** `/`와 깊은 경로의 HTML 원문에서 meta를 직접 검사하는 것, CI `pages-deploy` 작업 로그, 콘솔 전체의 CSP 위반 0건 여부. 인라인 스크립트·외부 자원·폼 전송 차단은 공개 환경에서 따로 시험하지 않았고 [로컬 검증](#2027-01-01-web-csp-적용과-로컬-검증u15) 결과만 있다.

**U14:** U14에 남아 있던 조건은 브라우저의 하위 경로·새로고침 확인이다. 위 표의 `/csp-test` 결과가 이 조건을 채워 U14도 **해결**로 둔다. 확인한 하위 경로는 `/csp-test` 하나이고, 직접 접근한 깊은 경로의 HTTP 상태가 404인 것은 `404.html` 방식의 알려진 동작이다([09](09-operations.md#github-pages-배포)).

**결정:** 위 확인으로 U15를 **해결**로 둔다. 다음 제약은 해결된 것이 아니라 그대로 남는다.

- meta CSP는 클릭재킹을 막지 못하고 위반 보고를 수집하지 않는다.
- 스타일의 `'unsafe-inline'`을 허용한다. `'self'`에는 같은 origin의 다른 Pages 사이트가 포함된다([04](04-security-and-access.md#web-csp)).
- Firefox·Safari·모바일과 화면에 아직 없는 Ant Design 컴포넌트는 미검증이다.

**회귀 검증:** 인증과 업무 화면을 구현할 때 새 컴포넌트·자원·연결·폼 동작이 CSP와 맞는지 E2E의 위반 검사로 다시 확인한다.

### 2027-01-01, 요청·경로·오류 타입 계약(U11·U12)

Windows 11, Node 24.21.0, NestJS 12.8.0, @nestjs/swagger 12.2.0, swagger-typescript-api 13.15.0, TypeScript 6.0.3. DB에 접속하지 않았고 배포하지 않았다.

**발견과 수정:** `/health/ready`의 503은 스키마 없이 선언돼 있었고 429는 선언이 없었다. 오류 필터는 예외의 `errors[]`를 버리고 항상 빈 배열을 보냈다. [problem.ts](../../apps/api/src/common/problem.ts)의 `ProblemDetails` 선언, `errors[]`의 `field`·`code` 전달, 생성 단계의 검사 두 가지를 더했다.

요청 본문을 받는 업무 API가 없어 [api-contract.spec.ts](../../apps/api/test/api-contract.spec.ts)의 **테스트 전용 컨트롤러**를 썼다. 빌드와 공개 API에 포함되지 않는다.

| 구분 | 확인 | 결과 |
| --- | --- | --- |
| 생성·컴파일 | 실제 데코레이터 → OpenAPI → web 타입 생성 → `tsc` | 필수·선택 필드, 중첩 배열, 열거값, 경로 매개변수, `ProblemDetails`가 선언대로 생성됨. 필수 누락·타입 오류·열거값 밖·선언 밖 필드·경로 매개변수 누락은 컴파일 실패 |
| 생성 검사 | 스키마 없는 4xx 응답, 필드가 없는 DTO | 생성 실패. 필드 일부가 빠진 DTO는 통과함(실제 Swagger 출력으로 확인) |
| 런타임(테스트 컨트롤러) | `ParseUUIDPipe`에 UUID가 아닌 값 | 400, 선언한 스키마와 같고 입력값을 돌려주지 않음 |
| 런타임(테스트 컨트롤러) | 예외의 `errors[]` | 422에 `field`·`code`만 전달 |
| 런타임(테스트 컨트롤러) | 필수값이 없고 타입이 다른 본문 | **거부하지 않음(201).** 입력 검증기가 없다 |
| 런타임(실제 앱) | `/health/ready`의 503·429 | 선언한 스키마와 같음 |
| 전체 | `npm run check`, `npm run test:e2e`, `git diff --check` | 통과 |

**미검증·남은 결정:**

- 요청 본문의 런타임 검증(필수값, 타입, 길이·범위, 선언 밖 필드 거부)과 검증 실패의 `errors[]` 생성. 검증 라이브러리가 필요할 수 있어 첫 입력 API에서 ADR로 정한다.
- 실제 업무 API의 DTO·경로 매개변수와 web 호출 코드.
- `code`는 `string`이다. 코드 목록 타입은 업무 코드가 생길 때 정한다. web의 실행 중 응답 검증 여부도 정하지 않았다. 지금 web은 오류 본문을 읽지 않는다.
- 요청 헤더(`Idempotency-Key`)는 `ApiEndpoints`에 없다.
- Linux·CI·Docker에서의 실행.

### 2027-01-01, Pages 실패와 API 배포 관문(U18)

GitHub 공개 API(읽기)와 Render·GitHub 공식 문서를 확인했다. **실패를 일으키지 않았고 배포를 실행하지 않았으며** Render Dashboard는 보지 않았다.

**구조:** `check` → `image` → `pages-build` → `pages-deploy`가 [ci.yml](../../.github/workflows/ci.yml) 한 곳에 있어 GitHub Actions check suite 하나가 된다. Render는 [`checksPass`](../../render.yaml)로 그 커밋의 검사를 본다.

| 상황 | `pages-*` 결과 | API 자동 배포 | 근거 |
| --- | --- | --- | --- |
| 정상 | success | 진행 | **관찰.** `88c3b98`, `c514c4b`, `a27989b`, `482a34d`, `9dc1864` |
| `pages-deploy` 실패 | failure, suite도 failure | 차단 | suite의 failure는 **관찰**(`8658a94` 첫 시도, Render 서비스 생성 전). 차단은 문서 확인 |
| `pages-build` 실패 | failure, `pages-deploy`는 skipped | 차단 | 문서 확인(실패가 하나라도 있으면 배포하지 않음) |
| 작업 취소·시간 초과 | cancelled 등 | 차단 | 문서 확인(`success`·`neutral`·`skipped`만 통과) |
| main에 더 새 코드가 있어 건너뜀 | skipped | 진행할 수 있음 | 문서 확인. 그 커밋의 검사는 통과한 것이다 |
| 문서만 변경 | skipped | 배포 없음 | **관찰.** `f855d0d`는 suite success, Render 배포 기록 없음 |

**나중에 생기는 check에 의한 우회:** `needs`로 대기하는 작업의 check는 앞 작업이 끝나야 생긴다(`8658a94`의 작업 생성 시각). Render 문서에는 이런 check를 기다리는지에 대한 설명이 없다. 위 5개 커밋에서 Render 배포 기록(GitHub Deployments)은 앞 작업이 끝난 때가 아니라 **suite 전체가 끝난 3~4초 뒤**에 생겼다. 성공 사례의 관찰이며 Render의 보증은 아니다. 실행 없는 `render` check suite는 `queued`로 남지만 배포를 막지 않았다.

**판단:** 차단 동작은 [ADR-0009](../adr/0009-render-deployment.md)의 정책과 같아 워크플로와 `render.yaml`을 바꾸지 않았다. 설정 전제(워크플로 하나, `continue-on-error`·`workflow_run` 없음, `checksPass`)를 검사하는 테스트를 더했고, 전제를 깬 임시 복사본 3건에서 실패하는 것을 확인했다.

**미검증:**

- 서비스가 있는 상태에서 실패·취소한 커밋을 Render가 실제로 배포하지 않는지. 지금까지 `main`에 그런 커밋이 없다.
- 차단된 API 변경이 뒤의 커밋이나 실패 작업 재실행으로 언제 배포되는지. 배포 필터의 비교 기준은 확인하지 못했다([대응](09-operations.md#실패-대응)).
- Manual Deploy·deploy hook·Blueprint sync·Rollback이 검사를 확인하는지. 문서에 설명이 없으므로 확인하지 않는다고 보고 [09](09-operations.md#서비스-생성)의 수동 확인을 따른다.
- `pages` concurrency 대기열에서 밀려 취소되는 경우(배포 세 건이 겹칠 때)와 연속 커밋의 배포 순서.

### 2027-01-01, Render Rollback과 자동 배포 재개(U19)

**Rollback, 재배포, 설정 변경을 실행하지 않았고** Render Dashboard를 보지 않았다. DB에 접속하지 않았다. 절차는 [09](09-operations.md#되돌리기와-자동-배포-재개)에 있다.

| 내용 | 근거 |
| --- | --- |
| Rollback은 이전 산출물을 쓰고 빌드하지 않는다. 환경 변수도 대상 배포의 값이 된다. 저장된 설정은 덮어쓰지 않는다 | Render 문서 [Rollbacks](https://render.com/docs/rollbacks) |
| Rollback은 실패해도 자동 배포를 끈다. Settings에서 다시 켜면 연결 브랜치의 최신 커밋을 배포한다(시점 설명 없음) | Rollbacks, [Deploys](https://render.com/docs/deploys) |
| Dashboard·deploy hook의 특정 커밋 배포는 자동 배포를 끄고, CLI·API는 끄지 않는다. 이 경로들의 CI 검사 적용은 **설명이 없다** | Deploys |
| Free 산출물은 현재 Live가 아니면 7일 뒤 만료, Hobby는 직전 5개 보관 | Rollbacks |
| 빌드 시간 월 500분. 결제 수단 없이 소진하면 새 빌드가 막힌다 | [Free](https://render.com/docs/free), [요금](https://render.com/pricing) |
| Blueprint sync는 Dashboard에서 바꾼 값이 `render.yaml`과 다르면 덮어쓴다. `autoDeployTrigger`에 적용하면 Rollback이 끈 자동 배포가 다시 켜진다 | [IaC 문서](https://render.com/docs/infrastructure-as-code)의 일반 규칙에서 **추론** |
| `render.yaml`은 `autoDeployTrigger: checksPass`, `DATABASE_URL`은 `sync: false` | 설정 확인 |
| API의 GitHub 배포 기록: 최신 `88c3b98`, 직전 `e04b17b`(2027-01-01 01:23:45 UTC, 계정 전환 재배포), 그 전은 `c514c4b` 이하 | GitHub 공개 API **관찰**. Dashboard의 배포 목록과 대조하지 않았다 |

**발견:** [계정 전환](#2027-01-01-db-계정-통합-전환) 전의 배포로 Rollback하면 문서상 root의 `DATABASE_URL`이 되살아난다. [ADR-0010](../adr/0010-single-business-db-account.md)에 어긋나므로 09에서 금지했다. 코드와 설정은 바꾸지 않았다.

**미검증(운영에서만 확인 가능):**

- Rollback 후 Auto-Deploy가 Off가 되는지, 다시 켰을 때 최신 커밋이 배포되는 시점과 검사 대기 여부.
- Rollback이 `DATABASE_URL`을 실제로 되돌리는지, Blueprint sync가 자동 배포를 다시 켜는지. 두 항목은 **시험 목적으로 실행하지 않는다.**
- [U18](#2027-01-01-pages-실패와-api-배포-관문u18)의 수동 경로가 검사를 확인하는지. 문서에 설명이 없다는 점은 그대로다.

**운영 검증 절차(미실행, 사용자 승인·실행):** 자동 배포 재개까지의 왕복을 한 번 확인한다.

1. 전제: `main`의 CI 성공, 진행 중인 배포 없음, 빌드 시간 여유. 대상 `e04b17b`의 Rollback 버튼이 켜져 있음(산출물은 2027-01-08 무렵 만료될 수 있다). 그 뒤에는 계정 전환 이후의 직전 배포를 대상으로 한다.
2. 09의 절차대로 Rollback하고, Auto-Deploy 표시, `live`·`ready` 200, 계정 이름을 기록한다. `e04b17b`와 `88c3b98`의 차이는 오류 응답 계약이며 지금의 web은 `/health/live`만 호출한다.
3. Auto-Deploy를 After CI Checks Pass로 켜고, 배포가 시작되는지와 그 커밋·시각을 기록한다. 시작되지 않으면 Deploy latest commit을 실행한다.
4. 배포 커밋, `live`·`ready`, 공개 화면, Auto-Deploy 표시를 확인한다.

복구 가능성: 현재 코드는 `main`에 있어 Deploy latest commit으로 돌아올 수 있고, 빌드가 막히면 돌아올 수 없으므로 1의 여유 확인이 필요하다. 비용은 0원이며 복귀 배포가 빌드하면 빌드 시간을 쓴다.

### 2027-01-01, Linux·Docker 통합 실행(U10)

`main`의 CI 실행 결과를 GitHub 공개 API로 읽었다. **작업·단계의 성공 여부와 시간만 확인했고 로그 본문은 읽지 않았다.** 새로 실행하거나 배포하지 않았고 DB에 접속하지 않았다. 로컬 PC에는 Docker와 WSL이 없다.

대상: [`d3bf655`의 실행](https://github.com/canghun13/business-core-erp/actions/runs/53083910789)(`ubuntu-latest`). 이후 `main`(`94222b7`)까지는 문서만 바뀌었다. 계약 테스트를 더한 [`88c3b98`의 실행](https://github.com/canghun13/business-core-erp/actions/runs/53081998196)도 같은 결과다.

| 단계 | 결과 | 이 단계가 확인하는 범위([ci.yml](../../.github/workflows/ci.yml)) |
| --- | --- | --- |
| `check`: `npm ci`, `npm run check` | 성공(33초) | Linux에서 workspaces 설치, API 빌드, OpenAPI 생성, web 타입 일치(`check:api-types`), [계약 테스트](../../apps/api/test/api-contract.spec.ts)의 타입 생성과 `tsc` |
| `check`: E2E 2단계 | 성공 | Linux의 빌드 결과와 실제 API |
| `image`: 빌드 | 성공(24초) | 계약 선언이 든 API를 실제 Dockerfile로 빌드 |
| `image`: 런타임 의존성 | 성공 | 네트워크 없이 의존성 누락 검사, Prisma client·드라이버 적재 |
| `image`: 기동 | 성공 | 512MB·0.1 CPU, `PORT=8080` 주입, `DATABASE_URL` 없음, 90초 안에 `live` 200 |
| `image`: 응답 | 성공 | `node` 사용자, `ready` 503과 `DATABASE_UNAVAILABLE` |
| `image`: 종료 | 성공 | `SIGTERM` 30초 안, 종료 코드 0 또는 143, OOM 없음 |

**판단:** U10의 범위(타입 생성의 Linux·CI 실행, 생성 대상 API의 실제 이미지 빌드·실행)를 확인해 **해결**로 둔다. 타입 생성기는 web의 개발 의존성이라 이미지에서는 생성을 실행하지 않는다. 설정 읽기와 Dockerfile에는 호스팅 전용 분기가 없고, 실제 문제를 찾지 못해 코드와 설정은 바꾸지 않았다.

**U10 밖의 미검증:**

- 이미지 안에서 `API_DOCS_ENABLED=true`의 OpenAPI 문서·Swagger UI. 공개 환경은 끈다. Windows에서 운영 의존성을 재현해 200을 확인한 [기록](#2026-12-31-의존성-override-적용u8)만 있다.
- CI 컨테이너에 주입한 변수는 `PORT`뿐이다. `CORS_ORIGINS`, `HSTS_MAX_AGE`, `DATABASE_URL` 주입은 Render의 [기존 확인](#2026-12-31-render-공개-환경-보안-검증)과 [계정 전환](#2027-01-01-db-계정-통합-전환)에 기대며 CI에서 반복하지 않는다.
- 로그에 찍힌 기동 시간·메모리 값, 이미지에 생성기가 없는지의 직접 검사.

### 2027-01-01, 백업·복원 검토(U1)

Windows 11, age 1.4.0, Windows PowerShell 5.1. **DB에 접속하지 않았고** 인증정보·실제 age 키를 읽지 않았다. 덤프와 복원을 실행하지 않았고 설치·가입도 하지 않았다.

**로컬 확인(더미 SQL 약 1MB, 한 번 쓰고 지운 임시 키):**

| 확인 | 결과 |
| --- | --- |
| 수신자 두 개로 암호화, 각 키로 복호화 | 둘 다 원본과 SHA-256 일치. 암호문에 원문 문자열 없음 |
| 수신자가 아닌 키 | 실패, 출력 파일 없음 |
| 1바이트 변조, 끝부분 잘림 | 복호화 실패(종료 코드 1). **앞의 평문 1MiB가 출력 파일에 남음** |
| 암호문의 SHA-256 대조 | 변조를 검출 |
| PowerShell 5.1 `>`로 저장 | BOM이 붙어 **복호화 불가**. `-o`는 정상 |

**공식 문서 확인(실행하지 않음):**

| 내용 | 근거 |
| --- | --- |
| 무료 Starter는 하루 한 번 자동 백업, 보관 1일, 수동 백업·PITR 없음. 복원은 **새 인스턴스**로만 하며 사용자·권한은 복원되지 않는다. 삭제한 인스턴스를 되살리는 방법은 안내되지 않는다 | [Backup and restore](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/) |
| 콘솔 Export는 SQL·CSV와 스키마 파일을 일관성 있게 내보낸다. 로컬 다운로드는 **`ticloud` CLI**가 필요하고 2일 뒤 만료된다. 다른 대상은 외부 객체 저장소다. 무료 한도에서의 RU·과금은 설명이 없다 | [Export](https://docs.pingcap.com/tidbcloud/serverless-export/) |
| 콘솔의 로컬 파일 Import는 CSV만(250MiB, 작업당 파일 하나) | [Import local files](https://docs.pingcap.com/tidbcloud/tidb-cloud-import-local-files) |
| 무료 인스턴스는 조직당 5개까지, 인스턴스당 월 5GiB·50M RU | [요금](https://www.pingcap.com/tidb-cloud-starter-pricing-details/) |
| `AUTO_RANDOM` 등은 TiDB 주석으로 덤프에 남는다. TiDB의 기본 콜레이션은 `utf8mb4_bin` | [MySQL compatibility](https://docs.pingcap.com/tidb/stable/mysql-compatibility/), [AUTO_RANDOM](https://docs.pingcap.com/tidbcloud/auto-random) |

**현재 쓸 수 있는 수단:**

- 지금 실행할 수 있는 논리 백업 방법이 **없다.** 이 PC에는 `mysqldump`, Dumpling, `ticloud`, Docker가 없다.
- 남는 것은 Starter 자동 백업(1일)뿐이다. Dashboard에서 백업이 실제로 있는지는 보지 않았다. 복원은 새 인스턴스를 만들므로 이번에 하지 않았다.
- **MySQL 이전 호환성:** 저장소에 마이그레이션과 업무 테이블이 아직 없다. 설계는 `AUTO_RANDOM`, 트리거, 저장 프로시저에 의존하지 않고 `utf8mb4_bin`을 쓴다. 실제 덤프를 MySQL에 적재해 본 적이 없어 **미검증**이다.

**후속 승인·결정 필요:**

1. 덤프 도구(V8): `ticloud` CLI, Dumpling, `mysqldump` 중 하나의 설치 승인과 실행 위치. 09의 "컨테이너 실행"은 이 PC에 Docker가 없어 함께 정해야 한다.
2. 업무 계정으로 테이블 목록·행 수를 읽는 조회와 첫 덤프의 승인.
3. 암호화 백업의 보관 위치(저장소 밖, 두 PC 중 어디에 사본을 둘지)와 보관 개수.
4. 복원 검증 대상: 새 Starter 인스턴스를 임시로 만들지 여부. 단일 DB 정책의 예외이므로 별도 결정이 필요하다.

**판단:** 암호화·무결성 절차만 확인했다. 백업 생성과 복원은 확인하지 못해 **U1은 미해결**이다. 데이터를 바꾸는 마이그레이션의 조건(DB 안에 원래 값 보존)은 그대로 적용한다.

### 2027-01-01, DB TLS 강제와 계정 설정(U4)

Windows 11, mariadb 드라이버. `erp-secrets`의 `dev.env`를 `sops exec-env`로 주입해 **업무 계정 `erp_dev`로 `SHOW CREATE USER CURRENT_USER()` 한 번만** TLS로 조회했다. root를 쓰지 않았고 데이터·스키마·계정·권한을 바꾸지 않았다. 출력은 따옴표 안의 값(해시)을 지운 뒤의 `REQUIRE` 절과 설정의 참·거짓뿐이며, 임시 스크립트는 지웠다.

| 확인 | 결과 | 근거 |
| --- | --- | --- |
| `erp_dev`의 계정별 TLS 요구 | **`REQUIRE NONE`** | 이번 조회 |
| `dev.env`의 `DATABASE_SSL` | `true`. URL에 쿼리 매개변수 없음 | 이번 조회 |
| 서버의 비TLS 차단 | `require_secure_transport=1`, 비암호화 접속 시도가 거부됨 | 기존 [기록](#2026-12-30-tidb-연결tls권한-읽기-전용)(root, Prisma CLI). 다시 시험하지 않았다 |
| Starter 공개 엔드포인트의 비TLS 접속 | 금지된다. 끄는 방법은 안내되지 않는다 | [문서](https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/) |
| 앱의 인증서·호스트 이름 검증 | 다른 CA와 이름 불일치를 거부. TLS 1.3 | 기존 기록 |
| Prisma CLI의 검증 | `DATABASE_SSL=true`면 `sslaccept=strict` | 기존 기록과 [prisma-config.spec.ts](../../apps/api/test/prisma-config.spec.ts) |

**판단**

- 지금의 TiDB에서는 계정 설정과 관계없이 서버가 비TLS 접속을 막는다(문서와 기존 관찰). 계정에 `REQUIRE SSL`을 더하는 것은 이중 방어이며, root의 `ALTER USER`가 필요해 **별도 승인 사항**이다. 하지 않았다.
- `REQUIRE`는 서버의 접속 수락 조건이고 클라이언트의 인증서 검증을 강제하지 않는다. 인증서 검증은 앱·CLI 설정(`DATABASE_SSL=true`)에 달려 있다.
- 환경 의존: TLS 설정은 값 `true` 하나에 달려 있다. Render는 [render.yaml](../../render.yaml), 개발 PC는 `dev.env`에 있다. TLS를 끄는 MySQL도 지원하는 현재 동작은 바꾸지 않았다.
- MySQL 이전: 새 서버의 `require_secure_transport`는 기본값에 기대지 않고 켠다([09](09-operations.md#계정과-권한)).
- 테이블 단위 권한: TiDB는 테이블 단위 `GRANT`를 지원한다([문서](https://docs.pingcap.com/tidb/stable/privilege-management/)). 원장 권한을 좁히려면 DB 단위 `GRANT`를 테이블별 `GRANT`로 바꿔야 할 것으로 **추정**한다. 업무 테이블이 생긴 뒤 확인한다.

### 2027-01-01, 의존성 관리 잔여 확인(U8·U13)

Windows 11, Node 24.21.0, npm 11.19.0. DB에 접속하지 않았고, 저장소의 `package.json`·lockfile·설치된 의존성을 바꾸지 않았다. CI를 새로 실행하지 않았다.

#### U8: Linux·CI·Docker

[U10에서 확인한 `d3bf655`의 CI 실행](#2027-01-01-linuxdocker-통합-실행u10)은 override 3건이 적용된 lockfile을 썼고, 그 뒤 `main`(`a6575f5`)까지 의존성 파일과 Dockerfile은 바뀌지 않았다.

| override | Linux CI에서 지나간 경로 |
| --- | --- |
| `@fastify/static` → `glob` 15.0.20 | `npm run check`의 Swagger UI 테스트(API 문서·정적 파일 200), 이미지의 런타임 의존성 검사와 기동 |
| `@nestjs/cli` → `minimatch` 11.0.31 | API 빌드(CI와 Docker 빌드 단계) |
| `parse5` 8.1.1 | web의 `jsdom` 테스트 |

**CI에서 확인하지 않는 것:** `npm audit`(CI에 단계가 없다. 운영 0건·전체 중간 18건은 2026-12-31의 결과이며 다시 조회하지 않았다), 실제 이미지 안의 API 문서, 커버리지, `jsdom`의 서로게이트 사례와 `wildcard: false`의 404를 따로 확인하는 시험.

#### U13: `chokidar` 항목

| 확인 | 결과 |
| --- | --- |
| 커밋된 lockfile의 `node_modules/@nestjs/schematics/node_modules/chokidar` | `"extraneous": true`. lockfile의 유일한 `extraneous` 항목이며 첫 커밋(`9ff138a`)부터 같다 |
| 설치 상태 | 이 PC의 `node_modules`에 없다 |
| 저장소 밖 복사본에서 `npm install --package-lock-only` | 이 항목 **하나만** 지워진다. 한 번 더 실행해도 같다 |
| 같은 복사본의 `npm ci --dry-run` | 항목이 있을 때와 없을 때 모두 성공 |
| 현재 lockfile의 Linux `npm ci` | CI와 Docker에서 성공(`d3bf655`) |

- npm이 필요 없는 항목으로 표시한 것을 다시 계산할 때 지우는 것이다. 처음에 **왜 이 항목이 lockfile에 남았는지는 확인하지 못했다.**
- 이전의 "지워지면 되살린다"는 설치되지 않는 항목을 보존하는 조치였다. [README](../../README.md#의존성-설치와-lockfile)의 안내를 되살리지 않는 것으로 바꿨다. 지금 lockfile은 바꾸지 않았고 다음 의존성 변경에서 함께 빠진다.
- `npm ls`의 `chokidar` `invalid`는 별개다. `@angular-devkit/core` 22.3.0의 선택 peer `^6.0.0`과 상위의 5.0.0이 맞지 않아 이 항목과 관계없이 남고, `npm ls`는 오류 코드로 끝난다.
- **미확인:** 항목을 뺀 lockfile의 Linux `npm ci`와 Docker 빌드. 그 변경의 PR CI에서 확인한다.

### 2027-01-01, 백업 도구와 보관 정책 검토(U1)

**공식 문서와 저장소 기록만 검토했다.** 설치, DB 접속, 덤프, 복원을 하지 않았고 인증정보를 읽지 않았다. 암호화·무결성은 [앞선 확인](#2027-01-01-백업복원-검토u1)을 쓴다.

| 기준 | `mysqldump` 8.4 | Dumpling | `ticloud` export |
| --- | --- | --- | --- |
| Windows / Linux | 둘 다 | 문서의 배포본은 Linux만 | Windows 설치 문서는 확인하지 않음 |
| 설치 | 필요 | 필요(TiUP) | 필요. 공개 미리보기 단계 |
| 인증 | DB 계정. 프롬프트, 옵션 파일, `MYSQL_PWD`(문서가 비권장) | DB 계정. 문서에는 `-p <비밀번호>` 인자만 있음 | 콘솔 계정의 OAuth 로그인 또는 API 키(**새 토큰**) |
| 권한 | 문서상 `--single-transaction --no-tablespaces`면 `LOCK TABLES`·`PROCESS` 불필요, `SELECT`로 가능 | `PROCESS`(전역)가 필수 목록에 있고 GC 연장에 `SET GLOBAL` | 필요한 프로젝트 역할의 설명 없음 |
| 일관성 | 한 트랜잭션. TiDB에서의 동작은 설명 없음 | TiDB 스냅샷 | 서비스가 보장 |
| 서버 인증서 검증 | `VERIFY_IDENTITY` | `--ca`, 호스트 이름 검증 설명 없음 | 해당 없음 |
| 실패 감지 | 끝의 `-- Dump completed`. 종료 코드 설명은 읽은 문서에 없음 | `metadata` 파일 | 설명 없음. 결과는 2일 뒤 만료 |

근거: [mysqldump](https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html), [연결 옵션](https://dev.mysql.com/doc/refman/8.4/en/connection-options.html), [환경 변수](https://dev.mysql.com/doc/refman/8.4/en/environment-variables.html), [Dumpling](https://docs.pingcap.com/tidb/stable/dumpling-overview/), [TiDB 도구 배포본](https://docs.pingcap.com/tidb/stable/download-ecosystem-tools/), [ticloud auth](https://docs.pingcap.com/tidbcloud/ticloud-auth-login), [Export](https://docs.pingcap.com/tidbcloud/serverless-export/).

**선정 이유(권장):** `mysqldump`만 Windows·Linux에서 같은 방식으로 실행되고, 새 토큰 없이 기존 `erp_dev`와 `dev.env`를 재사용하며, 문서상 전역 권한이 필요 없고, 결과가 MySQL 문법이다. Dumpling은 Windows 배포본, 비밀번호 인자, 전역 권한 때문에, `ticloud`는 새 인증과 미리보기 상태, 만료되는 결과 때문에 제외했다. **설치 없이 실행할 수 있는 공식 방식은 찾지 못했다.** 자체 덤프 스크립트는 만들지 않는다.

**실행해야 알 수 있는 것(미검증):**

- `mysqldump` 8.4와 TiDB의 호환. TiDB에 대한 설명은 읽은 MySQL 문서에 없고, TiDB의 `mysqldump` 안내 문서는 찾지 못했다.
- `erp_dev`의 `SELECT`만으로 끝까지 실행되는지, 스키마가 모두 나오는지.
- ZIP 배포본에 `mysqldump`가 들어 있는지, 가입 없이 받을 수 있는지, TiDB 공개 엔드포인트에 쓸 CA 파일.
- `mysqldump`에서 `age`로의 파이프(앞선 확인은 파일 대상이었다).

**복원 검증 방안:** 단일 DB 정책에서는 **지금 검증할 수 있는 복원 대상이 없다.**

| 방법 | 확인되는 것 | 제약 |
| --- | --- | --- |
| 백업 때의 검사(완료 표시, 테이블, 행 수, 해시) | 파일이 온전함 | 적재되는지는 모름 |
| 임시 새 Starter 인스턴스에 적재 후 삭제 | TiDB로의 복원 | 추가 DB 금지의 예외. 승인 필요. MySQL 호환은 모름 |
| 로컬·CI의 MySQL에 적재 | MySQL 이전 호환 | 현재 정책이 금지. 바꾸려면 ADR |
| 실제 서버 이전 때 적재 후 [대사](08-financial-integrity.md#8-원장-대사) | 실제 이전 | 필요한 때가 되어서야 확인 |

**첫 마이그레이션:** `test` DB의 테이블은 0개였고([2026-12-30 관찰](#2026-12-30-tidb-연결tls권한-읽기-전용)) 그 뒤 저장소에 마이그레이션이 없다. 지금 상태는 다시 조회하지 않았다. 첫 적용 전의 백업은 지킬 데이터보다 **도구를 처음 검증하는 의미**가 크다.

**사용자 결정 필요:**

1. `mysqldump` 설치 승인(집·회사 PC)과 [권장안](09-operations.md#논리-백업)의 채택.
2. `MYSQL_PWD` 사용. MySQL 문서는 매우 안전하지 않다고 경고한다. 대안은 실행 때마다 직접 입력(비밀번호를 사람이 열어 봐야 함) 또는 평문 옵션 파일이며 둘 다 권장하지 않는다.
3. 보관 개수·기간과 PC 사이 전달 방법.
4. 임시 인스턴스를 쓴 복원 검증을 한 번 할지, 그 시점.

**판단:** 백업과 복원을 실행하지 않았으므로 **U1은 미해결**이다.

### 2027-01-01, DB 인증 방식 검토(U1·U25)

Windows 11, Node 24.21.0. **DB에 접속하지 않았고 실제 인증정보를 읽거나 쓰지 않았다.** 설치하지 않았다. Prisma의 원인 조사와 대안 A~E는 [앞선 조사](#2027-01-01-root-마이그레이션의-명령줄-노출-조사u25)를 그대로 쓰며 다시 조사하지 않았다.

#### 전달 경로별 노출

| 경로 | 같은 사용자 | 다른 일반 사용자 | 관리자·root | 끝난 뒤 남는 것 |
| --- | --- | --- | --- | --- |
| 명령 인자 | 읽을 수 있음 | Linux 기본값(`hidepid=0`)에서 읽을 수 있음. Windows는 문서에 설명 없음 | 읽을 수 있음 | 프로세스 감사를 켜면 로그(Windows 4688은 기본 꺼짐), 보안 프로그램, 오류 객체 |
| 환경 변수 | 읽을 수 있다고 봄(추론) | Linux는 읽을 수 없음(추론), Windows는 설명 없음 | 읽을 수 있음 | 프로세스와 함께 사라짐. 모든 자식이 물려받음 |
| 평문 파일 | 읽을 수 있음 | 파일 권한에 달림 | 읽을 수 있음 | **비정상 종료 시 파일이 남음** |
| 터미널 입력 | 키 입력을 가로채는 프로그램에 노출(추론) | — | 같음 | 숨김 입력이면 명령 기록에 남지 않음 |
| 표준 입출력·로그 | 출력한 경우만 | 로그 권한에 달림 | — | 저장한 로그 |

근거: [proc environ](https://man7.org/linux/man-pages/man5/proc_pid_environ.5.html), [proc와 `hidepid`](https://man7.org/linux/man-pages/man5/proc.5.html), [명령줄 감사](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/component-updates/command-line-process-auditing). 메모리·충돌 덤프에는 어느 방식이든 값이 남을 수 있다(추론). **다른 사용자 계정과 Linux에서의 접근은 실행해 확인하지 않았다.**

**더미 값 확인(Windows, 임시 파일 삭제):** 부모가 주입받은 URL에서 비밀번호만 `MYSQL_PWD`로 넘기면 자식의 명령줄에 비밀번호가 없고 `DATABASE_URL`도 남지 않았다. 실행 실패 오류 객체에는 **인자로 넘긴 비밀번호는 들어 있고** 환경 변수로 넘긴 값은 없었다.

#### U1: `mysqldump`의 비밀번호

| 방식 | 평문 저장 | 반복 입력 | 문제 |
| --- | --- | --- | --- |
| `MYSQL_PWD`(권장) | 없음 | 없음(`sops exec-env` 재사용) | 8.4부터 폐기 예정. MySQL 문서는 매우 안전하지 않다고 경고 |
| 대화형 `-p` | 없음 | 매번 | 사람이 값을 열어 옮겨야 함. 표준 입력으로 넣을 수 있는지는 설명 없음 |
| 옵션 파일 | 평문 파일 | 없음 | 인증정보 원칙에 어긋남 |
| `mysql_config_editor` | `.mylogin.cnf`(난독화. 문서가 깨지지 않는다고 보지 말라고 함) | PC마다 한 번 | SOPS 밖의 사본이 생기고 갱신이 따로 필요 |

- `MYSQL_PWD`는 8.4, 9.7, 26.10 문서에 **폐기 예정이며 아직 있다.** 제거 버전은 릴리스 노트를 확인하지 않아 모른다. 8.4 LTS를 쓰고, 올릴 때 다시 확인한다.
- 근거: [환경 변수](https://dev.mysql.com/doc/refman/8.4/en/environment-variables.html), [비밀번호 지침](https://dev.mysql.com/doc/refman/8.4/en/password-security-user.html), [`mysql_config_editor`](https://dev.mysql.com/doc/refman/8.4/en/mysql-config-editor.html).
- TLS는 `VERIFY_IDENTITY`를 유지한다. 계정은 `erp_dev`다.

#### U25: 마이그레이션

- `migrate deploy` 밖에서 이력·체크섬·실패 상태·동시 실행 통제를 함께 보장하는 **공식 수단은 확인한 범위에 없다.** 대안 B의 `migrate resolve`는 이력 기록만 하고 SQL 적용은 사람이 한다. 자체 적용기는 만들지 않는다.
- TiDB Cloud SQL 편집기의 접속 사용자, 비밀번호 필요 여부, DDL 실행은 **확인하지 못했다**(문서 본문을 받지 못함). B의 장단점은 앞선 판단 그대로다.
- Starter의 root 비밀번호는 콘솔의 Connect 화면에서 재설정할 수 있다([문서](https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/)). 적용 시점, 기존 세션 종료 여부, 비용은 설명이 없다.

| 권장 순위 | 방식 | 이유 |
| --- | --- | --- |
| 1 | **C + 직후 재설정**: 개발 PC에서 `migrate deploy`, 끝나면 root 재설정 | Prisma의 이력·체크섬·실패 처리를 그대로 쓴다. 새 구성 요소·비용·저장하는 root가 없고 어느 PC·OS에서도 같다 |
| 2 | E: Prisma 수정 대기 | 새 위험이 없으나 일정이 없음 |
| 3 | B: 콘솔 적용 + `resolve` | root가 명령 인자에 없으나 적용과 이력이 분리됨. `erp_dev`는 인자에 보임 |

**C + 재설정에 남는 위험**

- **노출 자체는 막지 못한다.** 실행 중(대략 명령 시간)에 값을 읽은 프로그램은 즉시 쓸 수 있다. 같은 PC의 악성 코드, Linux 공유 서버의 다른 사용자, 명령줄을 수집하는 보안 프로그램이 해당한다.
- 재설정을 잊거나 실패하면 노출된 값이 계속 유효하다. 콘솔에 접근할 수 없으면 시작하지 않는다.
- 재설정 전에 열린 세션이 끊기는지 모른다.
- root를 `.env`에 둔 곳(U23)이 있으면 재설정 뒤 쓸 수 없다.
- 혼자 쓰는 PC에서만 실행하는 것을 **조건으로 강제하지 않는다.** 공유 컴퓨터에서 실행하지 않는 것은 실행자가 지킨다.

**사용자 결정 필요:** U25의 1순위 채택(규칙 변경과 재설정 수용, 필요하면 ADR), U1의 `MYSQL_PWD` 수용, 두 실행 스크립트 작성 승인.

**판단:** 어느 쪽도 실행해 검증하지 않았다. **U1과 U25는 미해결**이며 실제 마이그레이션 보류를 유지한다.

### 2027-01-01, mysqldump 배포본 확인(U1)

Windows 11, Node 24.21.0. **도구를 설치하거나 실행하지 않았고** DB에 접속하지 않았으며 인증정보를 쓰지 않았다. 가입·로그인 없이 MySQL CDN에서 읽었다. 받은 파일은 저장소 밖 임시 폴더에서만 열고 지웠다.

| 확인 | 결과 | 방법 |
| --- | --- | --- |
| 다운로드 조건 | `dev.mysql.com/get/...`가 CDN으로 302, 계정 없이 200. 범위 요청 지원. 커뮤니티판(GPL) | HTTP 요청, [라이선스](https://downloads.mysql.com/docs/licenses/mysqld-8.4-gpl-en.pdf) |
| Windows ZIP(281,355,352바이트)에 `mysqldump.exe` | 있음(7.1MB). MySQL의 DLL은 `libssl-3-x64.dll`, `libcrypto-3-x64.dll`만 필요 | 목록과 세 파일만 범위 요청으로 받아(약 4.8MB) PE import를 읽음 |
| Windows의 VC++ 런타임 | ZIP 밖의 `MSVCP140`, `VCRUNTIME140`, `VCRUNTIME140_1`이 필요. **이 PC에는 있음** | PE import, `System32` 목록. 회사 PC는 확인하지 않음 |
| Linux minimal tarball(79,749,324바이트)에 `mysqldump` | 있음(7.9MB), `lib/private`에 OpenSSL 3. MD5가 다운로드 페이지와 일치. GLIBC 2.28 요구 | 전체를 받아 목록·문자열 확인 |
| Node 내장 CA | 121개 중 `ISRG Root X1`, `X2` 포함 | `tls.rootCertificates` |
| TiDB의 CA | Let's Encrypt. 시스템 루트를 쓰지 않는 클라이언트는 CA 경로를 지정해야 하며 Windows는 ISRG Root X1 파일을 받으라고 안내 | [문서](https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/) |

- Windows ZIP은 일부만 읽어 **파일 전체의 MD5(`d05e97a33b1bb0f49d88f09447bc3f9c`, 페이지 값)는 대조하지 않았다.** 실제로 받을 때 대조한다.
- 클라이언트만 담은 공식 압축본은 읽은 문서에 없어 서버 배포본에서 꺼낸다. Linux 배포판 패키지는 설치가 필요해 고르지 않았다.
- CMD·PowerShell은 같은 실행 파일을 Node 스크립트가 부르므로 셸 문법에 의존하지 않을 것으로 **본다**(실행 안 함).
- SOPS+age 연계: `sops exec-env` → Node 스크립트 → `mysqldump` → `age`. [권장안](09-operations.md#논리-백업)과 같고 `MYSQL_PWD`는 **미승인 후보**다.
- MySQL 이전: 같은 8.4 LTS로 적재하는 것을 전제로 한다. 앞선 판단과 같으며 **미검증**이다.

**남은 미검증:** 꺼낸 파일만으로의 실행, TiDB 접속과 인증 방식(`mysql_native_password`), Node CA PEM을 `mysqldump`가 받아들이는지, Linux 실행, 덤프와 복원.

**사용자 결정 필요:** ① 압축 배포본에서 파일을 꺼내 쓰는 것을 허용할지(설치 프로그램은 아니지만 실행 파일을 새로 들인다) ② 집·회사 PC의 VC++ 런타임이 없을 때의 설치 ③ 앞선 검토의 `MYSQL_PWD`와 보관 정책.

**판단:** 도구를 구할 방법만 확인했다. **U1은 미해결**이다.

### 2027-01-01, 덤프 암호화 스트리밍 사전 검증(U1)

Windows 11, Node 24.21.0, age 1.4.0. **`mysqldump`를 받거나 풀거나 실행하지 않았고** DB에 접속하지 않았으며 실제 인증정보와 age 키를 쓰지 않았다. 덤프 프로세스는 더미 SQL(약 18MB, 한글·이모지)을 내는 Node 대역이고 URL의 비밀번호와 age 키는 한 번 쓰는 값이다. 시험용 실행기와 파일은 지웠고 저장소에 코드와 의존성을 더하지 않았다.

| 확인 | 결과 |
| --- | --- |
| 정상: 대역 → Node → `age`(수신자 2) | 두 키 모두 복호화, 원본 SHA-256 일치. 평문 파일 없음 |
| 비밀번호 전달 | 대역은 `MYSQL_PWD`만 받고 `DATABASE_URL`은 없음 |
| 덤프가 중간에 코드 2로 종료 | `age`는 **0**. 완료 표시 검사와 덤프 코드로 실패 처리, 파일 없음 |
| 덤프는 0, 완료 표시 없음 | 실패, 파일 없음 |
| `age` 실패(잘못된 수신자), 덤프 실행 파일 없음 | 실패, 파일 없음 |
| 같은 이름이 이미 있음 | 거부, 기존 파일 유지 |
| 실행기 강제 종료 | `.partial`만 남고 복호화되지 않음. 프로세스는 남지 않음. 다음 실행이 지우고 성공 |
| 셸 | bash, PowerShell, CMD에서 같은 결과. **Linux는 실행하지 않음** |
| Node 내장 CA에서 ISRG Root X1 추출 | PEM의 자체 서명 검증 성공, `openssl verify` OK, SHA-256 지문 `96:BC:EC:06:…:08:C6`, 만료 2035-06-04 |
| VC++ 런타임(이 PC) | 14.44.35211 설치됨. `mysqldump` 8.4.13이 요구하는 최소 버전은 **확인하지 못함** |

- 배포본 무결성: Linux tarball은 [앞선 확인](#2027-01-01-mysqldump-배포본-확인u1)에서 MD5가 일치했다. Windows ZIP 전체의 MD5·서명은 **대조하지 않았다**(받기 보류). MySQL 문서는 [GPG 서명이 MD5보다 믿을 만하다](https://dev.mysql.com/doc/refman/8.4/en/checking-gpg-signature.html)고 안내한다.
- Let's Encrypt [인증서 페이지](https://letsencrypt.org/certificates/)에는 지문이 적혀 있지 않아 게시된 지문과의 대조는 하지 않았다.
- 대역은 실제 `mysqldump`의 종료 코드, 오류 출력, 파이프가 끊길 때의 동작을 대신하지 않는다.

**실행에 필요한 승인(이 시점. 1·2는 [아래](#2027-01-01-mysqldump-확보와-실행-확인u1)에서 승인되어 실행):**

| 순서 | 승인 내용 | DB·인증정보 |
| --- | --- | --- |
| 1 | Windows ZIP, 서명, MySQL 공개키를 받아 서명·MD5 확인 | 없음 |
| 2 | 세 파일을 `../erp-tools/`에 풀고 `mysqldump --version` 실행 | 없음 |
| 3 | 실행 스크립트를 저장소에 작성(대역으로 회귀 검증) | 없음 |
| 4 | `MYSQL_PWD` 사용과 보관 정책 채택 | 결정 |
| 5 | `erp_dev`로 첫 덤프(읽기) | **접속** |
| 6 | 회사 PC와 Linux에서 반복(런타임이 없으면 설치 승인) | 접속 |

**판단:** 연계 구조만 확인했다. **U1은 미해결**이다.

### 2027-01-01, mysqldump 확보와 실행 확인(U1)

Windows 11, Node 24.21.0, MySQL 8.4.13.1 ZIP. 사용자가 받기·압축 해제·도구 실행을 승인했다. **DB에 접속하지 않았고** 인증정보와 age 키를 쓰지 않았으며 설치·가입·토큰 발급·비용이 없었다.

| 확인 | 결과 |
| --- | --- |
| 받기 | `cdn.mysql.com`에서 ZIP(281,355,352바이트)과 `.asc`, 로그인 없음 |
| MD5 | `d05e97a33b1bb0f49d88f09447bc3f9c`, 다운로드 페이지 값과 일치 |
| GPG 서명 | `GOODSIG`, 지문 `BCA4 3417 C3B4 85DD 128E  C6D4 B7B3 B788 A8D3 785C`(MySQL 문서와 일치), 서명일 2026-11-10 |
| 공개키 | `repo.mysql.com`의 `…mysql-2023` 파일은 2025-10-22 만료본이라 `EXPKEYSIG`. 같은 지문의 `…mysql-2025` 파일과 MySQL 문서의 키(만료 2027-10-23)로 다시 검증해 통과 |
| 압축 해제 | 세 파일만 `../erp-tools/mysql-8.4/bin/`에. 크기 7,146,624 / 1,296,520 / 6,946,448바이트 |
| 파일 서명 | 세 파일 모두 Authenticode `Valid`, `mysqldump.exe` 서명자 Oracle America, Inc. |
| `--version` | `Ver 8.4.13 for Win64 on x86_64`, 종료 0. `PATH`를 System32만 남겨도 실행됨 |
| `--help` | 종료 0. [권장안](09-operations.md#논리-백업)의 옵션과 `--column-statistics=0`이 파싱됨. 없는 옵션은 종료 2 |
| Node | 저장소 루트 기준 상대 경로로 탐색해 `spawnSync`(셸 없음, 환경 변수는 `SystemRoot`만) 실행 성공 |
| 셸 | CMD, PowerShell, Git Bash에서 성공 |
| 정리 | ZIP, 서명, 키, 임시 GPG 홈, 시험 스크립트 삭제. 저장소에 바이너리와 코드를 더하지 않음 |

- SHA-256: `mysqldump.exe` `8acee1e7820ff557635f5f8de3bd4aea40dcf33632603359d97ed425e9e70563`, `libssl-3-x64.dll` `d9a59220982ea181fa154a80c89a5a22c3ff0a8bb21a145425d5457b8319bf8b`, `libcrypto-3-x64.dll` `e8385017dea5405154c52469fa081b278dd8001f557732bc22156223cc37cdb4`
- `--help`에 `column-statistics`의 기본값이 `TRUE`로 나온다. TiDB에서 실패할 수 있다는 것은 **추정**이며 접속해 확인하지 않았다.
- **남은 미검증:** TiDB 접속과 인증 방식, Node CA PEM을 `--ssl-ca`로 받아들이는지(파싱만 확인), 실제 덤프와 복원, 회사 PC, Linux. 실행 스크립트는 아직 저장소에 없다.

**판단:** Windows에서 도구 확보와 실행은 확인했다. **U1은 미해결**이다.

### 2027-01-01, 백업 실행 스크립트 구현(U1)

Windows 11, Node 24.21.0, age 1.4.0, SOPS 3.13.3, mysqldump 8.4.13. [backup-db.mjs](../../scripts/backup-db.mjs)와 [시험](../../scripts/backup-db.test.mjs)을 추가했다. 의존성 추가와 도구 재다운로드는 없다. **DB에 접속하지 않았고** 실제 DB 인증정보와 age 개인키를 쓰지 않았다. 시험의 키와 접속 값은 실행마다 만들고 지운다.

| 확인 | 결과 |
| --- | --- |
| 성공 | 최종 파일만 남음. 평문·암호문 SHA-256 출력 |
| 실패 | 덤프 코드 2, 완료 표시 없음, `age` 코드 3, 같은 이름: 새 파일·`.partial` 없음, 기존 파일 유지 |
| 중단 | 중단 신호 객체(`AbortSignal`)로 자식 종료와 파일 삭제. 실행기 강제 종료 후에는 다음 실행이 `.partial`, 잠금, CA 폴더를 지움 |
| 민감정보 | 비밀번호는 덤프 자식의 `MYSQL_PWD`에만. 인자, `age`의 환경, 오류 메시지에 없음. 대역이 오류로 낸 비밀번호는 `***`로 가려짐 |
| 차단 | `.invalid`가 아닌 호스트와 root 계정 거부 |
| 암호화(실제 age) | 수신자 둘 다 복호화, 원본 SHA-256 일치. 다른 키, 1바이트 변조, 잘림은 복호화 실패 |
| SOPS(더미 파일) | `sops exec-env` → 스크립트 → `age` 성공, 출력에 비밀번호 없음 |
| 실제 `mysqldump` | `.invalid` 호스트로 옵션을 받아들이고 `Unknown MySQL server host`로 실패, 파일 없음 |
| 셸 | PowerShell과 CMD에서 `--check`와 `sops exec-env … "npm run backup:db"`(대역 덤프, 두 PC의 실제 **공개키**, 한글·공백 경로) 성공, 실패 코드 전달 |
| 회귀 | `npm run check` 통과. `test:backup`은 22개 중 20개 통과, 2개 건너뜀 |

**발견해 고친 문제**

- 두 PC의 공개키는 `age1pq1…` 형식(1,959자)이다. 62자 키만 받던 첫 구현은 실제 키를 거부했을 것이다.
- 값이 빈 `ERP_MYSQLDUMP`·`ERP_AGE`가 기본 탐색으로 넘어가지 않았다.
- 실행기를 강제 종료하면 CA 임시 폴더(공개 인증서)가 남았다.

**미검증**

- Linux. CI에는 아직 올리지 않았다. SIGINT·SIGTERM 시험 2개는 Windows에서 건너뛴다. CI에는 `age`, `sops`, `mysqldump`가 없으면 실제 도구 시험도 건너뛴다.
- Windows 콘솔의 Ctrl+C, 디스크 부족, 이동식 저장 장치.
- TiDB 접속과 인증, `--ssl-ca`에 Node CA PEM이 통하는지, `--column-statistics=0` 등 옵션의 실제 동작, 실제 덤프·복호화 대조·복원, 회사 PC.

**판단:** 실행 구조는 더미 환경에서 확인했다. `MYSQL_PWD`와 보관 정책은 미승인이고 **U1은 미해결**이다.

### 2027-01-01, 실제 TiDB 백업 검증(U1)

Windows 11, Node 24.21.0, mysqldump 8.4.13, age 1.4.0, SOPS 3.13.3, TiDB v8.5.3-serverless. 사용자가 `MYSQL_PWD`와 [보관 정책](../adr/0011-logical-backup.md)을 승인한 뒤 실제 `dev.env`의 `erp_dev`로 실행했다. root, 권한·데이터·스키마 변경, 복원, 마이그레이션, 설치는 없었다.

**사전 확인(읽기 전용)**

| 확인 | 결과 |
| --- | --- |
| 권한 | `USAGE`와 `test.*`의 `SELECT, INSERT, UPDATE, DELETE`뿐. `SHOW VIEW`, `LOCK TABLES`, `PROCESS` 없음 |
| 객체 | 테이블·뷰 0개 |
| `mysqldump` TLS(없는 사용자, 더미 비밀번호) | Node 루트 CA PEM과 실제 호스트: TLS 통과 후 1045. 관계없는 CA 하나: 2026 `certificate verify failed`. IP 주소: 2026 |

**첫 백업: 실패.** `--single-transaction`을 넣은 권장 옵션에서 `RELEASE SAVEPOINT sp`가 1305로 실패했다. 백업 파일, `.partial`, CA 임시 폴더는 남지 않았다.

- `information_schema.statements_summary_history`의 문장 순서: `START TRANSACTION … WITH CONSISTENT SNAPSHOT` → `UNLOCK TABLES` → `SAVEPOINT sp` → `RELEASE SAVEPOINT sp`.
- 같은 문장을 Node 드라이버로 재현했다. `UNLOCK TABLES` 뒤 `@@tidb_current_ts`가 0(트랜잭션 없음)이 되고 `RELEASE SAVEPOINT`가 1305였다. `UNLOCK TABLES`를 빼면 트랜잭션이 유지되고 성공했다.
- 따라서 이 조합은 실패할 뿐 아니라 **일관된 스냅샷을 만들지 못한다.** ~~`--help`에 `--init-command`가 없어 TiDB의 스냅샷 지정 변수를 넘길 방법을 찾지 못했다.~~ **틀린 기록이다.** `--help` 출력을 잘라 본 오류였고 옵션은 있다([일관성 확보 방안](#2027-01-01-백업-일관성-확보-방안-검토u1)).

**대응:** `--single-transaction`을 빼고 `--writes-stopped` 확인을 필수로 했다. 행 수를 셀 수 있게 `--skip-extended-insert`를 더했다.

**두 번째 백업: 성공**(`--kind weekly`, 저장소 옆 `../erp-backups`)

| 확인 | 결과 |
| --- | --- |
| 종료 코드와 완료 표시 | 0, `-- Dump completed` |
| 크기 | 평문 1,336바이트, 암호문 4,552바이트, 평문 파일 없음 |
| 암호화 | 수신자 2(`mlkem768x25519`). 이 PC의 개인키로 복호화 |
| 체크섬 | `sha256sum -c` 일치. `--inspect`에서 암호문·평문 SHA-256 일치 |
| 테이블·행 | 0·0. 전후에 DB에서 직접 센 값과 같음(빈 DB 정상 처리) |
| 일관성 | 테이블이 없고 쓰기 경로가 없어 성립. **데이터가 있을 때의 일관성은 검증하지 않았다** |
| 보존 조회 | "보관: 주간 최근 4개" 1건, 삭제 없음 |

**회귀:** 실패·중단·민감정보·경로 시험과 새 `--inspect`·보존 분류 시험을 Windows에서 실행했다(`test:backup`). Linux는 이전 병합([PR #41](https://github.com/canghun13/business-core-erp/pull/41))의 CI `check` 성공까지가 확인 범위이며, **이번에 바꾼 코드는 Linux에서 실행하지 않았다.**

**발견해 고친 것:** `mysqldump`의 접속 오류에 계정 접두어, 호스트, 클라이언트 IP가 들어가 가림 대상에 더했다. 성공한 실행의 경고를 버리던 것을 출력하게 했다(이번 실제 백업 뒤에 고쳐, 그 실행의 경고 유무는 알 수 없다).

**미검증:** 테이블과 데이터가 있는 DB의 덤프(TiDB에서 다른 문장이 실패할 수 있다), 쓰기 중지 절차의 실제 적용, 실제 복원과 덤프 SQL의 MySQL·TiDB 적용, 두 번째 PC의 사본·복호화, 회사 PC와 Linux에서의 실제 백업, Windows 콘솔 Ctrl+C.

**판단:** 빈 DB의 실제 백업 경로는 확인했다. 복원은 확인하지 않았고 **U1은 미해결**이다.

### 2027-01-01, 백업 일관성 확보 방안 검토(U1)

목표는 업무를 멈추지 않고 일관된 논리 백업을 만드는 것이다. 공식 문서·소스 확인과 더미 서버 시험만 했다. **실제 DB에 접속하지 않았고** 설치, 권한·데이터 변경, 백업 스크립트 변경은 없다.

**결론(권장, 미적용):** `mysqldump`를 그대로 쓰고, 접속 직후 세션의 읽기 시점을 고정한다.

```text
--init-command=SET SESSION tidb_snapshot = NOW(6) - INTERVAL 1 SECOND
```

`--single-transaction`은 계속 빼고 `--skip-lock-tables`는 유지한다. 새 도구, 권한, 의존성이 필요 없다.

**문서 확인**

| 내용 | 근거 |
| --- | --- |
| `UNLOCK TABLES`는 DDL 실행기로 처리되고, 실행기는 문장 종류를 보기 전에 새 트랜잭션을 연다(앞 트랜잭션이 끝남). 테이블 잠금이 꺼져 있으면 경고만 낸다 | [ddl.go](https://github.com/pingcap/tidb/blob/v8.5.3/pkg/executor/ddl.go) |
| `mysqldump`는 `--single-transaction`일 때 트랜잭션을 연 뒤 `UNLOCK TABLES`를 보낸다. 나머지 `UNLOCK TABLES`는 테이블 잠금 옵션에서만 보낸다 | [mysqldump.cc](https://github.com/mysql/mysql-server/blob/mysql-8.4.13/client/mysqldump.cc) |
| `--init-command`, `--init-command-add`는 접속할 때 문장을 실행한다 | 위 파일, 확보한 8.4.13의 `--help` |
| `tidb_snapshot`은 세션 변수다. TSO나 일시를 주면 이후 `SELECT`가 그 시점을 읽는다 | [읽기 문서](https://github.com/pingcap/docs/blob/release-8.5/read-historical-data.md), [시스템 변수](https://github.com/pingcap/docs/blob/release-8.5/system-variables.md) |
| 이 상태에서는 쓰기와 DDL 실행이 거부된다 | [adapter.go](https://github.com/pingcap/tidb/blob/v8.5.3/pkg/executor/adapter.go) |
| 설정할 때 미래 시점과 GC 안전 지점보다 오래된 시점을 거부한다 | [set.go](https://github.com/pingcap/tidb/blob/v8.5.3/pkg/executor/set.go) |
| `FLUSH TABLES WITH READ LOCK`은 지원하지 않고 `tidb_snapshot`을 쓰라고 안내한다 | [simple.go](https://github.com/pingcap/tidb/blob/v8.5.3/pkg/executor/simple.go) |
| GC 보존은 기본 10분, Starter는 10분~168시간 | [시스템 변수](https://github.com/pingcap/docs/blob/release-8.5/system-variables.md) |
| Starter의 제한 변수 목록에 `tidb_snapshot`은 없다(없다는 것으로 판단한 것이라 실제 확인이 필요) | [TiDB X 제한](https://github.com/pingcap/docs/blob/release-8.5/tidb-cloud/limited-sql-features-tidb-x.md) |

**더미 환경 확인:** 실제 `mysqldump` 8.4.13을 127.0.0.1의 Node 대역 서버(TLS 없음, 더미 계정, 행 2개인 테이블 1개)에 붙였다. 권장 옵션에 위 init 명령을 더했다. 시험 코드는 지웠다.

| 확인 | 결과 |
| --- | --- |
| 보낸 문장 | init 명령이 **첫 문장**. `START TRANSACTION`, `SAVEPOINT`, `LOCK`, `UNLOCK` 0건. 이후 `SET`, `SHOW`, `SELECT`만 |
| 정상 | 종료 0, `INSERT` 2건, 완료 표시 |
| init 명령 거부 | 접속 실패로 종료 2, 덤프 내용 없음. 스냅샷 없이 계속하지 않는다 |
| 덤프 중 연결 끊김 | 종료 2(2013), 재접속 없음. 새 시점으로 이어 읽지 않는다 |

**채택하지 않는 후보**

| 후보 | 이유 |
| --- | --- |
| `--single-transaction` | 위의 `UNLOCK TABLES` 때문에 성립하지 않는다. 이를 끄는 옵션이 없다 |
| `--lock-all-tables`, `--lock-tables` | TiDB가 지원하지 않거나 권한이 없다. 지원해도 업무 쓰기를 막는다 |
| `tidb_read_staleness`, `AS OF TIMESTAMP` | 앞의 것은 문장마다 시점을 고른다. 뒤의 것은 `mysqldump`의 조회문에 넣을 수 없다 |
| `UNLOCK TABLES`를 거르는 로컬 중계 | 프로토콜과 TLS를 직접 처리해야 한다. 위 방법이 있어 필요 없다 |
| Dumpling | [Windows 배포본이 없고](https://github.com/pingcap/docs/blob/release-8.5/download-ecosystem-tools.md)(Toolkit은 Linux), [`PROCESS` 권한과 `-p` 비밀번호 인자](https://github.com/pingcap/docs/blob/release-8.5/dumpling-overview.md)를 안내한다. 기존 제외 사유가 그대로다 |
| TiDB Cloud export | [잠금 없이 일관된 내보내기](https://github.com/pingcap/docs/blob/release-8.5/tidb-cloud/serverless-export.md)지만 로컬 파일은 `ticloud` CLI로 받아야 해 새 인증이 필요하다 |

**제약**

- 시점은 GC 안전 지점보다 새로워야 한다. 덤프가 GC 보존(기본 10분)보다 길어지면 실패할 수 있다. 지금 규모에는 여유가 있지만 데이터가 늘면 다시 본다. `tidb_gc_life_time` 변경은 전역 권한이 필요해 하지 않는다.
- 덤프 중 DDL은 계속 금지한다.
- TiDB 전용 변수다. MySQL로 옮기면 `--single-transaction`으로 되돌린다(옮긴 뒤에는 이 init 명령이 실패해 알 수 있다).
- `NOW(6) - INTERVAL 1 SECOND`는 SQL 서버 시계와 TSO의 차이로 "미래 시점"이 되지 않게 1초 앞을 읽는다. 백업 시작 직전 1초의 쓰기는 들어가지 않는다.

**후속 검증(각각 승인 필요)**

1. `erp_dev`의 읽기 전용 세션에서 위 `SET`이 성공하는지, `@@tidb_snapshot`과 GC 보존값을 조회한다.
2. 빈 DB에 후보 옵션으로 실제 덤프를 1회 실행한다.
3. **스냅샷 효과 확인:** 테이블이 있어야 하고 덤프 중에 쓰기가 필요하다. 첫 마이그레이션([U25](#2-2-미해결-사항)) 뒤에 테스트 전용 테넌트로, 덤프 중 커밋한 행이 결과에 없고 테이블 사이가 어긋나지 않는지 본다.
4. 1·2가 통과하면 스크립트에 적용하고 대역 시험에 init 명령을 고정한다. `--writes-stopped`는 **3까지 통과한 뒤에** 없앤다.

**판단:** 적용할 수 있을 가능성이 높으나 TiDB에서 확인하지 않았다. 그전까지 쓰기 중지(`--writes-stopped`)를 **임시 방안**으로 유지한다(사용자 결정). **U1은 미해결**이다.

### 2027-01-01, TiDB 스냅샷 백업 실제 확인(U1)

Windows 11, Node 24.21.0, mysqldump 8.4.13, TiDB v8.5.3-serverless. 사용자가 읽기 전용 확인과 실제 백업 1회를 승인했다. `erp_dev`만 썼고 DB 데이터·스키마·권한·GC 설정 변경, 복원, 마이그레이션, 설치는 없었다.

**읽기 전용 세션**(Node 드라이버, 인증서와 호스트 이름 검증, TLS 1.3)

| 문장 | 결과 |
| --- | --- |
| `SET SESSION tidb_snapshot = NOW(6) - INTERVAL 1 SECOND` | 성공, 이어서 `SHOW TABLES` 성공 |
| `… NOW(6) + INTERVAL 1 HOUR` | 거부 1105(미래 시점) |
| `… NOW(6) - INTERVAL 30 DAY` | 거부 8055(GC 안전 지점보다 오래됨) |
| `tidb_gc_life_time` | `10m0s` |

거부한 뒤에도 `@@tidb_snapshot`에는 거부된 값이 남았다. **변수 값으로 성공을 판단하지 않고 `SET`의 성공 여부를 본다.** `mysqldump`는 init 명령이 실패하면 접속이 실패한다([더미 확인](#2027-01-01-백업-일관성-확보-방안-검토u1)).

**실제 백업 1회**(`--kind weekly --writes-stopped`)

| 확인 | 결과 |
| --- | --- |
| 스냅샷 설정 | `statements_summary_history`에 `tidb_snapshot` 설정이 오류 0·경고 0, 첫 문장 |
| 트랜잭션·잠금 문장 | `START TRANSACTION`, `SAVEPOINT`, `UNLOCK TABLES` 없음 |
| 종료 코드, 완료 표시, 경고 | 0, 확인, 출력된 경고 없음 |
| 테이블·행 | 0·0, 직접 센 테이블 수 0과 같음 |
| 암호화·무결성 | 수신자 2, `sha256sum -c` 일치, 이 PC 키로 복호화해 암호문·평문 SHA-256 일치 |
| 잔여 파일·보존 | CA 임시 폴더 없음. 백업 2개 모두 "보관", 삭제 없음 |

**적용:** 스크립트에 TiDB 전용 옵션을 공통 옵션과 분리해 반영했다. 대역 시험에 init 명령이 인자 하나로 전달되는 것, `--single-transaction`·잠금 옵션이 없는 것을 고정했다. `--writes-stopped` 필수는 유지한다.

**미검증**

- **덤프 중의 쓰기가 결과에서 빠지는지.** 첫 마이그레이션([U25](#2-2-미해결-사항)) 뒤에 테스트 전용 테넌트로, 덤프 중 커밋한 행이 결과에 없고 테이블 사이가 어긋나지 않는지 확인한다. 통과하면 `--writes-stopped`를 없앤다.
- 테이블이 있을 때 스냅샷 상태의 `SHOW CREATE TABLE`과 `SELECT`. 이번 덤프는 빈 DB라 `SHOW TABLES`까지만 읽었다.
- GC 보존을 넘기는 긴 덤프, Linux에서 이번 변경의 실행, 회사 PC, 실제 복원.

**판단:** 빈 DB에서 스냅샷 방식의 호환성을 확인했다. **U1은 미해결**이다.

### 2027-01-01, 마이그레이션 인증 중계 구현(U25)

Windows 11, Node 24.21.0, Prisma 7.10.1. **실제 DB에 접속하지 않았고** 실제 root 비밀번호, DDL, 설치, 의존성 추가는 없었다.

**공식 수정 확인(2027-01-01, 문서 확인):** [prisma/orm #30763](https://github.com/prisma/orm/issues/30763)은 열려 있다. 2026-12-23에 "재현과 영향을 확인 중"이라는 답변이 있고 수정 PR과 7.x 반영 계획은 찾지 못했다. 7.x 최신은 7.10.1이다. [SQL 편집기 문서](https://github.com/pingcap/docs/blob/master/tidb-cloud/explore-data-with-chat2query.md)에는 실행 계정과 DDL 제한이 없다.

**판단:** 앞선 대안 D(로컬 인증 중계)는 로컬 구간을 루프백 평문으로 두면 중계용 인증서가 필요 없고, 직접 구현할 것은 핸드셰이크 한 번과 `mysql_native_password`뿐이다. 기존 인증정보 규칙과 `migrate deploy` 규칙을 모두 지키는 후보라 구현했다([비교](../adr/0012-migration-auth-relay.md#비교)). 새 구성 요소이므로 **승인 전**이다.

**더미 확인**(`test:migrate`, 설치된 실제 schema engine + TLS 대역 서버, 더미 비밀번호)

| 확인 | 결과 |
| --- | --- |
| `db execute --file` | 성공 메시지, 대역이 문장 수신, 접속 계정 `<접두어>.root` |
| 실행 중 **모든 프로세스의 명령줄** 조회 | engine 인자에 `mysql://relay:<일회용>@127.0.0.1`. root·`erp_dev` 비밀번호(원문, URL 인코딩) 없음. 특수문자·한글 비밀번호 |
| DB 오류, 틀린 root 비밀번호 | 0이 아닌 종료 코드, 출력에 비밀번호 없음 |
| 틀린 일회용 비밀번호, 두 번째 연결 | 거부. 대역에 인증값 전달 없음 |
| 신뢰하지 않는 인증서, 이름이 다른 주소, TLS 없는 서버 | 거부. 인증값 전달 0바이트 |
| 명령 제한, 숨김 입력(대역 입력 장치) | `reset`·`dev`·`push` 불가. 입력값이 출력에 없음, 터미널이 아니면 거부 |
| 셸 | PowerShell과 CMD에서 시험 10개 통과, `npm run db:migrate` 진입과 비터미널 거부 확인 |

**발견**

- 대역이 engine의 첫 조회에 결과 행을 주지 않으면 engine이 SQL을 보내지 않고 **메시지 없이 종료 코드 0**으로 끝났다. 실제 서버에서 관찰한 것은 아니지만 종료 코드만으로 성공을 판단하지 않는다.
- 명령 인자의 일회용 비밀번호를 읽은 프로세스가 중계에 접속할 수 있어, 인증된 연결을 실행당 하나로 제한했다.
- CMD·PowerShell의 `PATH`에 `openssl`이 없어 TLS 시험이 건너뛰어졌다. Git 설치 폴더에서도 찾게 했다.

**미검증**

- `migrate deploy`, `status`, `resolve`의 전체 실행. 대역은 `db execute`까지만 흉내 낸다. 특히 **연결을 하나만 쓰는지**(둘 이상이면 거부되어 실패한다).
- 실제 TiDB의 TLS와 인증 방식, 계정 접두어, `sops exec-env` 아래 실제 터미널의 숨김 입력.
- Linux(CI에서 시험이 실행되기 전까지), 회사 PC, Ctrl+C.

**U25와 U6는 미해결**이며 실제 마이그레이션 보류를 유지한다.

### 2027-01-01, ADR-0012 채택과 실행 흐름 검증(U25)

사용자가 [ADR-0012](../adr/0012-migration-auth-relay.md)를 채택했다. Windows 11, Node 24.21.0, Prisma 7.10.1. **실제 DB, 실제 root 비밀번호, DDL, 설치, 의존성 추가는 없었다.** 대역 서버는 [migrate.fake-db.mjs](../../scripts/migrate.fake-db.mjs)이며 SQL을 실행하지 않고 이력 테이블의 응답만 흉내 낸다.

**연결 수(설치된 실제 schema engine)**

| 명령 | 확인한 상황 | 연결 |
| --- | --- | --- |
| `migrate status` | 미적용, 실패 이력, 최신 | 2(순차) |
| `migrate deploy` | 적용, 적용할 것 없음, SQL 실패(P3018), 실패 이력으로 거부(P3009) | 2(순차) |
| `migrate resolve` | `--rolled-back`, `--applied`, 이미 적용(P3008) | 2(순차) |
| `db execute` | 성공, DB 오류 | 1 |

**발견해 고친 것**

- 앞선 "실행당 연결 하나" 제한에서는 `migrate deploy`가 **반드시 실패**했다(P1000). 명령별 연결 수로 바꿨다. 앞선 구현 기록은 `db execute`만 확인한 것이다.
- 인증하지 않은 접속이 시간 제한 없이 DB 연결을 붙잡을 수 있었다. 30초, 동시 8개로 제한했다.
- TLS 협상 중 연결이 오류 없이 닫히면 멈출 수 있었다.
- 입력 장치가 닫히면 비밀번호 입력이 끝나지 않았다. 지우기가 이모지의 절반만 지웠다.
- engine에 `PRISMA_*`, `NODE_OPTIONS`가 그대로 전달됐다.
- 거부한 접속이 있어도 명령이 성공하면 성공 코드였다.

**회귀 시험**(`test:migrate`, PowerShell·CMD 각각 19개 통과, Linux 전용 1개 건너뜀)

| 확인 | 결과 |
| --- | --- |
| 선점: 먼저 접속한 쪽이 있는 상황 | 이후 접속 거부, 중계를 닫으면 먼저 접속한 세션도 끊김 |
| 재사용·동시 접속 | 정한 수를 넘으면 거부, 실행마다 다른 값, 닫은 뒤 접속 거부, 인증 전 9번째 접속 거부 |
| 중계 우회 | 접속값·engine 실행 파일 변경 설정을 자식 환경에서 제거 |
| DB 연결 끊김, TLS 중 끊김, 접속 불가 | 실패로 끝남. 중계 포트 닫힘, 신호 처리기 원복 |
| 실행기 강제 종료(`SIGKILL`) | 그 실행의 engine 프로세스와 DB 연결이 남지 않음 |

**실제 콘솔(Windows)**: 새 콘솔에서 `sops exec-env`(버리는 age 키와 더미 값) → `npm run db:migrate`를 실행하고 Win32 콘솔 API로 입력한 뒤 화면 버퍼를 읽었다. 더미 파일과 키는 삭제했다.

| 상황 | CMD | PowerShell |
| --- | --- | --- |
| 한글·특수문자 비밀번호, 지우기 | `deploy` 적용 성공, 화면에 입력값 없음 | `status` 성공, 화면에 입력값 없음 |
| 틀린 비밀번호 | 확인하지 않음 | P1000, 종료 코드 1 |
| 입력 중 Ctrl+C | 취소, 에코 복구 | 확인하지 않음 |
| 실행 중 Ctrl+C | node·engine 종료, 셸 복귀 | 같음 |

실행 중 Ctrl+C 뒤에는 `npm.cmd`의 "일괄 작업을 끝내시겠습니까" 질문이 남았다. 중단한 마이그레이션은 실패 이력으로 남고 다음 `deploy`가 P3009로 멈췄다.

**재현하지 못한 실패 1건:** 강제 종료 시험이 전체 실행에서 한 번 "engine이 남아 있다"로 실패했다. 당시 판정이 PC의 모든 `--datasource` 프로세스를 세어 무엇이 남았는지 특정하지 못했고, 시험 직후에는 남은 프로세스가 없었다. 이 실행의 engine만 세고 실패 때 명령줄을 출력하게 바꾼 뒤 단독 15회, 전체 3회 이상 통과했다. **원인은 확인하지 못했다.**

**미검증과 차단 유지**

- **Linux:** 이 PC에 WSL과 Docker가 없고 푸시하지 않아 실행하지 않았다. Linux 터미널 숨김 입력 시험은 작성만 했다. 그래서 `REAL_SERVER_APPROVED`는 `false`로 둔다.
- 실제 TiDB의 TLS, 인증 방식, 계정 접두어, 연결 수. 회사 PC. Git Bash(mintty)는 터미널로 인식되지 않아 입력을 거부한다(지원 대상 아님).

**U25, U6, U1은 미해결**이다.

### 2027-01-01, Linux CI 실패 원인과 접속 프로세스 확인(U25)

**CI 결과(PR #45, CI #88, 커밋 `f96c9c6`):** Linux의 `test:migrate`에서 실제 schema engine 시험 3건이 실패하고 13분 넘게 끝나지 않아 취소했다(사용자 확인). Linux 터미널 숨김 입력과 백업 시험은 통과했다. 작업 로그는 저장소 관리자 인증이 필요해 직접 읽지 않았고, 취소 시각만 공개 API로 확인했다.

**원인**([engine 커밋](https://github.com/prisma/prisma-engines/tree/d1b3f377ca835d73fd50954a5e22128b9ebdd6b8)이 쓰는 `mysql_async` 소스, 문서 확인)

- `prefer_socket`의 기본값은 `cfg!(not(target_os = "windows"))`다. Linux의 engine만 `@@socket`을 문자열로 읽으며, 대역의 `NULL`에서 비정상 종료한다. Windows에서는 읽지 않아 통과했다.
- 같은 설정은 **실제 서버에서 중계 우회**가 된다. 값이 있으면 engine이 그 로컬 Unix 소켓으로 다시 접속하므로, 그 경로를 선점한 프로세스가 이후 SQL을 받는다. 실제 TiDB의 `@@socket` 값은 확인하지 않았다.
- 끝나지 않은 이유: 강제 종료 시험이 engine의 SQL 도달을 **기한 없이** 기다렸다. engine이 그 전에 죽으면 영원히 대기한다.

**재현(Windows):** `prefer_socket=true`를 강제하면 실제 engine이 CI와 같은 3건과 강제 종료 시험에서 실패했다. `false`면 통과한다. Linux에서 실행한 것은 아니다.

**수정**

| 대상 | 내용 |
| --- | --- |
| 접속 문자열 | `prefer_socket=false` |
| 시험 대기 | SQL 도달 대기는 실행기 종료와 60초 기한 중 먼저 끝나는 쪽. 실행마다 60초 후 자식 종료, 시험마다 `--test-timeout=120000` |
| 실행기 종료 | 자식의 `exit`에서 중계를 먼저 닫고, 출력 통로는 5초까지만 기다림. 종료 신호(`SIGTERM`, `SIGHUP`, 두 번째 `SIGINT`)에 응답이 없으면 5초 뒤 `SIGKILL`. 타이머와 신호 처리기 해제 |
| 일회용 비밀번호 선점 | 접속한 프로세스가 Prisma CLI의 자손일 때만 root 인증. 앞선 "선점되면 실행이 실패해 알 수 있다"는 이미 열린 root 세션을 막지 못했다 |

**확인(Windows 11, `test:migrate` 22개 통과, Linux 전용 1개 건너뜀. Bash 3회, CMD 1회)**

- 되돌린 상태(`prefer_socket=true`)의 전체 실행이 28초 만에 실패 4건으로 **끝났다.**
- 자손이 아닌 프로세스가 올바른 일회용 비밀번호로 접속: 거부, 대역에 인증값 0바이트, 연결 수 미사용. 실제 engine은 확인을 통과했다.
- 서버가 로컬 소켓 경로를 알리는 상황: 성공, 그 경로에 접속 없음. Windows engine은 원래 Unix 소켓을 쓰지 않으므로 **이 항목은 Linux에서만 의미가 있다.**
- 남은 프로세스와 임시 폴더 없음. `PSModulePath`가 잘못된 상태에서도 프로세스 확인 통과.

**앞선 "engine이 남아 있다" 1건:** 이번 원인과의 관계는 확인하지 못했다. Windows는 `prefer_socket`이 기본으로 꺼져 있어 설명되지 않는다. **원인 미확인**으로 둔다.

**미검증:** Linux 전체(수정본은 푸시하지 않았다). 특히 `/proc` 기반 프로세스 확인은 해석 함수만 시험했고 **Linux에서 실행한 적이 없다.** 실패하면 접속을 거부한다. 실제 콘솔에서의 확인은 이번 변경 뒤 다시 하지 않았다. 실제 DB, root 비밀번호, DDL은 사용하지 않았고 `REAL_SERVER_APPROVED`는 `false`다. **U25, U6, U1은 미해결**이다.

### 2027-01-01, Linux 확인, 최종 검토와 차단 해제(U25)

**Linux:** [CI #89](https://github.com/canghun13/business-core-erp/actions/runs/53121070448)(커밋 `b5acd07`)의 `check`와 `image`가 통과했다(사용자 확인, 실행 결과는 공개 API로 대조). `check`는 ubuntu에서 `npm run check`를 실행하므로 실제 schema engine, `/proc` 프로세스 확인, Linux 의사 터미널의 숨김 입력, 로컬 소켓 우회 시험이 포함된다.

**강제 종료 시험의 이전 실패 1건, 원인 확인:** 시험의 **오탐**이었다. 당시 판정은 PC의 모든 프로세스에서 `--datasource`가 든 명령줄을 engine으로 셌고, 그 실행만 그 글자가 든 heredoc을 가진 Git Bash 명령으로 시험을 돌렸다(Bash는 명령 전체를 `bash.exe` 명령줄에 둔다).

| 조건 | 결과 |
| --- | --- |
| 이전 판정식, 깨끗한 셸 | 통과 |
| 이전 판정식, 셸 명령줄에 `--datasource` | "engine이 남아 있다"로 실패 |
| 현재 판정식(실행마다 만드는 DB 이름), 같은 셸 | 통과 |

**변경 후 실제 콘솔(Windows)**, `sops exec-env`(버리는 age 키) → `npm run db:migrate`

| 상황 | 결과 |
| --- | --- |
| CMD `deploy`, PowerShell `status` | 프로세스 확인을 포함해 성공(`status`는 미적용이라 종료 코드 1) |
| 실행 중 Ctrl+C(CMD, PowerShell) | node, engine, sops 종료. `npm.cmd`의 Y/N 질문을 띄운 cmd만 남음 |
| 실행 중 창 닫기 | 남은 프로세스 없음 |

다섯 상황 모두 화면에 비밀번호가 없었다. 입력 중 취소와 틀린 비밀번호는 코드가 바뀌지 않아 반복하지 않았다.

**최종 검토에서 고친 것**

- Windows의 자손 판정이 `ParentProcessId`만 봤다. 부모가 죽은 프로세스는 옛 번호를 유지하므로, 그 번호를 Prisma CLI가 재사용하면 미리 만든 프로세스가 자손이 된다. **부모보다 먼저 만들어진 프로세스를 제외**했다(해석 함수 시험). Linux는 부모를 바꿔 주므로 해당하지 않는다.
- `--schema` 없는 `status`(첫 실제 실행이 될 명령)가 대역에 `SELECT`, `SHOW`만 보내는지 시험을 추가했다.

**남는 위험(받아들임)**

| 위험 | 조건 | 막지 않는 이유 |
| --- | --- | --- |
| 실행기 메모리·키 입력 탈취, 코드 주입, 저장소 파일 변조, Windows의 부모 프로세스 위장 | 같은 사용자의 코드 실행 또는 관리자 | 어떤 실행 방식도 이 권한 앞에서는 같다 |
| `dev.env`의 주소를 공격자 서버로 바꿔 인증 중계 | `erp-secrets` 쓰기 | 비공개 저장소 접근이 신뢰 경계다 |
| 루프백 평문 | 관리자 | 같은 권한으로 메모리를 읽을 수 있다 |
| 인증하지 않은 접속으로 실행 방해(DB 연결 최대 8개) | 같은 PC의 프로세스 | root 인증값은 가지 않는다 |

**판단: 실제 DB 주소 차단을 해제했다**(`REAL_SERVER_APPROVED` 제거). 앞서 정한 조건이 충족됐고, 실제 서버에서 미확인인 항목(TLS 체인, root의 인증 방식, 계정 접두어, 연결 수, 회사 PC의 프로세스 확인)은 다르면 접속이 거부된다. 실행에는 여전히 사람의 root 비밀번호 입력과 [09](09-operations.md#수동-마이그레이션)의 승인이 필요하다.

**확인:** 로컬 `npm run check` 통과(Windows). 이 절의 코드 변경은 **Linux CI를 거치지 않았다.** 실제 DB 접속, DDL, 인증정보 변경은 없었다. **U25는 실제 `status` 확인 전까지, U6과 U1은 그대로 미해결**이다.

### 2027-01-01, 실제 TiDB의 migrate status 확인(U25)

사용자가 읽기 전용 `status` 1회를 승인하고 root 비밀번호를 PowerShell 터미널에 직접 입력했다. `main` 5a3abe8, Windows 11, Node 24.21.0, Prisma 7.10.1. 저장소의 [인증 중계](../../scripts/migrate.mjs) 함수를 저장소 밖의 일회성 스크립트에서 불러 실행했다. 이 스크립트는 명령을 `status`로 고정하고 연결 수와 노출 여부를 기록한다. `npm run db:migrate` 진입점 자체를 실제 DB에 실행한 것은 아니다.

**사전 확인**(값 비출력)

| 항목 | 결과 |
| --- | --- |
| `dev.env` | `erp-secrets`가 원격과 같은 커밋(7123a28). TiDB Cloud 게이트웨이, 4000, DB `test`, `erp_dev`, `DATABASE_SSL=true`, CA 추가·TLS 검증 해제 설정 없음 |
| 서버 TLS(계정 정보 미전송) | TLS 1.3, `TLS_AES_128_GCM_SHA256`, 인증서·호스트 이름 검증 통과, 발급자 Let's Encrypt, 만료 2027-03-12 |
| 서버 인사말 | `8.0.11-TiDB-v8.5.3-serverless`, 기본 인증 `mysql_native_password` |

**실행 결과**(2027-01-01 19:46 KST, 7초)

| 항목 | 결과 |
| --- | --- |
| 인증 | `<접두어>.root`, `mysql_native_password`로 성공. 중계는 이 방식과 검증된 TLS로만 접속한다 |
| 연결 수 | 2, 거부·중계 오류 없음. 대역에서 잰 값과 같다 |
| 출력 | `No migration found`, `The current database is not managed by Prisma Migrate`, 종료 코드 1 |
| 종료 처리 | 중계 포트 닫힘(`ECONNREFUSED`), 이 실행의 engine 0개, 이후 node·sops 프로세스 없음 |
| 노출 | 실행 중 프로세스 명령줄 표본 11회(engine이 보인 것 8회)와 출력에 root·`erp_dev` 비밀번호(원문, URL 인코딩) 없음 |

**해석**

- 종료 코드 1은 **정상 접속에서 이력 테이블(`_prisma_migrations`)이 없다는 뜻**이다. 저장소에 마이그레이션이 아직 없다. 인증 실패는 대역에서 `P1000`과 연결 1개로 구분됐다.
- `status`는 DB가 비었는지 알려주지 않는다. "테이블 0개"는 같은 날 [U1 백업](#2-2-미해결-사항)에서 확인한 기록이며 이번에 다시 조회하지 않았다.
- DDL, `deploy`, `resolve`, 데이터·계정·비밀번호 변경은 하지 않았다. 실제 서버가 받은 문장은 기록하지 않았고, 같은 명령이 대역에 `SELECT`만 보내는 것은 시험으로 확인해 두었다.
- 명령줄 검사는 표본이므로 표본 사이의 순간은 보지 못한다. 인자에 비밀번호를 넣는 경로가 코드에 없다는 것이 주된 근거다.

**남은 항목:** 실제 `deploy`·`resolve`, 회사 PC 실행. 처리는 [아래](#2027-01-01-u25-해결-처리와-u6-보류-해제)를 따른다.

### 2027-01-01, U25 해결 처리와 U6 보류 해제

사용자가 U25의 해결 처리를 승인했다.

**근거:** 실제 TiDB에서 root 인증 중계와 읽기 전용 `status`가 성공했다([기록](#2027-01-01-실제-tidb의-migrate-status-확인u25)). 접속 문자열에는 일회용 비밀번호만 들어가고, 실행 중 명령줄과 출력에서 root·`erp_dev` 비밀번호가 발견되지 않았다.

**해결로 보는 범위**는 root 비밀번호를 명령 인자·파일에 남기지 않는 실행 방식의 확보다. 적용 동작 전부를 실제 DB에서 확인했다는 뜻이 아니다.

| 남은 항목 | 옮긴 곳 |
| --- | --- |
| 실제 `deploy`·`resolve` | [U6](#2-2-미해결-사항) |
| 표준 `npm run db:migrate` 진입점의 실제 실행(이번 확인은 같은 함수를 부른 일회성 스크립트) | [U6](#2-2-미해결-사항) |
| 회사 PC에서의 실행 | [U26](#2-2-미해결-사항) |
| Prisma 공식 수정 추적, [ADR-0012](../adr/0012-migration-auth-relay.md)와 [최종 검토](#2027-01-01-linux-확인-최종-검토와-차단-해제u25)의 남는 위험 | [U27](#2-2-미해결-사항) |

[ADR-0012](../adr/0012-migration-auth-relay.md)는 채택 당시 원문을 그대로 둔다. 상태 줄의 "실제 DB에서는 아직 실행하지 않았다"는 그 시점의 기록이며, 이후 결과는 이 문서가 기준이다.

**U6의 보류를 해제한다.** 실제 마이그레이션은 아직 실행하지 않았고, 시험 테이블의 생성·삭제와 root 사용은 [절차](#u6-실행-절차)의 승인을 따로 받는다.

### 2027-01-01, U6 실행 준비

`main` 22cdc4d, Windows 11, Node 24.21.0, Prisma 7.10.1. **실제 DB에 접속하지 않았다.** [실행 절차](#u6-실행-절차), 시험 SQL, 시나리오를 만들었다.

| 확인(DB 없음) | 결과 |
| --- | --- |
| 절차 17개 명령을 실제 schema engine으로 대역 서버에 리허설(저장소의 시험 폴더·SQL 그대로) | 예상한 종료 코드와 메시지(`P3018`, `resolve`, `up to date`, `No pending`), `migrate` 연결 2개, `execute` 1개. 이력 5행 |
| 시나리오의 오류 번호 판별(실제 Prisma·MariaDB 어댑터 + 대역) | 트랜잭션 안팎에서 1062, 1213, 1451이 `originalCode`로 전달 |
| 계정 제한, 접속 실패 출력 | root는 접속 전에 거부. 오류에는 번호와 Prisma 코드만 남음 |
| 단계 폴더의 공통 SQL, 정리 대상 | `test:migrate`에 회귀 시험 추가 |
| `npm run check` | 통과 |

**대역은 SQL을 실행하지 않는다.** 따라서 다음은 실행해야 안다: 시험 SQL의 TiDB 문법, 1060·1061에서의 부분 적용, `information_schema.referential_constraints`의 내용, 시나리오 전체의 결과.

**영향 검토**

| 대상 | 영향 |
| --- | --- |
| 공개 서비스(Render) | API는 `/health/ready`의 `SELECT 1`만 DB에 보낸다. 시험 테이블을 쓰지 않는다. 이 변경의 파일은 배포 필터 밖이라 병합해도 재배포되지 않는다 |
| GitHub Pages | 변경 없음 |
| 기존 데이터 | 테이블 0개(U1 백업 기록, 실행 1단계에서 다시 확인). `erp_dev`의 DB 단위 권한은 새 테이블에도 적용된다. 넣는 값은 합성 데이터다 |
| 무료 한도 | 수십 행, 짧은 트랜잭션 |
| TiDB 자동 백업 | 시험 테이블이 그 시점의 백업에 포함될 수 있다 |

### 2027-01-01, U6 실제 마이그레이션과 무결성 검증

`main` 22cdc4d에 커밋하지 않은 U6 준비 파일을 더한 작업 폴더(0단계의 "깨끗함"과 다르다), Windows 11, Node 24.21.0, Prisma 7.10.1, TiDB Cloud Starter의 `test` DB. 사용자가 생성·변경, 의도한 실패와 `resolve`, 삭제를 승인했다. root 명령은 사용자가 비밀번호를 숨김 입력해 `npm run db:migrate`로 직접 실행했고, `erp_dev` 단계(`state`, 백업, 시나리오)는 AI 에이전트가 실행했다. 다른 PC의 개발 실행·테스트 중단은 사용자의 실행 조건이며 따로 확인하지 않았다.

| 단계 | 결과 | 확인 근거 |
| --- | --- | --- |
| 1~2 시작 상태, 사전 백업 | 테이블 0개. 백업 검사 통과(테이블 0개, 행 0개) | `state`, `--inspect` |
| 3~4 첫 `deploy` | 테이블 3개, 이력 1행 | `state` |
| 5 시나리오 | 11개 통과(`state` 1개 포함) | Jest |
| 6 데이터 백업 | 이력 1, balance 3, item 9, line 1(합 14행). DB에서 센 값과 일치 | `--inspect`, `state` |
| 7~8 의도한 실패 1 | 둘째 문장에서 1060. 첫 문장의 `note` 열은 남음 | 이력의 `logs`, `information_schema` |
| 9~11 `resolve --rolled-back`과 수정본 | 실패 행에 `rolled_back_at`, 수정본은 새 행으로 적용 | `state` |
| 12 의도한 실패 2 | 둘째 문장에서 1061. 첫 인덱스만 생기고 셋째 문장은 실행 안 됨 | 이력의 `logs`, `information_schema` |
| 13~15 `resolve --applied` | 실패 행은 `rolled_back_at`, 적용 행이 추가돼 이력 5행. `status`는 `up to date`, `deploy`는 `No pending` | `state`, 사용자가 전달한 출력 |
| 16~19 정리 | 삭제 직전 대상 4개, 이력 이름 전부 `u6_trial`, 행 수 3·9·1 확인. 두 SQL 성공, `status`는 `not managed`(종료 코드 1), 테이블 0개 | `state`, 사용자가 전달한 출력 |

3~14단계의 터미널 출력은 전달받지 않았고 표의 근거로 확인했다. 15단계의 출력은 마이그레이션 위치를 `prisma/migrations`로 표시했지만 개수 3개는 `stage4`와 같고, `apps/api/prisma/migrations`는 없다.

**시나리오에서 확인한 것:** 비관적·`REPEATABLE-READ`·외래키 검사 설정, `utf8mb4_bin`, `RESTRICT`, 커밋 가시성, 예외와 FK 위반의 롤백, 다른 테넌트 참조 거부(1452), 참조 행의 삭제·키 변경 거부(1451), `DECIMAL(19,6)` 보존, 동시 삽입 5건 중 1건 성공(1062), `FOR UPDATE` 차감 10건 중 5건 성공, 교착(1213) 뒤 전체 재시도 성공. 한 번 실행한 결과다.

**실행 중 고친 것:** 4단계 뒤 `state`가 `TypeError`로 실패했다. 이력의 `applied_steps_count`(`BigInt`)를 출력하지 못하는 시험 코드의 결함이었다. 읽기 전용 출력만 고쳐 다시 조회한 뒤 진행했고, 같은 조회에 `logs`, 열, 인덱스를 더했다.

**백업(저장소 밖 `erp-backups`, 집 PC):**

- `erp-20270101T111243Z-pre-change-u6-trial.sql.age`: 빈 DB. `.verified`를 적었다.
- `erp-20270101T111752Z-pre-change-u6-trial-data.sql.age`: 데이터 14행. [U1](#2-2-미해결-사항)에 쓰도록 `.verified`를 적지 않아 계속 보관 대상이다(20단계와 다르다). 이력은 첫 적용 1행인 시점이다.

다른 PC 사본은 만들지 않았다.

**남은 항목:** 업무 테이블이 생기면 그 스키마와 잠금 쿼리로 다시 확인한다. 기존 데이터를 바꾸는 마이그레이션, 적용 도중의 중단(Ctrl+C·연결 끊김), 잠금 대기 초과, Prisma 모델 API와 `uuid(7)`, 선택 참조는 확인하지 않았다. 새 시험 파일은 Linux CI를 거치지 않았다. 회사 PC는 [U26](#2-2-미해결-사항), 남는 위험은 [U27](#2-2-미해결-사항), 복원은 [U1](#2-2-미해결-사항)이다. 실제 업무 마이그레이션은 아직 없다.

### 2027-01-02, 복원 구현과 실행 절차(U1)

Windows 11, Node 24.21.0. **실제 DB에 접속하지 않았고** root를 쓰지 않았으며 `erp-secrets`를 열지 않았다. 백업을 새로 만들지 않았다. 방식은 [ADR-0013](../adr/0013-logical-restore.md)(같은 날 채택)이다.

**확인한 것**

- 기존 백업 `erp-20270101T111752Z-pre-change-u6-trial-data.sql.age`를 이 PC 키로 메모리에 복호화해 `restore:db -- plan`: 체크섬 일치, 테이블 4개·14행(1·3·9·1), 실행 48문장, 제외 20문장(`DROP`·`LOCK`·`KEYS`), 허용 목록 밖 문장 없음. `CREATE TABLE`에 PK 4, UNIQUE 1, FK 2.
- 대역 서버·더미 값 시험 `test:restore` 16개: 문장 허용 목록, 빈 DB가 아니면 거부, 중간 실패 보고(삭제 없음), TLS 거부 3가지에서 인증값 미전송, 대조, 제약 확인의 rollback, 동시 쓰기 판정.
- 시험 중 발견해 고침: 드라이버에 `ssl`만 주고 IP 주소로 접속하면 인증서를 `localhost`와 대조해, 다른 이름의 `localhost` 인증서를 받아들였다. DNS 이름 접속(앱의 방식)은 이름이 다르면 `ERR_TLS_CERT_ALTNAME_INVALID`로 거부해 앱은 바꾸지 않았다.

**미확인:** TiDB에 덤프 SQL 적재(특히 외래키 검사를 끄고 자식 테이블을 먼저 만드는 것), 복원 뒤 `SHOW CREATE TABLE`이 원본과 같은지, 제약 동작, 덤프 중 쓰기, Linux CI, 회사 PC.

#### 실행 절차

대상은 `test` DB의 `_prisma_migrations`, `u6_trial_item`, `u6_trial_balance`, `u6_trial_line`뿐이다. 시작 전에 DB를 쓰는 다른 개발 실행과 테스트를 멈춘다. `apply`와 `dev`의 root 비밀번호는 사용자가 직접 입력한다.

```powershell
Set-Location C:\Users\cangh\portfolio\business-core-erp
$env:ERP_AGE_IDENTITY = "$env:APPDATA\sops\age\keys.txt"
$B = '../erp-backups/erp-20270101T111752Z-pre-change-u6-trial-data.sql.age'
$T = 'apps/api/test/u6-trial'
function erp($c) { sops exec-env ../erp-secrets/dev.env $c }
function dev($a) { erp "npm run db:migrate -- $a" }
function state { Push-Location apps/api; sops exec-env ../../../erp-secrets/dev.env "node ../../scripts/jest.mjs --config jest.u6.config.js -t state"; Pop-Location }
```

| # | 실행 | 계정 | 기대 결과 |
| --- | --- | --- | --- |
| 1 | `state` | erp_dev 읽기 | `tables: []` |
| 2 | `npm run restore:db -- plan $B` | 없음 | 4개, 14행 |
| 3 | `erp "npm run restore:db -- apply $B"` | root DDL·INSERT | 테이블 4개 생성, 완료 |
| 4 | `erp "npm run restore:db -- verify $B"` | erp_dev 읽기 | 정의·행·행 수 일치, 부모 없는 행 0 |
| 5 | `erp "node scripts/u1-trial.mjs probe"` | erp_dev, rollback | 1062, 1452, 1452, 1451 |
| 6 | `erp "node scripts/u1-trial.mjs concurrency"` | erp_dev 쓰기 | `PASS`. 시험 테넌트 행을 300회 이내로 넣는다 |
| 7 | `dev "execute --file $T/cleanup-tables.sql"` 뒤 `state` | root DROP | `_prisma_migrations`만 남음 |
| 8 | `dev "execute --file $T/cleanup-history.sql"` 뒤 `state` | root DROP | `tables: []` |
| 9 | 결과 기록, 백업의 `.verified` 작성 | — | — |

- 6은 4가 통과한 뒤에만 실행한다. 6이 넣은 행 때문에 이후의 `verify`는 다르다고 나온다.
- 기대 결과가 다르면 **멈추고 `state`를 남긴 뒤 보고한다.** 테이블을 그대로 두며 정리(7·8)는 원인을 확인하고 실행한다. `apply`가 중간에 실패한 경우 `cleanup-tables.sql`은 없는 테이블을 건너뛰고, `_prisma_migrations`가 남았을 때만 8을 실행한다. 정리 후 1부터 다시 한다.
- 8은 이력의 이름이 모두 `u6_trial`일 때만 실행한다. 4의 통과가 백업과 같은 이력(1행)임을 보인다.
- 1 뒤에 `--kind pre-change --label u1-restore`로 사전 백업을 만든다([09](09-operations.md#논리-백업)의 백업 시점).
- 6의 판정: 스냅샷 덤프 3회에서 `balance = line = item - 1`이고 덤프 중 커밋이 빠져야 하며, 스냅샷 없는 대조군은 어긋나야 한다. 대조군이 어긋나지 않으면 `INCONCLUSIVE`이며 통과로 적지 않는다.

**U1 판정:** 3~6이 통과해도 두 번째 PC의 사본·복호화가 남는다. 6이 `PASS`면 `--writes-stopped` 제거를 별도 변경으로 검토한다. 결과는 [아래](#2027-01-02-u1-실제-복원과-동시-쓰기-검증)에 있다.

### 2027-01-02, U1 실제 복원과 동시 쓰기 검증

`main` 29d73cc에 커밋하지 않은 복원 준비 파일을 더한 작업 폴더(`feature/database-restore-verification`), Windows 11, Node 24.21.0, TiDB Cloud Starter의 `test` DB. 사용자가 [실행 절차](#실행-절차)의 범위를 승인했다. root 단계(적재, 정리)는 사용자가 비밀번호를 숨김 입력해 직접 실행했고 나머지는 AI 에이전트가 실행했다. 다른 PC의 개발 실행·테스트 중단은 사용자의 실행 조건이며 따로 확인하지 않았다.

| 단계 | 결과 |
| --- | --- |
| 시작 상태 | 테이블 0개, 이력 없음 |
| 사전 백업 | `erp-20270101T232242Z-pre-change-u1-restore.sql.age`, 수신자 2, `--inspect` 테이블 0개·행 0개 |
| 원본 백업 | `erp-20270101T111752Z-pre-change-u6-trial-data.sql.age`, 4개·14행 |
| 적재(root) | 테이블 4개 생성, 완료. 외래키 검사를 끈 상태에서 자식 테이블을 먼저 만드는 덤프가 적용됐다 |
| 대조(`verify`) | 테이블 정의와 행이 문장 그대로 같음. 행 수 1·3·9·1, 외래키 2개의 부모 없는 행 0 |
| 제약(`probe`) | 중복 코드 1062, 부모 없는 line·balance 1452, 참조 중인 부모 삭제 1451. 모두 rollback |
| 동시 쓰기(`concurrency`) | `PASS`(아래) |
| 정리 전 확인 | item 44(9+35), line 35(1+34), balance 4(3+1), 이력 `u6_trial_base` 1행 |
| 정리(root) | `cleanup-tables.sql`, `cleanup-history.sql` 성공 |
| 최종 상태 | **테이블 0개, 이력 없음** |

동시 쓰기: item·line 삽입과 balance 증가를 한 트랜잭션으로 34건 커밋하는 동안 덤프했다. 한 시점이면 `balance = line = item - 1`이다.

| 덤프 | 시작까지 커밋 | 끝까지 커밋 | balance / item / line | 판정 |
| --- | --- | --- | --- | --- |
| 스냅샷 1 | 8 | 15 | 7 / 7 / 7 | 일치 |
| 스냅샷 2 | 15 | 21 | 13 / 13 / 13 | 일치 |
| 스냅샷 3 | 21 | 28 | 20 / 20 / 20 | 일치 |
| 대조군(스냅샷 없음) | 28 | 33 | 31 / 32 / 33 | **불일치** |

`item`은 시험 시작 행 1개를 뺀 값이다. 스냅샷 덤프는 덤프 중의 커밋이 빠지고 테이블 사이가 맞았고, 같은 조건의 대조군은 어긋나 이 시험이 차이를 잡는 것을 확인했다.

**백업:** 원본과 사전 백업에 `.verified`(2027-01-02)를 적었다. 새 백업은 위 사전 백업 하나다.

**확인하지 않은 것:** 업무 스키마와 큰 데이터, GC 보존(10분)을 넘는 덤프, 덤프 중 DDL, MySQL로의 적재, 새 서버에 계정까지 만드는 복원, 적재 도중 실패의 실제 복구, 회사 PC의 사본·복호화, Linux CI의 `test:restore`.

**판단:** 시험 백업의 실제 복원과 스냅샷 덤프의 동시 쓰기 일관성을 확인했다. 회사 PC의 사본·복호화가 남아 **U1은 미해결**이다. `--writes-stopped` 필수 조건은 [아래](#2027-01-02-쓰기-중지-조건-제거와-adr-0013-채택u1)에서 제거했다.

### 2027-01-02, 쓰기 중지 조건 제거와 ADR-0013 채택(U1)

사용자가 [동시 쓰기 결과](#2027-01-02-u1-실제-복원과-동시-쓰기-검증)를 근거로 `--writes-stopped` 필수 조건의 제거를 정하고 [ADR-0013](../adr/0013-logical-restore.md)을 채택했다. [ADR-0011](../adr/0011-logical-backup.md)의 쓰기 중지는 확인할 때까지의 임시 조건이어서 그 문서는 고치지 않는다.

- [backup-db.mjs](../../scripts/backup-db.mjs)에서 옵션과 검사를 없앴다. 이전 명령처럼 `--writes-stopped`를 주면 사용법 오류로 끝나고 접속하지 않는다. 위의 지난 절차에 있는 명령은 당시 기록이다.
- 유지: 덤프 중 DDL 금지, GC 보존 안에 끝내기, 스냅샷 설정 실패 시 백업 없음, `erp_dev` 전용과 비밀번호 전달 방식.
- 회귀: 더미 값의 `test:backup`, `test:restore`와 `npm run check` 통과(Windows). **DB에 접속하지 않았고** 실제 복원·동시 쓰기 검증은 반복하지 않았다. Linux CI는 거치지 않았다.

### 2027-01-02, V2 잔여 검증 준비(DB 접속 없음)

`main` 1d828a1에서 만든 `feature/prisma-compatibility-verification`, Windows 11, Node 24.21.0, Prisma 7.10.1. **실제 DB에 접속하지 않았고** `erp-secrets`를 열지 않았다. 설치와 의존성 변경은 없다.

**대상:** [v2-trial](../../apps/api/test/v2-trial)의 `test_warehouse`, `test_item`, `test_balance`, `test_line`. `apps/api/prisma/` 밖이라 실제 이력, API 이미지, 배포 필터에 들어가지 않는다. U6에서 확인한 트랜잭션 가시성, `FOR UPDATE`, 동시 삽입, 실패 복구는 다시 하지 않는다.

**SQL 검토(`migrate diff`, DB 없이 생성)**

| 항목 | 결과 |
| --- | --- |
| 문장 | 첫 마이그레이션: `CREATE TABLE` 4, `ADD CONSTRAINT` 3. 둘째: `ADD COLUMN memo`(NULL), `CREATE INDEX`. `DROP`, `CHECK`, 트리거, 값이 바뀌는 문장 없음 |
| 콜레이션 | 생성값 `utf8mb4_unicode_ci`를 `utf8mb4_bin`으로 **손으로 고쳤다.** Prisma 스키마로 지정할 수 없어 실제 마이그레이션에서도 같은 수정이 필요하다 |
| 외래키 | `relationMode = "foreignKeys"`, `onDelete`·`onUpdate`를 명시해 3개 모두 `RESTRICT`. `test_line`은 `tenant_id`를 공유하는 필수(item)·선택(warehouse) 복합 참조 |

**로컬 확인:** 시험 클라이언트 생성, `tsc -p test/v2-trial/tsconfig.json`, 닫힌 포트의 더미 값으로 시험 파일 로드, 대역 서버에 실제 schema engine으로 `deploy`(마이그레이션 2개 적용, 종료 0), `test:migrate`의 SQL·정리 대상 검사. 모델 API 동작과 오류 코드는 **아직 확인하지 않았다.**

**U1의 Linux CI(기존 실행 확인):** `main` 병합 커밋 1d828a1의 CI #97과 PR의 CI #96이 성공했다. `Check` 단계(`test:restore`, 바뀐 `test:backup` 포함)가 성공했다. 공개 API로 단계 결과만 봤고 로그의 건너뛴 항목 수는 확인하지 않았다.

**U27:** [prisma/orm #30763](https://github.com/prisma/orm/issues/30763)은 2027-01-02에 열려 있다(마지막 갱신 2026-12-23, 연결된 수정 PR을 찾지 못했다). npm의 `latest`는 8.0.2이며 그 버전의 동작은 확인하지 않았다. 저장소는 7.10.1을 유지하고 **U27 추적을 계속한다.**

#### V2 실행 절차(승인 전)

root 명령(3, 7, 8)은 사용자가 비밀번호를 숨김 입력해 직접 실행한다. 시작 전에 DB를 쓰는 다른 개발 실행과 테스트를 멈춘다.

```powershell
Set-Location C:\Users\cangh\portfolio\business-core-erp
$T = 'apps/api/test/v2-trial'
function erp($c) { sops exec-env ../erp-secrets/dev.env $c }
function dev($a) { erp "npm run db:migrate -- $a" }
function v2($a) { Push-Location apps/api; sops exec-env ../../../erp-secrets/dev.env "node ../../scripts/jest.mjs --config jest.v2.config.js $a"; Pop-Location }
Push-Location apps/api; npx prisma generate --schema test/v2-trial/schema.prisma; Pop-Location   # DB 접속 없음
```

| # | 실행 | 계정 | 기대 결과 |
| --- | --- | --- | --- |
| 1 | `v2 "-t state"` | erp_dev 읽기 | `tables: []` |
| 2 | `--kind pre-change --label v2-trial` 백업과 `--inspect`([09](09-operations.md#논리-백업)) | erp_dev 읽기 | 테이블 0개, 행 0개 |
| 3 | `dev "deploy --schema $T/schema.prisma"` | root DDL | 마이그레이션 2개 적용 |
| 4 | `v2` | erp_dev DML | 11건 통과. 행은 수십 건 |
| 5 | `v2 "-t state"` | erp_dev 읽기 | 테이블 5개, 이력 2행(`v2_trial`), 행 수 |
| 6 | 5의 삭제 대상과 행 수 보고 | — | 시험 테이블 4개와 이력뿐 |
| 7 | `dev "execute --file $T/cleanup-tables.sql"` 뒤 `v2 "-t state"` | root DROP | `_prisma_migrations`만 남음 |
| 8 | `dev "execute --file $T/cleanup-history.sql"` 뒤 `v2 "-t state"` | root DROP | `tables: []` |

**안전성과 복구**

- 빈 DB에 시험 테이블만 만든다. 기존 데이터가 없고 1에서 하나라도 있으면 중단한다. 업무 계정은 DDL 권한이 없고 시나리오는 `erp_dev`가 아니면 접속하지 않는다.
- 3이 실패하면 `dev "status --schema $T/schema.prisma"`와 `v2 "-t state"`를 남기고 멈춘다. DDL은 자동 커밋이라 일부가 남을 수 있다. 대상이 시험 테이블뿐이고 DB가 비어 있었으므로 복구는 7·8의 삭제다(`DROP TABLE IF EXISTS`, 이력까지 지우므로 `resolve`는 쓰지 않는다). 원인을 확인한 뒤 실행한다.
- 4가 실패하면 테이블을 그대로 두고 보고한다. 스키마를 고쳐 다시 적용하려면 정리한 뒤 새로 승인받는다.
- 8은 5의 이력 이름이 모두 `v2_trial`일 때만 실행한다.
- 사전 백업은 빈 DB의 상태 기록이다. 복구에 백업 적재를 쓰지 않는다.

**완료 기준:** 4의 전체 통과, 8 뒤 테이블 0개, `npm run check` 통과, 결과 기록. V2·ADR-0002의 판단은 그 뒤에 한다. V2의 남은 통과 기준 밖인 선택 사항(잠금 대기 초과, 적용 도중 중단)은 이번에 확인하지 않는다.

### 2027-01-02, V2 실제 실행: `DECIMAL` 증감의 정밀도 손실로 중단

사용자가 [범위](#v2-실행-절차승인-전)를 승인했다. 적용(root)은 사용자가, 나머지는 AI 에이전트가 실행했다. 다른 PC의 DB 작업이 없다는 것은 사용자의 실행 조건이다.

| 단계 | 결과 |
| --- | --- |
| 빈 DB | 테이블 0개, 이력 없음 |
| 사전 백업 | `erp-20270102T001339Z-pre-change-v2-trial.sql.age`, `--inspect` 테이블 0개·행 0개 |
| 적용 | 마이그레이션 2개 성공. 시험 테이블 4개 `utf8mb4_bin`. `_prisma_migrations`는 `utf8mb4_unicode_ci`(Prisma가 만듦) |
| 시나리오 | **11건 중 10건 통과, 1건 실패** |

**통과:** 콜레이션·`RESTRICT`·인덱스, UUIDv7과 생성 순서, CRUD·upsert·버전 조건 갱신, 소수 7자리 반올림과 정수부 초과 `P2020`, 선택 복합 외래키(NULL 허용, 다른 테넌트·없는 값·참조 중 삭제 `P2003`), `P2002`·`P2003`·`P2025`·`P2000`, 교착 `P2034`와 재실행, 대화형·중첩 생성의 롤백.

**실패:** `1234567890123.456789`에서 `decrement 0.000001`, `increment -1234567890123`을 하면 `0.456788`이어야 하는데 **`0.456787`**이다. 저장과 조회는 정확했다. 이 시험의 뒤쪽 합계(`0.1 + 0.2`)는 실행되지 않았다.

**원인(추정, TiDB에서 미확인):** 대역 서버로 확인한 결과 `@prisma/adapter-mariadb` 7.10.1은 `qty = (qty - ?)`, `qty = (qty + ?)`에 **문자열 매개변수**를 보낸다. MySQL 계열은 `DECIMAL`과 문자열의 연산을 `DOUBLE`로 한다. 관찰값은 배정밀도 계산과 맞는다. 어느 단계에서 틀어졌는지는 구분하지 못했다. 값을 그대로 넣는 `set`은 `qty = ?`다.

**영향:** 금액·수량 열에 Prisma의 `increment`·`decrement`를 쓰면 큰 값에서 조용히 틀릴 수 있다. 비교 조건(`gte` 등)도 문자열 매개변수라면 같은 영향이 있을 수 있다(미확인). 업무 코드와 업무 테이블은 아직 없어 손상된 데이터는 없다.

**상태:** 지시에 따라 중단했다. 시험 테이블 4개, 이력 2행, 시나리오가 만든 행이 남아 있고 **정리하지 않았다.** `DECIMAL 원인` 시험 4건을 준비했으며 실행하지 않았다. **V2는 통과로 표시하지 않는다.** [ADR-0002](../adr/0002-tenant-isolation-composite-keys.md)의 결정(범위 컬럼을 포함한 키·외래키, 교차 테넌트 거부)을 뒷받침하는 항목은 모두 통과했고 실패는 그 결정과 별개다. 같은 날 사용자가 채택했다.

### 2027-01-02, V2 `DECIMAL` 원인 확정과 대안 비교

사용자가 추가 검증을 승인했다. [위 실행](#2027-01-02-v2-실제-실행-decimal-증감의-정밀도-손실로-중단)에서 남긴 시험 테이블에서 `erp_dev`로 `-t dec` 시험을 실행했다. DDL은 없다. `-t` 조건이 원래 `DECIMAL` 시험 2건도 골라 함께 실행됐고, 원래 시험은 같은 값 `0.456787`로 **다시 실패했다**(기대값은 바꾸지 않았다). 새 시험 5건은 모두 통과했다. `ADR-0002`는 채택으로 바꿨다.

**원인(확정)**

| `1234567890123.456789`에서 | 문자열 매개변수 | `CAST(? AS DECIMAL(19,6))` |
| --- | --- | --- |
| 1단계 `- 0.000001` | `1234567890123.4568`(`DOUBLE`) | `1234567890123.456788` |
| 2단계 `+ -1234567890123`(1단계의 정확한 값에서) | `0.456787109375` | `0.456788` |
| 모델 `decrement` 뒤 저장값 | **`1234567890123.456800`** | — |
| 이어서 `increment` 뒤 저장값 | **`0.456787`** | — |

첫 `decrement`부터 틀린다(오차 0.000012). `Prisma.Decimal` 객체를 넘긴 `increment`도 같았다.

**대안**

| 확인 | 잠금 후 set | `CAST` 직접 SQL |
| --- | --- | --- |
| 큰 값·작은 값(`0.1+0.2-0.3`)·열의 최댓값에서 단계별 정확성 | 정확 | 정확 |
| 가능 5건에 동시 10건 차감 | 5건 성공, 잔량 0 | 5건 성공, 잔량 0 |
| 동시 10건 / 순차 10건(1회 측정) | 2,048ms / 5,079ms | 243ms / 1,430ms |

**비교·합계**

- 큰 값에서 `0.000001` 차이를 두고 모델 조건 `equals`, `gte`, `lt`, `in`과 `CAST` 조건의 결과가 모두 정답과 같았다. TiDB에서 시험한 비교에 한하며, MySQL 문서는 문자열과의 비교를 부동소수점으로 설명한다.
- `SUM`(`aggregate`)은 `1234567890123.756791`로 정확했고 `Prisma.Decimal`로 왔다. `groupBy`의 `having` 경계 조건도 맞았다.
- 로컬 확인: `Prisma.Decimal` 기본 유효숫자 20자리는 `1234567890123.456789²`의 하위 자리를 버린다. 40자리로 늘리면 유지된다.

**판단:** 원인을 확정했고 두 대안을 확인했다. 공통 규칙은 [ADR-0014](../adr/0014-decimal-handling.md)로 제안한다. 모델 `increment`·`decrement`의 손실은 남아 있으므로 **V2는 통과로 표시하지 않는다.** 규칙 채택 뒤 판정한다.

**남은 위험:** 규칙을 코드로 강제하는 장치가 아직 없다. MySQL, 다른 `DECIMAL` 자릿수(단가·환율), Render에서의 지연, 조건부 `updateMany`의 `DECIMAL` 조건은 확인하지 않았다.

### 2027-01-02, V2 완료 판정과 ADR-0014 채택

사용자가 [ADR-0014](../adr/0014-decimal-handling.md)를 보완 조건과 함께 채택하고, 채택한 대안의 검증 결과로 V2를 판정하도록 했다. 시험 테이블은 사용자가 root로 정리했고, `erp_dev` 읽기 전용 조회로 **테이블 0개, 이력 없음**을 확인했다. 사전 백업에 `.verified`(2027-01-02)를 적었다. 실행한 DB 시험은 반복하지 않았다.

**채택에 따른 로컬 확인(DB 접속 없음):** 40자리 복제본으로 계산한 값은 대역 서버에 손실 없는 문자열 매개변수로 전달됐다. [decimal-rules.spec.ts](../../apps/api/test/decimal-rules.spec.ts)가 기본 20자리의 손실, 복제본의 정밀도, 전역 설정 불변을 `npm run check`에서 확인한다.

**V2 판정: 통과(`DECIMAL` 제한 있음)**

| V2 확인 항목 | 근거 |
| --- | --- |
| Prisma 7.10.1·`@prisma/adapter-mariadb`, TLS 접속 | 이전 기록, 이번 실행 |
| 복합 PK·복합 FK(범위 공유, 선택 참조) | V2 시나리오 |
| `migrate diff`(DB 없이)·`migrate deploy` | V2 준비·실행, U6 |
| 시험 테이블 생성·변경·CRUD·롤백 | V2 실행(둘째 마이그레이션의 열·인덱스 추가), U6 |
| `FOR UPDATE` raw, 대화형 트랜잭션 | U6, V2 대안 시험 |
| `DECIMAL` | 저장·조회·합계 정확. 모델 `increment`·`decrement`는 **부정확해 금지**, 대안 2가지 확인 |
| 오류 코드, `uuid(7)` | V2 시나리오 |
| 기존 데이터 불변, 정리 | 시작 0개 → 종료 0개 |

위의 [정밀도 실패 기록](#2027-01-02-v2-실제-실행-decimal-증감의-정밀도-손실로-중단)은 그대로 둔다. 원래 시험의 기대값은 바꾸지 않았고, 그 시험은 지금 방식으로 실행하면 실패한다.

**잔여 위험·미검증:** ADR-0014를 강제하는 공용 함수·lint는 업무 모듈 전까지 없다. 직접 SQL의 교차 접근 시험은 해당 코드가 생길 때 둔다. MySQL 실제 동작, 다른 `DECIMAL` 자릿수, 범위를 넘는 `CAST`, Render에서의 성능, 실제 마이그레이션의 콜레이션 수동 수정 누락(자동 검사 없음), Prisma 8, 적용 도중 중단·잠금 대기 초과, [U27](#2-2-미해결-사항). 순서상 다음은 V4이며 V1·V2·V4가 업무 모듈의 선행 조건이다.

### 2027-01-02, V4 인증·쿠키 로컬 검증(DB 접속·배포 없음)

**방법:** `e2e/v4/probe.mjs`(`npm run build` 뒤 `node e2e/v4/probe.mjs`). 빌드한 API의 실제 CORS·보안 헤더·요청 제한과 web의 [CSP](../../apps/web/src/shared/csp.ts)를 그대로 쓴다. 인증 API는 아직 없으므로 로그인·갱신·로그아웃은 [04](04-security-and-access.md#4-토큰)의 설계를 따른 **메모리 시험 경로**다. web `https://localhost`, api `https://127.0.0.1`은 서로 다른 site이고 인증서는 실행마다 만드는 자체 서명이다. Windows 11, Node 24.21.0, Playwright 1.66.1, Chrome 159.0.8154.113, Edge 159.0.4402.78, 번들 Chromium 161.0.8219.4. 새 설치는 없다.

**제3자 쿠키 차단 조건:** 새 프로필의 `profile.cookie_controls_mode: 1`. Chrome·Edge는 대조군(`Partitioned` 없는 `None`)이 갱신에 실패해 차단이 적용됐음을 확인했다. 번들 Chromium은 대조군이 성공해 **적용되지 않았으므로 차단 결과의 근거에서 뺀다**. 처음 쓴 `--test-third-party-cookie-phaseout` 플래그도 효과가 없었다.

로그인 → 갱신 → 새로고침 후 갱신 → 로그아웃 → 갱신(`refresh` 쿠키: `Secure; HttpOnly; Path=/api/v1/auth`):

| 쿠키 | 허용(3종) | 3P 차단(Chrome·Edge) |
| --- | --- | --- |
| `SameSite=None; Partitioned` | 유지 | **유지** |
| `SameSite=None` | 유지 | 갱신 401 |
| `SameSite=Lax`·`Strict` | 갱신 401 | 갱신 401 |

모든 경우 CSP 위반 0건이다. `Lax`·`Strict`의 실패는 두 주소가 교차 사이트로 취급됐음을 뜻한다.

**공격·회전(시험 경로, Chrome·Edge·Chromium):**

| 시나리오 | 결과 |
| --- | --- |
| 허용되지 않은 origin(API와 같은 site, 다른 site)의 `fetch` | 브라우저가 preflight에서 차단 |
| 같은 origin들의 폼 `POST` 로그아웃 | 서버에 도달, `Origin`·`X-Requested-With` 검사로 403, 세션 유지. `Partitioned` 없는 `None`은 **쿠키가 함께 도착** |
| 두 탭 동시 갱신, Web Locks | 200·200 |
| 두 탭 동시 갱신, 잠금 없음 | 200·401(유예 거절, 계열 유지), 이어진 갱신 200 |
| 유예 시간 뒤 이전 토큰 재사용 | 401, 계열 폐기, 정상 사용자도 401 |

시험의 유예 시간은 0.4초, 갱신 응답 지연은 0.15초다.

**확인한 사실:** API(Nest Fastify 어댑터)는 `application/x-www-form-urlencoded` 본문을 이미 받는다. preflight 없는 폼 전송이 핸들러까지 오므로 CORS만으로는 CSRF를 막지 못한다. 로그인에도 같은 검사가 필요해 [04](04-security-and-access.md#7-csrf)에 반영했다.

**문서 확인(실측 아님, 2027-01-02):**

- `Partitioned` 지원: Chrome 114, Firefox 141, Safari 26.2(18.4에서 추가, 18.5에서 제거). iOS는 Safari를 따른다([MDN 호환 데이터](https://raw.githubusercontent.com/mdn/browser-compat-data/main/http/headers/Set-Cookie.json)).
- Safari는 제3자 쿠키를 기본으로 모두 차단한다([WebKit](https://webkit.org/tracking-prevention/)). 이 문서에는 `Partitioned` 예외 설명이 없다.
- Firefox는 103부터 제3자 저장소를 기본으로 분할한다([MDN](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/State_Partitioning)).
- Render 문서(개요, web services, inbound IP rules)에서 클라이언트 IP 전달 헤더의 보증은 **찾지 못했다**.

**판정: V4 미통과.** 첫 후보 `SameSite=None; Secure; HttpOnly; Partitioned`는 Chrome·Edge 로컬 조건에서 기준을 만족했다. [ADR-0003](../adr/0003-auth-tokens-cross-site.md)은 "제안"으로 둔다.

**미검증:**

- Firefox, Safari(macOS·iOS), 모바일 브라우저. 이 PC에 Firefox·WebKit이 없고 설치하지 않았다.
- 실제 Pages ↔ Render 도메인. 시험 경로를 운영에 배포해야 하므로 승인 사항이다.
- DB 기반 회전(조건부 갱신, 동시 트랜잭션), 실제 인증 구현.

**검토(제안, 채택·구현 전):**

- 브라우저: 첫 후보를 유지한다. 쿠키를 보내지 않는 브라우저는 재로그인한다(추가 비용 없음, 서버를 같은 site로 옮기면 `SameSite=Strict`로 설정만 바꿈). Safari 26.2 미만(18.4 제외)은 재로그인을 예상한다. iOS에서 불편하면 동일 origin 구성을 다시 검토한다.
- U2: 세션에 발급 환경을 저장하고 갱신·요청에서 현재 환경과 같은지 확인한다. 환경별 JWT 키만으로는 DB에 저장한 refresh token을 구분하지 못한다. 세션 스키마와 함께 확정한다.
- U9: [09의 관문](09-operations.md#프록시-주소와-전달-헤더-검증)(Render 답변, ADR·승인, 위조 방어 검증)을 유지하고 전달 헤더를 읽지 않는다.
- 로그인 제한: 계정 식별자 단위 제한은 IP 판별 없이 적용할 수 있다. 계정 잠금은 타인이 막을 수 있으므로 지연 증가를 쓰고, 존재하지 않는 계정도 같게 처리한다. 비밀번호 해시의 동시 실행 수를 제한한다. Render에서 전체 사용자가 분 30회를 함께 쓰는 문제는 U9가 해결될 때까지 남는다.

### 2027-01-02, V4 공개 환경 시험 준비(DB 접속·배포 없음)

실제 Pages ↔ Render와 여러 브라우저에서 확인하기 위한 **임시** 경로와 화면을 만들었다. 배포하지 않았다. 범위·절차·위험·제거 방법은 `e2e/v4/README.md`에 있다.

| 항목 | 내용 |
| --- | --- |
| api | `POST /api/v1/v4-probe/{login,refresh,replay,logout}`(`apps/api/src/v4-probe`). 2027-01-16T00:00Z부터 404 |
| web | `/v4-probe` 화면(`apps/web/src/v4-probe`) |
| 분리 | 계정·JWT·DB 없음. 별도 쿠키 이름과 Path, 메모리 세션(최대 20개, 30분, 회전 50회) |
| 정책 | 기존 CORS·CSP·HSTS·요청 제한을 그대로 적용. Origin 정확 일치와 `X-Requested-With`를 본문을 읽기 전에 검사 |
| 계약 예외 | 임시 경로라 OpenAPI와 `ApiEndpoints`에 넣지 않는다 |

**로컬 확인:** 공개 빌드 설정의 web과 빌드한 API를 HTTPS 교차 사이트로 띄워(`node e2e/v4/page.mjs`, 요청 제한은 분 30회) Chrome·Edge의 허용·차단에서 화면의 자동 실행, 새로고침, 로컬 파일 폼 전송 403, CSP 위반 0, 휴대폰 너비를 확인했다. 차단에서 `Partitioned` 쿠키는 새로고침 후 갱신 200, 대조군은 `no_cookie`였다. **V4 판정은 바뀌지 않는다(미통과).** U2·U9와 로그인 제한 제안은 그대로다.

### 2027-01-02, V4 공개 환경 시험과 임시 기능 제거

**대상:** 실제 GitHub Pages ↔ Render에 배포한 시험 화면과 **메모리 시험 경로**(`/api/v1/v4-probe`). **실제 인증 API가 아니다.** 계정·JWT·DB를 쓰지 않았고 DB 기반 회전은 확인하지 않았다. 브라우저 시험은 사용자가 수행해 결과를 전달했다.

| 환경 | 타사 쿠키 설정 | 결과 |
| --- | --- | --- |
| Windows Chrome 159 | 기본, 차단 | 통과 |
| Windows Edge 159 | 기본, 차단 | 통과 |
| Android Chrome 150(삼성 보급형 휴대폰) | 기본 | 통과 |

- 토큰 회전, Web Locks 동시 갱신, 잠금 없는 동시 갱신의 충돌 처리, 커스텀 헤더 검사, 로그아웃, 재사용 탐지, 계열 폐기, 새로고침 후 세션 유지가 모두 정상이었다. 재사용은 시험 경로가 서버에서 모의한 것(`replay`)이다.
- 타사 쿠키 차단에서 `Partitioned` 쿠키는 갱신 200, 대조군(`Partitioned` 없음)은 401 `no_cookie`였다. 차단이 실제로 적용된 상태에서 세션이 유지됐다.

**당시 판정: 미통과**(Firefox·Safari를 포함한 당시 기준). 이후 [범위와 완료 기준을 재정리](#2027-01-02-v4-범위와-완료-기준-재정리)했다.

**미검증:**

- Android Chrome의 타사 쿠키 차단, 삼성 인터넷, Firefox, Safari(macOS·iOS).
- 실제 인증 API와 DB 기반 회전(조건부 갱신, 동시 트랜잭션).
- 공개 환경의 교차 사이트 폼 전송 거부와 허용하지 않은 origin 차단([로컬 시험 경로에서만 확인](#2027-01-02-v4-인증쿠키-로컬-검증db-접속배포-없음)).

**제거:** 시험 경로(`apps/api/src/v4-probe`), 화면(`apps/web/src/v4-probe`), 등록 코드, 전용 테스트, 이 화면에 의존하는 `e2e/v4/page.mjs`·`attack.html`을 지웠다(제거 전 코드는 커밋 `16412a2`). 로컬 시험 도구 `e2e/v4/probe.mjs`·`tls.mjs`는 남겼다(`e2e/v4/README.md`). 제거 후 `npm run check`와 `probe.mjs`(Chromium 161, Chrome 159, Edge 159)를 실행해 통과를 확인했다. **병합·배포 전까지 공개 환경에는 시험 기능이 남아 있다.** 배포 뒤 `/api/v1/v4-probe/login`이 404인지 확인한다.

[CSRF 설계 보완](04-security-and-access.md#7-csrf)은 유지한다. U2, U9, 로그인 제한은 미해결이며 [ADR-0003](../adr/0003-auth-tokens-cross-site.md)은 "제안"으로 둔다.

### 2027-01-02, V4 범위와 완료 기준 재정리

사용자 결정으로 V4의 **브라우저 범위**를 바꿨다. 새 시험은 하지 않았다.

- 대표 검증 환경은 PC·모바일 Chrome이다. Chromium 계열 브라우저별 중복 검증은 필수가 아니다.
- Firefox·Safari 등 다른 엔진은 실제 인증 구현 뒤 필요한 시점에 확인한다.
- 핵심 보안·세션 기준(새로고침 후 세션 유지, 회전·재사용 탐지, CSRF 거부)은 유지한다.

| 기준 | 공개 환경(Pages ↔ Render) | 로컬 HTTPS 교차 사이트 |
| --- | --- | --- |
| 로그인·갱신·로그아웃, 새로고침 후 유지 | PC Chrome(기본·차단), Android Chrome(기본) 통과 | 통과 |
| `Partitioned` 동작 | PC Chrome 차단에서 200, 대조군 401 `no_cookie` | 통과 |
| 회전, 동시 갱신 | 통과 | 통과 |
| 재사용 탐지·계열 폐기 | 통과(`replay`로 모의) | 유예 뒤 이전 토큰을 실제로 재사용해 통과 |
| CSRF: 커스텀 헤더 없는 요청 | 403 통과 | 통과 |
| CSRF: 교차 사이트 폼 전송 거부 | **미검증** | 403 통과 |
| CSRF: 허용하지 않은 origin의 `fetch` 차단 | **미검증** | preflight 차단 통과 |

**판정: V4 통과(개발 기반 범위).** 메모리 시험 경로의 결과이며 실제 인증 API의 검증이 아니다. 공개 환경에서 확인하지 않은 두 CSRF 항목은 로컬 결과를 근거로 하고, 실제 인증 API에서 다시 확인한다.

**실제 인증 구현 뒤 확인**(지금은 통과가 아니다):

- 실제 인증 API의 교차 사이트 로그인·갱신·로그아웃과 새로고침 후 유지(PC·모바일 Chrome).
- DB 기반 회전(조건부 갱신, 동시 트랜잭션), 실제 유예 시간의 재사용 탐지.
- 공개 환경의 폼 전송 거부와 허용하지 않은 origin 차단.
- 인증 화면의 CSP 호환성.
- 필요한 시점에 Firefox, Safari(macOS·iOS). Android의 타사 쿠키 차단과 삼성 인터넷도 미검증으로 남긴다(필수 아님).

**인증 구현 전에 정할 것:** [U2](#2-2-미해결-사항)(환경별 세션), U28(로그인 제한), [ADR-0003](../adr/0003-auth-tokens-cross-site.md)의 쿠키 방식 채택. U9는 로그인 구현·공개 전에 해결한다.

### 2027-01-02, 임시 시험 기능의 공개 제거 확인과 개발 기반 완료

| 확인 | 결과 |
| --- | --- |
| 제거 반영 | `main` 456de6b(PR #51) |
| 공개 web `/v4-probe` | 제거(사용자 확인) |
| 공개 API `POST /api/v1/v4-probe/{login,refresh,replay,logout}` | 모두 404(2027-01-02 04:15 UTC). 헤더 없는 요청이며, 제거 전 코드라면 만료(2027-01-16) 전이라 403이었다 |
| 공개 API `/health/live` | 200 |

**개발 기반(2단계) 완료.** 업무 모듈 착수 전 조건 V1·V2·V4를 충족했다([V2 판정](#2027-01-02-v2-완료-판정과-adr-0014-채택), [V4 범위](#2027-01-02-v4-범위와-완료-기준-재정리)). 미해결 사항과 실제 인증 구현 뒤의 확인 항목은 그대로 남는다. 환경 구성은 [ERP_개발환경_구성요약.txt](../../ERP_개발환경_구성요약.txt)에 요약했다.

### 2027-01-02, 인증 상세 설계(문서만)

[11](11-identity-design.md)에 계정·세션·권한·DB·API·화면·구현 순서·검증 기준을 확정했다. 코드, DB, 외부 설정은 바꾸지 않았다.

| 항목 | 결과 |
| --- | --- |
| [ADR-0003](../adr/0003-auth-tokens-cross-site.md) | 채택. 미지원 브라우저는 재로그인 |
| U2 | 설계 확정(환경 구속). 구현·검증 전 |
| U28 | 설계 확정(메모리 점진 지연, 해시 동시 1). 구현·검증 전 |
| U9 | **미해결.** 원인은 접속 주소가 모두 같은 것([관찰](09-operations.md#프록시-주소와-전달-헤더-검증)). 인증 사용자·인증 경로의 묶음 분리는 설계했고, 로그인 전 요청의 구분은 [ADR-0015](../adr/0015-client-identification-for-rate-limit.md)(제안) 또는 위험 수용이 필요 |
| 해시 비용 | 개발 PC에서 scrypt `N=16384,r=8,p=5` 20회: CPU 중앙값 140ms(Node 24.21.0, Ryzen 7 5825U). Render 실측 아님 |

### 2027-01-02, 인증 설계 잔여 결정 반영(문서만)

설계 확정이며 **구현·검증한 항목은 없다.**

| 결정 | 반영 |
| --- | --- |
| U9 해결 시점 | 공개 로그인 활성화 전. 로컬 구현·테스트 허용. **U9는 미해결** |
| U9 방향 | Render에 문의([문안](09-operations.md#render-문의), 미발송). 검증 안 된 헤더와 위험 수용은 금지 |
| 비밀번호·시연 | 최소 12자. 비밀번호 없는 시연 로그인은 [전용 대상·한도](11-identity-design.md#7-시연-계정)를 둔다 |
| 멱등 예외 | 로그인·갱신·비밀번호 요청. [무결성 보장 수단](11-identity-design.md#로그인갱신비밀번호-요청의-멱등-예외) |
| `JWT_SECRET` | 구현 때 환경별 생성, SOPS+age와 Render 환경 변수. 지금 없음 |
| scrypt | Render 실측 전 잠정값. V6 실측은 U9 해결 뒤 |
| 전달 링크 | [만료·일회성·철회·해시·감사·권한](11-identity-design.md#전달-링크의-공통-보장) |

### 2027-01-02, 인증 공통 기반 구현(DB 접속 없음)

브랜치 `feature/identity-foundation`, 집 PC(Windows 11, Node 24.21.0). [11](11-identity-design.md#1단계-구현-상태2027-01-02)의 1단계다. DB, 의존성, 외부 설정, 인증정보는 바꾸지 않았다.

| 확인 | 결과 |
| --- | --- |
| API 시험 | 169개 통과(기존 66, 신규 103: 설정 22, JWT 21, 해시·정책·지연 27, HTTP 33) |
| web 시험 | 15개 통과 |
| `npm run check` | 통과 |
| 해시 시간(참고) | scrypt `N=16384,r=8,p=5` 5회 141~146ms. 집 PC 값이며 **Render 실측 아님** |
| preflight | `OPTIONS`는 어느 요청 묶음에도 세지 않는다 |

| 항목 | 상태 |
| --- | --- |
| U2 | 일부 구현: 환경별 키·`iss`의 토큰 거부를 확인했다. 세션의 환경 저장·거부는 미구현. **미해결** |
| U28 | 지연 계산을 구현·시험했다. 로그인 API에 연결하기 전이라 **미해결** |
| U9 | **미해결.** 운영에서 `CLIENT_IP_SOURCE`가 없으면 인증이 꺼지고 `render.yaml`·`Dockerfile`에 관련 값이 없음을 시험이 확인한다 |
| U11 | 검증 파이프를 구현·시험했다. 실제 업무 API 확인은 남는다 |
| [ADR-0003](../adr/0003-auth-tokens-cross-site.md) | 쿠키 문자열의 발급·삭제 속성을 단위 시험으로 확인했다. 실제 인증 API와 브라우저 확인은 남는다 |

확인하지 않은 것: Linux·회사 PC의 이번 변경(CI는 PR에서 실행), 공개 환경, 브라우저, TiDB.

### 2027-01-02, 첫 업무 마이그레이션 작성(DB 미적용)

브랜치 `feature/identity-schema`, 집 PC. **DB에 접속하지 않았고 백업, 적용, 데이터 변경을 하지 않았다.** 인증정보를 쓰지 않았다.

- 대상: [20270102120000_identity_base](../../apps/api/prisma/migrations/20270102120000_identity_base/migration.sql). [11의 10절](11-identity-design.md#10-데이터-모델) 테이블 18개, 외래키 21개.
- 생성: `prisma migrate diff --from-empty --to-schema`(Prisma 7.10.1). 손으로 고친 것은 collation을 `utf8mb4_bin`으로 바꾼 것뿐이다.
- 내용: `CREATE TABLE`과 `ADD CONSTRAINT … FOREIGN KEY`(모두 `RESTRICT`)만 있다. `DROP`, `TRUNCATE`, 기존 열 변경, 데이터 변경은 없다.

| 확인 | 결과 |
| --- | --- |
| `prisma validate`, `generate` | 통과 |
| [migrations.spec.ts](../../apps/api/test/migrations.spec.ts) | 11개 통과: 테이블 목록, 문장 종류, LF, collation, ID·해시 타입, 평문 비밀값 열 없음, 테넌트 PK·UNIQUE·FK, FK 인덱스, 중복 인덱스, 스키마와 SQL 일치 |
| `npm run check` | 통과(API 180개, web 15개) |
| U27 | [prisma/orm #30763](https://github.com/prisma/orm/issues/30763)은 2027-01-02에 열려 있다(마지막 활동 2026-12-23, 수정 PR·수정 버전 없음). npm `latest`는 8.0.2(동작 미확인), 저장소는 7.10.1. [인증 중계](../adr/0012-migration-auth-relay.md)를 유지한다 |

**확인하지 않은 것:** TiDB가 이 SQL을 받아들이는지, 실제 인덱스·제약, 업무 스키마의 백업·복원. DB가 비어 있다는 것은 같은 날 V2 정리 후의 기록이며 다시 조회하지 않았다.

#### 적용 절차(승인 후)

사용자가 PowerShell 터미널에서 실행한다(root 비밀번호 숨김 입력). 변수와 명령은 [09](09-operations.md#수동-마이그레이션)를 따른다.

1. SQL 승인 후 마이그레이션 파일을 **커밋**한다. 적용한 파일은 고치지 않는다.
2. 다른 개발 실행과 DB 테스트를 멈춘다.
3. `sops exec-env ../erp-secrets/dev.env "npm run backup:db -- --kind pre-change --label identity-base"` 뒤 `--inspect`. **테이블 0개**가 아니면 멈춘다.
4. `sops exec-env ../erp-secrets/dev.env "npm run db:migrate -- status"`. 미적용이 `20270102120000_identity_base` 하나여야 한다(종료 코드 1).
5. `... deploy` 뒤 `... status`. 적용 완료여야 한다.
6. 실행 일시, 실행자, 커밋, 결과를 여기에 기록한다.

#### 실패·부분 적용

TiDB DDL은 묶어서 롤백되지 않는다. 다시 `deploy`하지 말고 `status`와 테이블 목록(`backup:db` 뒤 `--inspect`, 또는 TiDB Cloud SQL 편집기)을 먼저 남긴다. 제약은 SQL 편집기의 `SHOW CREATE TABLE`로 본다.

| 상태 | 처리 |
| --- | --- |
| 테이블 없음 | 원인 확인 후 `resolve --rolled-back 20270102120000_identity_base`, 다시 `deploy` |
| 일부만 있고 SQL은 옳음(연결 끊김 등) | 남은 문장만 담은 파일을 저장소 밖에 만들어 `execute --file`, 제약 확인 뒤 `resolve --applied` |
| SQL을 고쳐야 함 | **승인받아** 이번에 생긴 18개 중의 테이블만(비어 있는지 확인, 외래키 역순) 삭제한 뒤 `resolve --rolled-back`. 수정한 SQL을 다시 검토한다 |

`_prisma_migrations`는 지우지 않는다. 업무 데이터가 생긴 뒤에는 삭제 방식을 쓰지 않는다.

#### 적용 후 TiDB 검증 계획

행을 넣는 확인은 `TEST` 유형 테넌트와 `TEST-<실행 ID>` 식별자만 쓰고, 가능한 것은 **트랜잭션을 롤백**해 남기지 않는다. 동시성 확인에서 커밋한 테스트 행은 선택 정리 도구가 없어 남는다. `*.db-test.ts`는 적용 단계에서 작성하고 실행 전에 승인받는다.

| 항목 | 확인 |
| --- | --- |
| 스키마 | 18개 테이블, `utf8mb4_bin`, 외래키 21개의 `RESTRICT`, 인덱스 이름·열이 SQL과 같음. 스키마에 없는 인덱스 0개 |
| 격리 | 다른 테넌트의 멤버십·역할·기업을 가리키는 `role_assignment`, `audit_log`, `user_invitation`, `idempotency_record` 삽입이 거부됨 |
| 제약 | 이메일·토큰 해시·대기 초대·활성 재설정·배정의 중복 거부, NULL 여러 개 허용, 참조 중인 부모의 삭제·키 변경 거부, 대소문자가 다른 코드 구분 |
| 타입 | `JSON`, `ENUM`, `DATETIME(3)`(UTC)을 Prisma 드라이버 어댑터로 읽고 씀. 정의 밖 `ENUM` 값 거부 |
| 동시성(U6 잔여) | 세션 → 토큰 `FOR UPDATE`, `app_user` 잠금, `rotated_at IS NULL` 조건부 갱신이 1행만 성공, 같은 UNIQUE 동시 삽입, 교착 코드 확인, 실패 트랜잭션의 부분 반영 없음 |
| 권한(U4) | `SHOW GRANTS`가 DML뿐임, 18개 테이블의 `SELECT`·`INSERT`·`UPDATE`·`DELETE` 성공. DDL 거부는 **없는 이름**의 `DROP TABLE IF EXISTS`·`ALTER TABLE`이 권한 오류(1142)인지로 본다. `erp_dev`가 `_prisma_migrations`를 바꿀 수 있는지 기록한다(DB 단위 권한이라 가능할 것으로 예상) |
| 백업 | 적용 뒤 백업을 만들고 `restore:db -- plan`이 새 스키마의 덤프를 받아들이는지 확인(DB 접속 없음). 실제 복원은 [U1](#2-2-미해결-사항)에 남는다 |
| 성능 | 로그인·갱신 쿼리의 `EXPLAIN`, RU는 3단계에서 측정 |

### 2027-01-02, 첫 업무 마이그레이션 적용과 검증

집 PC, 적용한 SQL은 커밋 `034f380`의 [20270102120000_identity_base](../../apps/api/prisma/migrations/20270102120000_identity_base/migration.sql)다. root 명령은 사용자가 PowerShell에서 직접 실행했고, 나머지는 `erp_dev`로만 실행했다.

#### 적용

| 단계 | 결과 |
| --- | --- |
| 적용 전 백업 | `erp-20270102T062445Z-pre-change-identity-base.sql.age`, 수신자 2, `--inspect`와 체크섬 통과, **테이블 0개·행 0개** |
| `status` | 미적용 `20270102120000_identity_base` 1개, 종료 코드 1 |
| `deploy` | `All migrations have been successfully applied.` |
| `status` | `Database schema is up to date!` 중계의 인증 실패·비정상 접속 경고 없음(사용자 전달) |

#### 검증

[identity-schema.db-test.ts](../../apps/api/test/identity-schema.db-test.ts) 20개 통과(`npm run test:db -- identity-schema`). 기존 읽기 전용 DB 시험은 다시 실행하지 않았다.

| 항목 | 결과 |
| --- | --- |
| 스키마 | 업무 테이블 18개와 `_prisma_migrations`. 업무 테이블·문자열 열은 `utf8mb4_bin`. 열의 타입·NULL 허용, 인덱스(추가로 생긴 것 없음), 외래키 21개의 열·대상·`RESTRICT`가 SQL과 같음 |
| 이력 | 1건, 완료, 체크섬이 저장소 파일의 SHA-256과 같음 |
| 격리 | 다른 테넌트의 멤버십·역할·기업·사용자를 가리키는 삽입 7종이 1452로 거부됨 |
| 제약 | 중복 10종이 1062로 거부됨. NULL 여러 개, 대소문자가 다른 코드, 다른 테넌트의 같은 대기 초대는 허용. 참조 중인 부모의 삭제·키 변경 8종이 1451. 플랫폼 테이블도 같음 |
| 타입 | `JSON`(한글·따옴표·이모지), `ENUM`(정의 밖 값 1265), `DATETIME(3)`와 DB 기본 시각(UTC) |
| 회전 | 세션→토큰 `FOR UPDATE`와 조건부 갱신으로 동시 8건 중 1건만 회전. 잠금 없는 조건부 갱신도 1건 |
| 동시성 | 같은 대기 초대·활성 재설정의 동시 삽입 5건 중 1건. 실패한 트랜잭션의 세션은 남지 않음. 엇갈린 잠금은 한쪽만 1213 |
| 권한(U4) | `SHOW GRANTS`는 DML뿐. 18개 테이블에 `SELECT`·`INSERT`·`UPDATE`·`DELETE` 실행 가능(조건이 거짓인 문장). 없는 테이블의 `DROP`은 1142 |
| 백업 | `erp-20270102T063223Z-weekly.sql.age`: `--inspect` 테이블 19개·행 1개(이력), `restore:db -- plan` 통과(실행할 문장 95개) |

확인의 한계:

- 없는 테이블의 `ALTER`·`CREATE INDEX`·`TRUNCATE`는 권한보다 존재 여부를 먼저 봐서 1146이다. 이 셋의 차단은 `SHOW GRANTS`로만 확인했다. 실제 테이블에는 DDL을 시도하지 않았다.
- **`erp_dev`는 `_prisma_migrations`를 조회·수정·삭제할 수 있다.** 조건이 거짓인 문장으로 확인했고 이력은 바꾸지 않았다. 권한이 DB 단위이기 때문이다.
- 교착은 코드만 확인했다. 재시도 로직은 3단계에서 만든다. 로그인·갱신 API와 그 쿼리의 `EXPLAIN`·RU는 아직 없다.
- 백업 계획 검사는 빈 업무 테이블의 덤프다. 업무 행(`JSON` 등)의 적재와 실제 복원은 확인하지 않았다.

#### 테스트 데이터

- 제약·격리·타입 확인은 트랜잭션을 롤백했다.
- 동시성 확인만 커밋했고, 실행자(erp_dev, 이 시험)가 이번 실행의 ID를 `TEST` 유형·`TEST-<실행 ID>`·`test-<실행 ID>` 식별자로 확인한 뒤 자식부터 삭제했다. 시험 작성 중의 실패를 포함해 5회(`f2ac4805`, `a1b0a5b9`, `eda50fd7`, `950f127d`, `f38d5970`) 실행했고 모두 정리까지 실행됐다.
- 마지막 실행의 삭제: 갱신 토큰 4, 세션 5, 재설정 토큰 1, 초대 1, 역할 1, 기업 1, 멤버십 1, 테넌트 1, 계정 1.
- 네 번째 실행 뒤 18개 업무 테이블이 모두 0행이었고, 다섯 번째는 자기 행이 0인 것을 확인했다. 테이블과 이력은 보존했다.

### 2027-01-02, 로그인·세션 발급 구현

브랜치 `feature/identity-session`, 집 PC(Windows 11, Node 24.21.0). 마이그레이션·스키마·의존성·Render 설정은 바꾸지 않았다. `erp-secrets`에 `home.env`를 새로 만들었다(`dev.env`는 그대로).

| 확인 | 결과 |
| --- | --- |
| 키 생성 시험 | [auth-secret.test.mjs](../../scripts/auth-secret.test.mjs) 4개 통과(대역 암호화) |
| 키 주입 | PowerShell에서 `home.env`를 주입해 48바이트 키, 환경 `home`, DB 접속값이 전달됨(값은 출력하지 않음) |
| API 시험(DB 없음) | 13개 묶음 205개 통과 |
| `npm run check` | 통과 |
| 빌드 실행(실제 DB, `home` 키) | `/health/ready` 200, CSRF 헤더 없는 로그인 403, 없는 계정 401. DB 쓰기 없음 |
| TiDB 통합 | [identity-login.db-test.ts](../../apps/api/test/identity-login.db-test.ts) 11개 통과(`npm run test:db -- identity-login`). 다른 DB 시험은 다시 실행하지 않았다 |

통합 시험에서 확인한 것: 로그인 성공과 세션·토큰 해시·쿠키·이벤트 저장(평문 토큰·비밀번호 없음), 401·403 거부, 여러 테넌트 선택, 재해시, 429와 지연 이벤트 1건, 활성 세션 9개에서 동시 로그인 5건 후 10개, 동시 트랜잭션 6건 후 10개, 감사 기록 실패 시 세션·토큰·이벤트 없음, 30일 지난 세션 정리.

쿼리(`EXPLAIN` 포함):

| 항목 | 결과 |
| --- | --- |
| 쿼리 수 | 로그인 1회에 `COMMIT` 포함 10개, 멤버십이 여럿이면 11개 |
| 인덱스 | `TableFullScan` 없음. `app_user`는 UNIQUE·PK 조회, 멤버십은 `membership_user_id_idx`, 세션 3개는 `(user_id, revoked_at, created_at)` |
| 줄일 수 있는 것 | 멤버십 조회가 2개로 나뉜다(조인, 테넌트 묶음 조회). 측정 후 필요하면 합친다 |
| 응답 시간(참고) | 집 PC ↔ TiDB에서 약 1.1~1.2초(해시 포함). **Render 실측 아님**, RU는 측정하지 않았다 |

테스트 데이터: `TEST` 테넌트와 `test-<실행 ID>` 식별자만 썼다. 작성 중 `EXPLAIN` 인자 오류로 실패한 2회(`41a348a8`, `26b691af`)와 통과한 1회(`d7f56b68`) 모두 자기 행을 지우고 0행을 확인했다. 삭제한 행(갱신 토큰/세션/이벤트/멤버십/테넌트/계정)은 앞 2회가 각각 48/48/17/15/3/12, 마지막이 49/49/18/15/3/12다.

| 항목 | 상태 |
| --- | --- |
| U2 | 세션에 발급 환경을 저장함을 확인했다. 갱신·인증 요청의 환경 확인은 미구현. **미해결** |
| U28 | 로그인 API에 연결해 확인했다. **일부 해결.** 동시 요청 우회는 [아래](#동시-로그인-요청의-실패-제한-보완)에서 고쳤다. 한계: 메모리 저장이라 재기동하면 지워진다. 성공하면 분당 횟수도 지운다. 비밀번호 변경·재설정에는 아직 연결하지 않았다 |
| U9 | **미해결.** 공개 인증은 꺼져 있고 Render 값은 바꾸지 않았다 |
| U11 | 로그인 API의 요청 검증과 타입 생성을 확인했다. 경로 매개변수가 있는 API는 남는다 |
| [ADR-0003](../adr/0003-auth-tokens-cross-site.md) | 로그인 응답의 쿠키 발급을 확인했다. 브라우저와 갱신은 남는다 |

확인하지 않은 것: 교착 재시도의 실제 발생(코드만 있음), 브라우저, 공개 환경, Linux·회사 PC(CI는 PR에서 실행).

#### 동시 로그인 요청의 실패 제한 보완

같은 계정의 동시 요청은 실패가 기록되기 전에 함께 통과해, 실패 4회 뒤나 지연이 끝난 직후에 순차 시도(1건)보다 많이(분당 상한 5건까지) 비밀번호를 확인할 수 있었다. 계정별 확인 중 요청 수를 세도록 고쳤다([11](11-identity-design.md#3단계-중-로그인세션-발급2027-01-02)).

| 확인(DB 없음) | 결과 |
| --- | --- |
| 지연 계산 | 실패 0·2·4·5·7회 뒤 동시 5건 중 5·3·1·1·1건만 허용. 성공으로 지워도 확인 중 수는 남음 |
| 로그인 서비스 | 처음 5건, 실패 4회 뒤와 지연 직후 1건만 비밀번호 확인, 나머지 429. 지연 이벤트 1건. DB 오류로 끝난 요청은 자리를 돌려주고 실패로 세지 않음 |
| 관련 시험·검사 | `password`, `login`, `auth-http` 95개, 타입, lint, 형식, 문서 링크 통과 |

TiDB 통합 시험은 다시 실행하지 않았다. 제한은 DB를 쓰지 않는 프로세스 메모리다.

`home.env`: 키 2개(`JWT_SECRET`, `AUTH_ENVIRONMENT`)가 모두 암호화돼 있고 MAC이 있으며, 수신자 2개가 `.sops.yaml`·`dev.env`와 같다. 집 PC에서 복호화가 성공했다(출력은 버림). `.sops.yaml`과 `dev.env`는 바뀌지 않았다. **회사 PC의 복호화·실행은 미검증**이다(U5).

### 2027-01-02, 갱신·로그아웃·me 구현

브랜치 `feature/identity-token-lifecycle`, 집 PC(Windows 11, Node 24.21.0). 스키마·마이그레이션·의존성·Render 설정·`erp-secrets`는 바꾸지 않았다.

| 확인 | 결과 |
| --- | --- |
| API 시험(DB 없음) | 14개 묶음 257개 통과. 신규 [session.spec.ts](../../apps/api/test/session.spec.ts) 42개(핸들러 선언 전수, 두 가드, 회전·재사용 10초 경계, 로그아웃, 쿠키·CSRF·오류 응답) |
| API 계약 | OpenAPI와 web 타입 재생성, 경로 6개 |
| TiDB 통합(갱신) | [identity-session.db-test.ts](../../apps/api/test/identity-session.db-test.ts) 11개 통과 |
| TiDB 통합(로그인 회귀) | `identity-login.db-test.ts` 11개 통과(U28 지연 포함) |

통합 시험에서 확인한 것:

- 회전과 해시 저장, 유휴 연장·절대 만료 유지, 같은 토큰 동시 갱신 4건 중 1건 성공(나머지 `REFRESH_CONFLICT`).
- 10초를 넘긴 재사용의 세션 폐기와 이벤트, 이후 갱신·`me` 거부.
- 유휴·절대 만료, 다른 환경, 폐기, 비활성 계정·멤버십, 정지 테넌트 거부.
- 테넌트 전환, 속하지 않은 테넌트 404, 다른 테넌트의 기업 404, 권한 회수가 같은 access token의 다음 요청에 반영.
- 로그아웃 후 접근·갱신 거부, 갱신과 로그아웃의 동시 실행, 회전·재사용 폐기·로그아웃이 중간에 실패할 때 부분 반영 없음.

쿼리(집 PC ↔ TiDB, **Render 실측 아님**, RU 미측정):

| 항목 | 질의 수 | 참고 시간 |
| --- | --- | --- |
| 인증 검사(모든 Bearer 요청) | 2(세션+계정, 멤버십+테넌트) | 약 0.5초(새 연결 포함) |
| `me`(인증 검사 제외) | 2(배정, 기업) | 약 0.2초 |
| 갱신 | `COMMIT` 포함 10 | 약 1.1초 |
| 로그아웃 | `COMMIT` 포함 4 | 약 0.4초 |

`EXPLAIN`: `TableFullScan` 없음. 세션·계정·토큰은 PK·UNIQUE 조회, 멤버십은 UNIQUE와 `membership_user_id_idx`, 배정은 `(tenant_id, membership_id, …)` 인덱스다. 갱신의 멤버십 조회는 로그인과 같이 2개로 나뉜다.

테스트 데이터: `TEST` 테넌트와 `test-<실행 ID>` 식별자만 쓰고 자기 행을 지운 뒤 0행을 확인했다. 갱신 시험(`5c55b754`) 삭제: 배정·권한·역할·기업 각 3, 갱신 토큰 27, 세션 15, 이벤트 19, 멤버십 11, 테넌트 3, 계정 10. 로그인 회귀(`3570b1af`): 49/49/18/15/3/12(토큰/세션/이벤트/멤버십/테넌트/계정).

`npm run check`: 처음 두 번은 바꾸지 않은 [마이그레이션 중계 시험](../../scripts/migrate.test.mjs)의 접속 시간 초과(1건, 3건)로 실패했다. 중계 시험만 따로 실행하면 25개 통과, 1개 건너뜀이다. 이 PC에서 프로세스 조회가 약 2초 걸리고 한 항목이 제한 120초 중 114초를 써서 부하에 민감한 것으로 **추정**하며 원인은 확정하지 않았다. 세 번째 실행도 같은 파일의 1건이 제한을 넘어 **`check` 한 번의 전체 통과는 얻지 못했다.** 그 뒤의 단계(`test:restore`, `test:auth-secret`, `lint`, `typecheck`, `build`, `check:api-types`, `test`)는 따로 실행해 모두 통과했고, 앞 단계(형식, 문서 링크, CI 범위, 백업)는 `check` 안에서 통과했다.

| 항목 | 상태 |
| --- | --- |
| U2 | 갱신과 Bearer 요청에서 다른 환경의 세션을 거부함을 확인했다. **해결.** |
| U28 | 바뀌지 않음(**일부 해결**). 회귀 시험 통과 |
| U9 | **미해결.** 공개 인증은 꺼져 있다 |
| U11 | 갱신 요청의 선택 필드 검증·타입 생성을 확인했다. 경로 매개변수가 있는 실제 API는 아직 없다(**일부 확인**) |
| [ADR-0003](../adr/0003-auth-tokens-cross-site.md) | 실제 API의 쿠키 회전·삭제를 HTTP 시험으로 확인했다. **브라우저 확인은 남는다** |

확인하지 않은 것: 브라우저(`navigator.locks`, 탭 동기화 포함), 공개 환경, 교착 재시도의 실제 발생, Linux·회사 PC(CI는 PR에서 실행).

### 2027-01-02, 운영자 CLI와 계정 링크 구현

브랜치 `feature/identity-operator-cli`, 집 PC(Windows 11, Node 24.21.0). 스키마·마이그레이션·의존성·Render 설정·`erp-secrets`는 바꾸지 않았다.

| 확인 | 결과 |
| --- | --- |
| API 시험(DB 없음) | [operator-cli.spec.ts](../../apps/api/test/operator-cli.spec.ts) 18개(숨김 입력, 비밀값 인자 없음, 링크의 터미널 출력, 재설정 범위) 포함 |
| API 계약 | OpenAPI와 web 타입 재생성, 경로 12개. 경로 매개변수가 있는 첫 API |
| CLI 실행 | 빌드한 CLI의 `help`, DB 설정이 없을 때의 접속 거부, 실제 DB의 `status` |
| TiDB 통합 | [identity-operator.db-test.ts](../../apps/api/test/identity-operator.db-test.ts) 13개 통과 |
| TiDB 통합(회귀) | `identity-login`, `identity-session` 22개 통과 |
| `npm run check` | **한 번에 통과하지 못했다.** `test:migrate`의 1건이 제한시간에 걸렸다(아래). 나머지 단계는 각각 통과(API 275개, web 15개, 문서 링크 깨짐 0) |

통합 시험에서 확인한 것:

- CLI로 관리자·테넌트·초대·수락 후 로그인과 `me`. 링크 원문과 비밀번호는 DB에 없다.
- 반복 실행과 동시 실행에서 테넌트·대기 초대가 하나다.
- 초대: 재발급·취소·만료·정책 위반·동시 수락 1건·재사용, 발급자 비활성화, 테넌트 정지, 기존 계정의 비밀번호 확인.
- 재설정: 다른 테넌트 404, 여러 소속·더 큰 권한 422, 권한 없음 403, 발급 뒤 발급자의 권한·멤버십·계정 변화와 대상의 소속 추가, 동시 완료 1건, 세션 폐기, 로그인 지연 해제.
- 비밀번호 변경: 현재 세션만 유지, 링크 철회, 현재 비밀번호 확인의 지연.
- 계정 비활성화·활성화. 감사 기록 실패 때 테넌트·수락·재설정·변경이 남지 않음.

`test:migrate` 시간 초과(이번 변경은 `scripts/`를 바꾸지 않았다):

- `deploy·status·resolve 전체 흐름` 시험이 120초 제한을 넘었다. `check` 안에서 한 번, `test:migrate` 단독에서 한 번 실패했고, 그 시험만 제한을 400초로 준 진단 실행에서는 **119.5초에 통과**했다. 동작 실패가 아니라 이 PC에서 소요시간이 제한에 거의 같은 것이다. 저장소의 제한시간은 바꾸지 않았다.
- `check` 안의 실행에서는 `DB 연결이 중간에 끊기면`도 실패했다(신호 처리기 수 `0 !== 2`). 단독 `test:migrate`에서는 통과했다. 끝나지 않은 앞 시험의 처리기가 섞인 연쇄 실패로 **추정**한다.

시험 데이터: `TEST` 테넌트와 `test-<실행 ID>` 계정·관리자만 쓰고 지운 뒤 0행을 확인했다. 2회 실행(`f56fd995`는 시험 가정 오류 1건으로 실패, `7c5bea62`는 통과) 모두 같은 수를 지웠다: 감사 24, 초대 9, 재설정 9, 배정 8, 권한 56, 역할 9, 갱신 토큰 17, 세션 16, 이벤트 40, 멤버십 18, 테넌트 8, 계정 16, 플랫폼 관리자 1.

실제 DB: 이 시점의 `status`는 플랫폼 관리자 0명, 테넌트 0개였다. 초기 계정은 이후 사용자가 만들었다([기록](#2027-01-02-실제-초기-계정-구성과-powershell-확인)).

| 항목 | 상태 |
| --- | --- |
| U28 | 비밀번호 변경·초대 수락의 확인에 연결하고 API 재설정 완료의 해제를 확인했다. **일부 해결.** 남음: 재기동하면 지워지고, CLI의 재설정은 API 프로세스의 지연을 지우지 않는다 |
| U11 | 경로 매개변수가 있는 API의 타입 생성과 400을 확인했다. **해결** |
| U9 | **미해결.** 공개 인증은 꺼져 있다 |

확인하지 않은 것: 실제 터미널의 입력(대역 스트림으로만 시험. PowerShell은 이후 [확인](#2027-01-02-실제-초기-계정-구성과-powershell-확인)), 브라우저와 web 화면, Linux·회사 PC(CI는 PR에서 실행), 새 조회의 실행 계획·RU.

### 2027-01-02, 실제 초기 계정 구성과 PowerShell 확인

**사용자 확인(집 PC, PowerShell):** `admin create` → `tenant create` → `invite create` → `invite accept`가 모두 성공했다. 플랫폼 관리자와 테넌트 관리자에 같은 이메일을 썼고, 비밀번호 입력이 화면에 보이지 않았다.

**읽기 전용 대조(AI 에이전트):** 임시 조회 스크립트(`findMany`·`count`만, 저장소에 두지 않음)로 확인했다. 이메일·이름·코드·해시는 출력하지 않았고 데이터를 바꾸지 않았다.

| 항목 | 결과 |
| --- | --- |
| 행 수 | 플랫폼 관리자 1, 계정 1, 테넌트 1, 멤버십 1, 역할 1, 역할 권한 10, 배정 1, 초대 1, 기업·세션·갱신 토큰·플랫폼 세션·재설정 링크 0 |
| 플랫폼 관리자 | `ACTIVE`, 비밀번호 해시 있음, 생성 뒤 행이 갱신되지 않음(초대 수락의 영향 없음) |
| 같은 이메일 | `platform_admin`과 `app_user`는 ID와 비밀번호 해시가 따로인 별개 계정이다 |
| 테넌트 | `NORMAL`, `ACTIVE`, 생성자는 플랫폼 관리자 |
| 권한 관계 | 멤버십 → 테넌트·계정, 배정 → 멤버십·`TENANT_ADMIN` 역할(테넌트 범위), 권한은 코드의 10개와 일치 |
| 초대 | `ACCEPTED`, 발급자는 플랫폼 관리자, 수락자는 그 계정, 대기 표시 해제 |
| 기록 | `auth_event`: 관리자 생성 1. `audit_log`: 테넌트 생성·초대 생성(관리자), 초대 수락(계정) |

초대 수락의 비밀번호와 세션:

- 이번 수락은 `app_user`가 없던 이메일이라 **새 계정**의 이름과 비밀번호를 정했다. 플랫폼 관리자의 비밀번호는 쓰지도 바꾸지도 않는다.
- 이미 있는 `app_user`가 수락하면 기존 비밀번호를 **확인만** 하고 멤버십·역할을 더한다. 재설정 링크는 철회하고 **세션은 폐기하지 않는다**([invitation.service.ts](../../apps/api/src/identity/invitation.service.ts)). 비밀번호 확인과 링크 철회는 통합 시험이 있고, 세션 유지는 코드로만 확인했다.

확인하지 않은 것: 만든 계정의 로그인(세션 0개), CMD·Linux 터미널의 입력. 플랫폼 관리자 로그인 API는 아직 없다.

### 2027-01-02, web 인증 화면과 세션 관리

브랜치 `feature/identity-web-auth`, 집 PC(Windows 11, Node 24.21.0, Playwright 1.66.1 Chromium). API·스키마·마이그레이션·의존성·Render 설정·`erp-secrets`는 바꾸지 않았다.

| 확인 | 결과 |
| --- | --- |
| web 단위 시험 | [session.test.ts](../../apps/web/src/features/auth/session.test.ts)를 포함해 36개 통과 |
| 화면(DB 없음) | [auth.spec.ts](../../e2e/tests/auth.spec.ts)와 시작 화면 13개 통과. 데스크톱 Chromium과 Pixel 7 **에뮬레이션** |
| 화면(실제 API·TiDB) | [db/auth.spec.ts](../../e2e/db/auth.spec.ts) 8개 통과(데스크톱 6, 모바일 에뮬레이션 2). 시험 계정 |
| `npm run check`, Pages 빌드 | `check`는 **한 번에 통과하지 못했다**(PC 절전, 아래). 같은 단계를 나눠 실행해 모두 통과(API 275개, web 36개, `test:migrate` 25개·건너뜀 1, Pages 5개, 문서 링크 깨짐 0) |
| 실제 계정의 화면 흐름 | **7단계 모두 통과(사용자 실행 확인)**, 아래 [실제 계정](#실제-계정의-로컬-화면-흐름사용자-확인) |

#### 실제 계정의 로컬 화면 흐름(사용자 확인)

집 PC의 PowerShell에서 사용자가 [`test:e2e:real`](09-operations.md#web-로그인과-화면-시험)을 실행하고 브라우저 창에 비밀번호를 직접 입력했다. 빌드가 성공했고 아래가 모두 통과했다고 알려 왔다. AI 에이전트가 실행을 관찰한 것은 아니며, 비밀번호·토큰·이메일은 기록하지 않았다. 계정·권한은 바꾸지 않는 흐름이다(세션과 인증 이벤트만 생긴다).

| 단계 | 결과 |
| --- | --- |
| 로그인 | `HttpOnly` 쿠키, web storage·스크립트에 보이는 쿠키 없음 |
| 새로고침 | 갱신 1회로 세션 복원 |
| 대기·일반 요청 | 추가 갱신 없음 |
| 만료 30초 전 요청 | 자동 갱신 1회 뒤 요청 성공 |
| 두 탭의 동시 새로고침·갱신 | 순차 회전, 양쪽 로그인 유지 |
| 로그아웃 | 쿠키 삭제, 다른 탭 동기화, 새로고침 뒤 로그아웃 유지 |
| 재로그인 후 로그아웃 | CSP 위반 없음 |

#### 시험 계정으로 확인한 범위

실제 API로 확인한 것(로컬 `http://localhost`, `SameSite=Strict` 쿠키, 빌드 결과의 CSP):

- 초대 수락(새 계정·기존 계정), 사용한 링크 거부, 주소에서 토큰 제거.
- 로그인, 새로고침 복원(갱신 1회), 만료 30초 전 자동 갱신 1회, 두 탭의 동시 새로고침·갱신, 로그아웃의 탭 동기화, 재로그인.
- `HttpOnly`·`SameSite`·`Path` 쿠키 속성, web storage와 `document.cookie`에 남는 값 없음, CSP 위반 0.
- 테넌트 선택·전환·마지막 테넌트, 권한 회수의 `me` 반영, 유휴 만료, 다른 환경의 세션, 10초 안의 이전 쿠키(세션 유지), 10초 뒤 재사용(세션 폐기), 계정 비활성화.
- 비밀번호 변경(다른 세션 종료, 현재 유지), 재설정(모든 세션 종료), 로그인 429와 남은 시간.

만료·환경·재사용·비활성은 시험 계정의 행을 직접 바꾸거나 CLI와 같은 서비스로 만들었다. `TOKEN_EXPIRED` 재전송과 쿠키 차단 안내는 단위 시험·응답 대체로만 확인했다.

`check` 실패의 원인: `test:migrate`의 `DB 연결이 중간에 끊기면` 시험 1건이 3,017초 걸려 제한시간을 넘었다. Windows 전원 이벤트에 19:38 절전 진입, 20:28 해제가 있어 **실행 중 PC 절전**이 원인이다. 다시 실행한 `test:migrate`는 통과했고, [U29](#2-2-미해결-사항)의 `deploy·status·resolve` 시험은 53초였다(이전 119.5초). 제한시간은 바꾸지 않았다.

시험 중 발견해 고친 것:

- 로그인 직후 확인 갱신이 끝나기 전에 새로고침하면 새 쿠키를 잃었다(모바일 에뮬레이션에서 재현). 확인 뒤에 로그인 상태로 바꾼다.
- 응답 전에 새로고침하는 실험(800ms 지연 서버)에서 기본 fetch는 `Set-Cookie`가 저장되지 않았고 `keepalive`는 저장됐다. 갱신·로그아웃에 적용했다. Chromium에서만 확인했다.

시험 데이터는 `TEST` 테넌트와 `test-<실행 ID>` 계정만 썼고 실행마다 지운 뒤 남은 행이 없음을 확인했다.

성능: 빌드의 첫 스크립트는 768.15KB(gzip 247.86KB)로 이전 747KB에서 약 21KB 늘었다. 인증 화면의 나머지(약 160KB)는 해당 화면에서 불러온다. 500KB 초과 경고는 이전과 같이 남으며 성능 최적화 대상이다([U30](#2-2-미해결-사항)). 로그인에서 로그아웃까지의 호출은 복원·로그인·확인 갱신·`me`·로그아웃이며, 대기 중 추가 호출은 없다. 렌더링 시간은 측정하지 않았다.

| 항목 | 상태 |
| --- | --- |
| U2 | 화면에서도 다른 환경의 세션이 로그아웃 상태가 됨을 확인했다. **해결 유지** |
| U28 | web의 재설정 화면은 API로 완료해 지연을 지운다. 재기동 초기화와 CLI 재설정의 한계는 같다. **일부 해결** |
| V4 | 실제 인증의 **로컬** 흐름(Playwright Chromium)을 실제 계정과 시험 계정으로 확인했다. **공개 환경의 실제 인증은 미검증**: 교차 사이트(Pages ↔ Render)의 `Partitioned` 쿠키는 U9로 로그인을 켤 수 없다 |
| U15 | 새 화면의 CSP는 로컬 빌드에서 위반 0. 공개 Pages의 새 화면은 배포 전 |
| U9 | **미해결.** 공개 인증은 꺼져 있다 |
| U29 | **미해결 유지** |

확인하지 않은 것: **Firefox·WebKit**(브라우저가 설치돼 있지 않고 설치하지 않았다), 실제 모바일 기기, `navigator.locks` 미지원 환경, Safari의 `keepalive`, 교차 사이트 배포, Linux·회사 PC(CI는 PR에서 실행), 10분 이상의 실제 시간 경과(브라우저 시계를 앞당겼다).

## 2-2. 미해결 사항

| ID | 내용 | 영향 | 상태 |
| --- | --- | --- | --- |
| U1 | 백업 복원 검증. 단일 DB 정책에서 업무 데이터가 생기면 복원 연습 대상이 없다 | 두 번째 PC에서 백업을 열 수 있는지 알 수 없다. 업무 스키마의 복원은 확인하지 않았으므로 데이터를 바꾸는 마이그레이션은 DB 안에 원래 값을 남겨야 한다 | **미해결**. 시험 백업(4개 테이블 14행)의 [실제 복원·대조·제약·동시 쓰기](#2027-01-02-u1-실제-복원과-동시-쓰기-검증)를 확인했다. 남음: 회사 PC의 사본·복호화. 미확인: 업무 스키마의 실제 복원(덤프의 `plan` 검사는 [통과](#2027-01-02-첫-업무-마이그레이션-적용과-검증)), 업무 행, 큰 데이터, GC 보존을 넘는 덤프, MySQL 적재, 계정까지 만드는 새 서버 복원, 적재 실패의 실제 복구, 회사 PC와 Linux의 실제 백업([Linux CI의 더미 시험은 통과](#2027-01-02-v2-잔여-검증-준비db-접속-없음)) |
| U2 | 실행 환경별 세션 정책. 같은 DB를 쓰므로 한 환경의 세션이 다른 환경에도 존재한다 | 로컬에서 발급한 refresh token이 공개 환경에서 통할 수 있다 | **해결(2027-01-02).** 세션에 발급 환경을 저장하고 갱신·Bearer 요청에서 다른 환경을 거부함을 확인했다([기록](#2027-01-02-갱신로그아웃me-구현)) |
| U3 | 런타임의 DB 권한 제한 | 앱 코드의 결함이나 SQL 주입이 DB 전체와 계정에 미치는 것을 막는다 | 해결. 런타임·마이그레이션 계정 분리는 2026-12-30에 확인했고, 2027-01-01부터 DML 전용 업무 계정과 root 수동 마이그레이션으로 바꿨다([ADR-0010](../adr/0010-single-business-db-account.md)) |
| U4 | 업무 계정의 서버 `REQUIRE` 설정, 테이블 단위 권한 | 계정 단위 TLS 요구가 없다(서버 정책이 비TLS를 막음). DB 단위 권한이라 런타임 계정이 마이그레이션 이력을 수정·삭제할 수 있다 | **일부 확인**([기록](#2027-01-02-첫-업무-마이그레이션-적용과-검증)). 실제 테이블의 DML 허용과 권한 목록을 확인했다. `REQUIRE NONE` 확인([기록](#2027-01-01-db-tls-강제와-계정-설정u4)). 권한을 테이블 단위로 좁히거나 `REQUIRE SSL`을 더하는 것은 승인 사항 |
| U5 | 집·회사 간 암호화 파일 공유와 Linux 검증 | 한 PC에서 암호화한 파일을 다른 환경에서 열 수 있는지 확인되지 않았다 | 일부 확인. 집 PC에서만 암호화 파일 주입·DB 테스트·앱 기동을 확인했다([기록](#2026-12-31-집-pc의-인증정보-암호화-파일-주입u5)). 환경 변수 우선순위는 Windows에서 더미 값으로 확인했다([기록](#2027-01-01-주입한-환경-변수와-env의-우선순위u5)). 회사 PC(root `.env` 제거 포함)와 Linux는 미검증 |
| U6 | TiDB 트랜잭션·동시성과 실제 `deploy`·`resolve`, `npm run db:migrate` 진입점 | — | **해결(2027-01-01).** 시험 테이블로 확인하고 삭제했다([기록](#2027-01-01-u6-실제-마이그레이션과-무결성-검증)). 인증 업무 테이블의 스키마·잠금은 [2027-01-02에 확인](#2027-01-02-첫-업무-마이그레이션-적용과-검증)했다. 이후 모듈의 테이블은 그때 다시 확인한다 |
| U7 | `erp_migrate`의 별도 보관·주입 방법 | — | **종료(2027-01-01).** 계정 통합으로 `erp_migrate`를 쓰지 않는다. 검증에 성공해 해결한 것이 아니다([기록](#2027-01-01-erp_migrate-검증-시도u7)) |
| U8 | 의존성 취약점 18건(운영 0, 높음 0). [적용 기록](#2026-12-31-의존성-override-적용u8) | 남은 것은 Jest 계열 개발 도구에 한정된다 | 일부 해결. Linux·CI·Docker 실행은 확인([기록](#2027-01-01-의존성-관리-잔여-확인u8u13)). Jest 계열은 상위 패키지 수정 대기 |
| U9 | Render에서 클라이언트 IP를 안전하게 판별할 방법 | **확인됨:** 서로 다른 네트워크가 분 30회를 함께 쓴다(2026-12-31). 전달 구조는 한 번 관찰했고 Render의 보증은 없다 | **미해결.** 해결 전 [공개 로그인 차단](11-identity-design.md#공개-로그인-차단u9)(로컬 구현·테스트는 허용). Render [문의](09-operations.md#render-문의) 미발송, [ADR-0015](../adr/0015-client-identification-for-rate-limit.md) 제안 |
| U10 | API 타입 생성의 Linux·CI·실제 Docker 이미지 실행 | 타입 생성은 이미지 밖에서 한다 | **해결**(2027-01-01, [CI 기록](#2027-01-01-linuxdocker-통합-실행u10)). 이미지 안의 API 문서 화면은 미검증 |
| U11 | 요청 본문·경로 매개변수가 있는 실제 API의 타입 생성 | 요청 본문의 런타임 검증이 없다. DTO 필드 일부의 누락은 생성 단계가 잡지 못한다 | **해결(2027-01-02).** 본문 검증과 경로 매개변수가 있는 API의 타입 생성을 확인했다([기록](#2027-01-02-운영자-cli와-계정-링크-구현)). DTO 필드 일부의 누락은 생성 단계가 잡지 못한다 |
| U12 | 오류 응답(problem+json)의 타입과 실행 중 응답 검증 없음 | `code`는 `string`이고 web은 응답을 실행 중에 검증하지 않는다 | **일부 해결.** 인증 `code` 목록은 [11](11-identity-design.md#오류)에서 정했다. web의 실행 중 검증은 첫 업무 API에서 결정 |
| U13 | `npm install`이 lockfile의 `chokidar` 항목을 지운다 | 의존성을 바꿀 때 관련 없는 lockfile 변경이 섞일 수 있다 | **일부 확인**([기록](#2027-01-01-의존성-관리-잔여-확인u8u13)). 지워지는 항목은 설치되지 않는 `extraneous` 항목. 다음 의존성 변경의 CI 통과 뒤 종료 |
| U14 | GitHub Pages 실제 화면 | 워크플로와 배포는 성공했고 상태 코드만 확인했다 | **해결**(2027-01-01). 사용자가 공개 화면에서 `/csp-test` 직접 접근·새로고침·"처음으로" 복귀를 확인했다([기록](#2027-01-01-web-csp-공개-환경-확인u15)) |
| U15 | web의 CSP | Pages는 응답 헤더를 설정할 수 없어 meta를 쓴다. 클릭재킹은 막지 못한다 | **해결**(2027-01-01). [로컬 검증](#2027-01-01-web-csp-적용과-로컬-검증u15)과 [공개 환경 확인](#2027-01-01-web-csp-공개-환경-확인u15). meta의 제약과 미검증 브라우저·컴포넌트는 남는다 |
| U16 | Render 배포 동작 | 서비스는 응답한다. `9dc1864`의 자동 배포는 기동 지연으로 취소했고 원인은 미확정이다. `c514c4b`의 자동 배포는 정상 완료했다([관찰](#2026-12-31-운영-절전-복귀와-자동-배포-관찰u20u16)). 그때의 0초 표시 원인, 자원, `checksPass` 세부 동작, Manual Deploy·최초 생성의 검사 확인 여부가 남았다. 콜드 스타트는 복귀 1회만 관찰했다 | 일부 확인(V6). 지연이 다시 생기면 배포 로그의 기동 구간을 본다 |
| U17 | (U9와 중복) | U9와 같은 문제를 따로 등록했다 | U9로 통합 |
| U18 | Pages 배포 실패가 API 배포를 막음 | `checksPass`는 커밋의 검사 하나만 실패해도 배포하지 않는다. 실패 시의 차단은 실제 Render에서 관찰하지 못했다 | **일부 확인**([기록](#2027-01-01-pages-실패와-api-배포-관문u18)). 실패·취소가 처음 생기면 Render 배포 여부와 복구 배포를 확인한다 |
| U19 | Rollback 후 자동 배포 재설정 | Rollback은 자동 배포를 끄고, 계정 전환 전 배포로 되돌리면 root 접속값이 되살아난다(문서 확인) | **절차 문서화, 운영 미검증**([기록](#2027-01-01-render-rollback과-자동-배포-재개u19)). 승인 후 Rollback과 재개를 한 번 실행해 확인 |
| U20 | 실제 절전 복귀 검증 | `c514c4b` 운영에서 안내 뒤 수동 조작 없이 연결됐다([관찰](#2026-12-31-운영-절전-복귀와-자동-배포-관찰u20u16)). 503·429 재시도 경로는 운영에서 발생하지 않아 미검증이며, 앞선 실패의 원인은 미확정이다 | **절전 복귀 검증 성공**(2026-12-31, 1회) |
| U21 | 공개 API의 HSTS | `max-age=31536000`을 운영에서 확인했다(2026-12-31). 429 응답은 운영에서 확인하지 않았다 | **해결** |
| U22 | CORS 정책과 preflight | 허용 메서드·헤더 고정과 차단을 운영에서 확인했다(2026-12-31, Chromium). preflight에 보안 헤더가 없는 것은 본문 없는 204라 그대로 둔다 | **해결**. 계약이 늘면 허용 목록을 고침 |
| U23 | 공개 서비스의 환경 변수에 있던 root 비밀번호 | 유출 정황은 확인한 바 없다. 교체하면 root를 쓰는 곳(회사 PC의 `.env`)을 함께 정리해야 한다 | 사용자 판단 필요 |
| U24 | 쓰지 않는 `erp_app`·`erp_migrate` 계정이 DB에 남음 | 비밀번호는 저장돼 있지 않지만 권한은 그대로다 | 삭제·잠금 여부는 별도 승인 |
| U25 | root 수동 마이그레이션의 실행 방식. Prisma 7.10.1이 접속 문자열을 명령 인자로 넘긴다 | — | **해결(2027-01-01).** [인증 중계](../adr/0012-migration-auth-relay.md)와 [실제 DB `status` 확인](#2027-01-01-실제-tidb의-migrate-status-확인u25). 남은 항목은 U26, U27(U6은 해결)([처리](#2027-01-01-u25-해결-처리와-u6-보류-해제)) |
| U26 | 회사 PC에서 마이그레이션 실행기를 실행한 적이 없다 | 터미널 입력, 프로세스 확인(PowerShell)이 그 환경에서 다르게 동작할 수 있다. 확인에 실패하면 접속을 거부한다 | 환경 호환성 잔여 항목. 회사 PC에서 처음 쓸 때 `status`를 승인받아 확인한다 |
| U27 | Prisma가 접속 문자열을 명령 인자로 넘기는 동작([#30763](https://github.com/prisma/orm/issues/30763))과 인증 중계의 남는 위험 | 같은 사용자·관리자의 코드 실행과 `erp-secrets` 쓰기 권한은 막지 못한다 | 위험을 받아들이고 추적한다. 첫 업무 적용 전에 확인했다(열림). 이후에는 Prisma를 올릴 때 확인하고, 수정되면 중계를 없애는 ADR로 대체한다 |
| U28 | 로그인 제한 방식 | 공개 로그인에 무차별 대입과 비밀번호 해시 부하가 생길 수 있다 | **일부 해결.** 로그인, 비밀번호 변경, 초대 수락에 적용하고 API 재설정 완료 때 해제한다([기록](#2027-01-02-운영자-cli와-계정-링크-구현)). 남음: 재기동하면 실패 기록이 사라지고, CLI 재설정(web 화면이 없는 지금의 경로)은 API의 지연(최대 5분)을 지우지 못한다 |
| U29 | `test:migrate`의 `deploy·status·resolve` 시험이 집 PC에서 120초 제한에 걸린다 | `npm run check`가 한 번에 통과하지 않는다 | **미해결.** 진단 실행은 119.5초에 통과했다([기록](#2027-01-02-운영자-cli와-계정-링크-구현)). 제한시간은 바꾸지 않았다. 같은 날 [다시 실행](#2027-01-02-web-인증-화면과-세션-관리)에서는 53초에 통과해 재현되지 않았다. 소요시간이 달라지는 원인은 확인하지 않았다 |
| U30 | web 첫 스크립트가 768.15KB(gzip 247.86KB)이고 빌드가 500KB 초과를 경고한다 | 첫 화면 전송량과 해석 시간. 렌더링 시간은 측정하지 않았다 | **미해결**(성능 최적화 대상). 경고 기준은 바꾸지 않았다([기록](#2027-01-02-web-인증-화면과-세션-관리)) |

## 3. 검사 구분

| 구분 | 명령 | DB |
| --- | --- | --- |
| 일반 자동 검사 | `npm run check`, `npm run test:e2e` | 접속하지 않음 |
| DB 통합 테스트 | `npm run test:db` (명시 실행) | 공용 TiDB, 테스트 전용 테넌트·식별자 |

V1, V2, V7, V9는 공용 TiDB에서 [09](09-operations.md#6-데이터-격리)의 격리 규칙을 지켜 확인한다. 전체 DB 초기화와 승인 없는 데이터 삭제를 하지 않으며, 테스트는 기존 데이터를 바꾸지 않는다. TiDB 검증은 스키마·잠금 쿼리를 바꾸는 모듈 작업마다 다시 실행한다. MySQL에서의 동작은 검증하지 않는다.

## 4. 문서로 확인한 사실 (실측 아님)

2026-12-30에 공식 문서를 조회한 내용이다.

| 사실 | 출처 |
| --- | --- |
| TiDB FK는 v6.6.0 도입, v8.5.0 GA | [TiDB foreign key](https://docs.pingcap.com/tidb/stable/foreign-key/) |
| CHECK 제약 기본 비활성 | [TiDB constraints](https://docs.pingcap.com/tidb/stable/constraints/) |
| `REPEATABLE READ`는 스냅샷 격리, gap lock 미지원 | [Isolation levels](https://docs.pingcap.com/tidb/stable/transaction-isolation-levels/), [Pessimistic transaction](https://docs.pingcap.com/tidb/stable/pessimistic-transaction/) |
| Starter 연결·트랜잭션 제한 | [Serverless limitations](https://docs.pingcap.com/tidbcloud/serverless-limitations/) |
| 무료 Starter 백업 1일 보관, 새 인스턴스 복원 | [Backup and restore](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/) |
| Render Free 제약 | [Render free](https://render.com/docs/free) |

Prisma 버전별 TiDB 지원(특히 Prisma 7 이상의 드라이버 어댑터 조합)은 공식 근거를 확인하지 못했다.
