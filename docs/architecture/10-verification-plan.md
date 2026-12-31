# 10. 초기 검증 계획

상태: **V1은 확인 완료, V2·V3·V10은 일부 확인, 나머지는 미검증**(2026-12-31 기준). 결과는 실행 일자, 버전, 근거와 함께 이 문서에 기록한다. 실행하지 않은 항목을 통과로 표시하지 않는다.

## 1. 순서

V1·V2·V4는 설계를 바꿀 수 있으므로 업무 모듈 구현 전에 끝낸다.

## 2. 항목

| ID | 주제 | 확인 내용 | 통과 기준 | 실패 시 |
| --- | --- | --- | --- | --- |
| V1 | TiDB 버전·기능 | Starter의 `SELECT VERSION()`, FK 강제 | FK 위반이 거부됨(v8.5.0 이상 기대) | ADR-0002 재검토 |
| V2 | Prisma 호환 | Prisma 메이저 버전과 MySQL 드라이버 어댑터 확정, TLS 접속, 복합 PK·복합 FK(범위 컬럼 공유, 선택 참조), DB를 만들지 않는 `migrate diff`와 `migrate deploy`, `FOR UPDATE` raw 쿼리, 대화형 트랜잭션, `DECIMAL`, 오류 코드 매핑, `uuid(7)` | Starter에서 `test_` 접두어 시험 테이블의 생성·변경·CRUD·롤백이 성공하고 기존 데이터에 변화 없음 | 버전 고정 또는 마이그레이션 SQL 수동 관리 |
| V3 | DB 계정 | 런타임·마이그레이션 계정 분리, 계정명 접두어 규칙, 런타임 DDL 차단, 테이블 단위 권한 | 허용 밖 작업이 모두 거부됨 | 권한 모델 조정 |
| V4 | 인증·쿠키 | Pages ↔ Render 교차 사이트에서 Chrome, Edge, Firefox, Safari(iOS 포함)의 로그인·갱신·로그아웃, `Partitioned` 동작, 회전·재사용 탐지, CSRF 거부 | 지원 브라우저에서 새로고침 후 세션 유지, 공격 시나리오 거부 | 동일 사이트 구성 검토(ADR-0003) |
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

## 2-2. 미해결 사항

| ID | 내용 | 영향 | 상태 |
| --- | --- | --- | --- |
| U1 | 백업 복원 검증. 단일 DB 정책에서 복원 연습 대상이 없다 | 백업으로 복구할 수 있는지 알 수 없다. 데이터를 바꾸는 마이그레이션은 DB 안에 원래 값을 남겨야 한다 | 미해결 |
| U2 | 실행 환경별 세션 정책. 같은 DB를 쓰므로 한 환경의 세션이 다른 환경에도 존재한다 | 로컬에서 발급한 refresh token이 공개 환경에서 통할 수 있다 | 인증 상세 설계에서 확정 |
| U3 | 런타임·마이그레이션 계정 분리 | 앱 코드의 결함이나 SQL 주입이 DB 전체와 계정에 미치는 것을 막는다 | 해결(2026-12-30 검증 PASS) |
| U4 | 계정별 서버 `REQUIRE` 설정, 테이블 단위 권한. 권한 목록과 TLS 1.3 연결은 확인했다 | 서버가 비TLS 접속을 계정 단위로 막는지, 원장 테이블 권한을 더 좁힐 수 있는지 알 수 없다 | 일부 미확인 |
| U5 | 집·회사 간 암호화 파일 공유와 Linux 검증 | 한 PC에서 암호화한 파일을 다른 환경에서 열 수 있는지 확인되지 않았다 | 미해결 |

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
