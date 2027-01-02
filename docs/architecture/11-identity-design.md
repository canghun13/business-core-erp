# 11. 인증(Identity) 상세 설계

상태: **설계 확정(2027-01-02). [구현 순서](#12-구현-순서와-완료-기준) 1단계(DB 없는 공통 기반)를 구현했고, 2단계(스키마)는 [적용하고 확인했다](10-verification-plan.md#2027-01-02-첫-업무-마이그레이션-적용과-검증). 3단계([로그인](10-verification-plan.md#2027-01-02-로그인세션-발급-구현), [갱신·로그아웃·`me`](10-verification-plan.md#2027-01-02-갱신로그아웃me-구현), [운영자 CLI](10-verification-plan.md#2027-01-02-운영자-cli와-계정-링크-구현))와 4단계([web 인증 화면](10-verification-plan.md#2027-01-02-web-인증-화면과-세션-관리))를 구현했고 5·6단계의 일부를 먼저 만들었다.** 원칙은 [04](04-security-and-access.md), 쿠키 방식은 [ADR-0003](../adr/0003-auth-tokens-cross-site.md), 격리는 [03](03-tenancy-and-data.md)을 따른다. 구현하지 않은 동작과 성능 수치는 구현·측정 전이며 [13절](#13-검증-기준)의 시험으로 확인한다. 남은 미확정 사항은 [14절](#14-미확정-사항)에 있다. **설계 확정은 동작 검증이 아니다.**

## 1. 범위와 모듈

| 모듈 | 이번 설계에서 소유하는 것 |
| --- | --- |
| `identity` | 사용자 계정, 비밀번호, 세션, 토큰, 초대, 재설정 |
| `platform` | 플랫폼 관리자와 그 세션, 테넌트 개설·정지 |
| `tenancy` | 테넌트, 멤버십, 기업 |
| `access` | 권한 코드, 역할, 배정, 요청 권한 판정 |
| `audit` | 인증 이벤트, 감사 이력 |
| `idempotency` | 관리 API의 멱등 처리 |

- 의존 방향: `access` → `tenancy` → `audit`. `identity` → `access`, `tenancy`, `audit`. `platform` → `identity`, `tenancy`, `audit`. 역방향 참조는 만들지 않는다.
- 세션 폐기가 따르는 흐름은 상위가 소유한다. 멤버 관리 API는 `identity`, 테넌트 정지는 `platform`이 맡아 `tenancy`와 세션 폐기를 한 트랜잭션에서 호출한다.
- 권한 선언 데코레이터와 요청 주체 타입은 `common`에 둔다. 인증 가드(`identity`)와 권한 가드(`access`)는 앱에서 등록해 `tenancy`가 상위 모듈을 import하지 않게 한다.
- 새 의존성은 없다. JWT(HS256), 비밀번호 해시, 쿠키 처리, 입력 검증은 Node 내장 기능과 저장소 코드로 구현한다.
- 사업장·조직·창고의 테이블과 API는 `tenancy` 후속 작업이다. 그 전에는 `TENANT`·`COMPANY` 범위 배정만 허용하고 다른 범위 유형은 422로 거부한다.

## 2. 계정

### 계정과 직원의 분리

- **사용자 계정**은 로그인 주체이며 전역 데이터다. 한 계정이 여러 테넌트의 **멤버십**을 가질 수 있다.
- **직원 마스터**는 기업의 기준정보이며 후속 설계에서 만든다. 연결은 직원 행의 선택 참조 `(tenant_id, membership_id)` 하나로 한다. `identity`는 직원을 참조하지 않는다. 계정 없는 직원과 직원 아닌 계정(외부 세무사 등)을 모두 허용한다.

### 식별과 고유성

- 로그인 ID는 이메일이며 전역에서 유일하다. 앞뒤 공백 제거, NFC, 소문자 변환 뒤 저장·비교한다. 254자 이하, `@` 하나.
- 이메일 발송 서비스가 없으므로 **이메일은 식별자일 뿐 소유가 확인되지 않은 값**이다. 이메일 일치만으로 권한이나 데이터를 연결하지 않는다.
- 초기 범위에서 이메일 변경은 없다. 계정은 삭제하지 않고 비활성화한다.
- 계정 종류는 `NORMAL`, `DEMO`이며 생성 후 바꾸지 않는다.

### 상태

| 대상 | 상태 | 바꾸는 주체 | 효과 |
| --- | --- | --- | --- |
| 계정 | `ACTIVE`, `DISABLED` | 운영자 CLI만 | 로그인 거부, 모든 세션 폐기 |
| 멤버십 | `ACTIVE`, `DISABLED` | 테넌트 관리자 | 해당 테넌트 접근 즉시 차단, 그 사용자의 모든 세션 폐기(다른 테넌트는 다시 로그인) |
| 테넌트 | `ACTIVE`, `SUSPENDED` | 플랫폼 관리자 | 접근 즉시 차단, `last_tenant_id`가 그 테넌트인 세션 폐기 |

테넌트 관리자는 전역 계정 상태를 바꾸지 못한다. 다른 테넌트의 업무를 막을 수 있기 때문이다. 테넌트에는 `TENANT` 범위 관리자 역할을 가진 활성 멤버가 항상 1명 이상 있어야 한다(마지막 관리자의 비활성화·배정 회수 거부).

## 3. 초대와 비밀번호

### 초대

1. 관리자가 이메일과 부여할 역할·범위를 지정한다. 부여자는 자신의 권한·범위를 넘길 수 없다.
2. 서버는 256bit 난수 토큰을 만들고 SHA-256 해시만 저장한다. 원문 링크는 **이 응답에 한 번만** 담긴다.
3. 관리자가 링크를 직접 전달한다. 링크는 `<web>/invite#token=…`이며 토큰을 fragment에 두어 web 호스트의 요청 로그에 남지 않게 한다.
4. 새 이메일이면 이름과 비밀번호를 정해 계정·멤버십을 만든다. 이미 있는 계정이면 **기존 비밀번호를 확인**한 뒤 멤버십만 추가한다. 초대 링크로 기존 계정의 비밀번호를 바꿀 수 없다.
5. 수락 후에는 로그인 화면으로 보낸다(자동 로그인 없음). 같은 `(tenant, email)`의 대기 초대는 하나다.

최초 플랫폼 관리자는 CLI로만 만든다. 테넌트의 첫 관리자는 플랫폼 관리자가 초대한다.

### 전달 링크의 공통 보장

초대와 재설정 링크에 똑같이 적용한다.

| 항목 | 보장 |
| --- | --- |
| 만료 | 초대 72시간, 재설정 30분. 만료된 대기 초대는 새 초대를 만들 때 취소한다 |
| 일회성 | 사용 처리를 조건부 갱신(미사용·미철회·미만료, 1행)으로 한다. 동시에 두 번 써도 한 번만 성공한다 |
| 철회 | 관리자가 취소할 수 있다. 재발급은 이전 토큰을 철회한다. 대상 멤버십 비활성화, 비밀번호 변경·재설정, 다른 테넌트의 초대 수락은 그 계정의 재설정 링크를 철회한다 |
| 저장 | 토큰 원문은 저장·기록하지 않고 SHA-256 해시만 둔다 |
| 감사 | 발급, 재발급, 철회, 사용을 행위자와 함께 남긴다 |
| 권한 | 발급·철회 때 권한과 범위를 검사하고 **사용 시점에 다시 검사**한다. 발급자가 비활성이거나 권한을 잃었거나, 초대의 부여 범위를 넘거나, 재설정 대상이 조건을 벗어났으면 404 |

### 비밀번호 정책

| 항목 | 값 |
| --- | --- |
| 길이 | 최소 12자(확정), 최대 128자. NFC 정규화 후 계산, 공백 허용 |
| 거부 | 이메일·이름을 포함, 같은 문자 반복, 코드에 둔 흔한 비밀번호 목록 |
| 요구하지 않음 | 문자 종류 조합, 주기 변경, 비밀번호 질문 |

### 변경과 재설정

- **변경**(로그인 상태): 현재 비밀번호 확인 후 저장. 현재 세션은 유지하고 **나머지 세션은 모두 폐기**한다. 현재 비밀번호 확인에도 로그인 제한을 적용한다.
- **재설정 링크**: `<web>/reset-password#token=…`. [공통 보장](#전달-링크의-공통-보장)을 따른다. 사용하면 **모든 세션을 폐기**하고 계정의 로그인 지연을 지운다. 계정당 유효한 링크는 하나다.
- 테넌트 관리자가 링크를 발급할 수 있는 조건(모두 충족):
  1. 대상의 멤버십이 **그 테넌트 하나뿐**이다.
  2. 대상의 권한·범위가 발급자의 범위 안이다.
  3. 대상이 `NORMAL` 계정이다.
- 조건을 벗어나면(여러 테넌트 소속 등) 운영자 CLI로만 발급한다. 한 테넌트의 관리자가 재설정으로 다른 테넌트에 들어가는 것을 막는다.
- 플랫폼 관리자의 재설정은 CLI로만 한다.

### 해시

- `crypto.scrypt`, `N=16384, r=8, p=5`, salt 16바이트, 결과 32바이트. 저장 형식 `scrypt$N=16384,r=8,p=5$<salt>$<hash>`(base64). 비교는 `timingSafeEqual`.
- **이 파라미터는 Render 실제 자원 사용량을 확인하기 전까지 잠정값이다.**
- 저장된 파라미터가 현재보다 낮으면 로그인 성공 때 다시 해시한다.
- 계정이 없거나 비밀번호가 없으면 같은 파라미터의 더미 해시를 계산해 응답 시간을 맞춘다.
- 프로세스당 **동시 1개**, 대기 5개. 넘치면 503 `AUTH_BUSY`와 `Retry-After`. 1회에 약 16MiB를 쓴다.
- 비용 근거: 개발 PC(Ryzen 7 5825U, Node 24.21.0)에서 20회 중앙값 CPU 140ms(2027-01-02). 0.1 CPU에 비례한다고 보면 약 1.4초라는 **추정**이며 Render 실측이 아니다.
- 실측이 [V6](10-verification-plan.md#2-항목)의 로그인 p95 2초를 넘어도 **보안 수준을 임의로 낮추지 않는다.** 측정값과 대안을 보고해 결정한다.

## 4. 세션과 토큰

| | Access token | Refresh token |
| --- | --- | --- |
| 형식 | JWT, HS256 고정, `typ=at+jwt` | 256bit 난수(base64url) |
| 수명 | 10분 | 유휴 1일, 절대 7일 |
| 클라이언트 | 메모리만 | `HttpOnly` 쿠키만 |
| 서버 | 저장 안 함 | SHA-256 해시 |
| claim | `sub`, `sid`, `tid`(없을 수 있음), `aud=erp-api`, `iss=erp:<환경>`, `iat`, `exp` | — |

- 서명 키는 환경 변수 `JWT_SECRET`(32바이트 이상 난수, 환경마다 다름, [생성과 보관](#jwt_secret의-생성과-보관)). 플랫폼 토큰의 키는 이 값에서 HMAC으로 파생하고 `aud=erp-platform`을 쓴다. 헤더의 `alg`를 믿지 않는다.
- `tid`가 없는 토큰은 `/auth/*`에만 쓸 수 있다.
- 계정당 활성 세션은 10개다. 넘으면 가장 오래된 것을 폐기한다.
- 유휴 만료는 갱신할 때만 늘린다. 일반 요청은 세션에 쓰지 않는다(RU).
- 만료·폐기 후 30일이 지난 세션과 그 토큰은 그 사용자가 로그인할 때 묶음 상한을 두고 지운다. 예약 작업은 없다. 살아 있는 세션의 회전된 토큰은 재사용 탐지에 필요하므로 남긴다.

### 갱신(회전)

한 트랜잭션에서 잠금 순서는 **세션 → 토큰**이다.

1. 쿠키 토큰의 해시로 `session_id`를 찾는다. 없으면 401 `SESSION_EXPIRED`.
2. 세션을 `FOR UPDATE`로 잠그고 토큰을 다시 잠금 조회한다.
3. 환경, 폐기·만료, 계정 상태, (요청에 `tenantId`가 있으면) 활성 멤버십을 확인한다. 범위 밖 `tenantId`는 **회전 없이** 404.
4. 토큰이 미회전이면 `rotated_at`을 조건부 갱신(`rotated_at IS NULL`, 1행)하고 새 토큰을 넣는다. 커밋 후에만 새 쿠키를 보낸다.
5. 이미 회전됐고 10초 이내면 401 `REFRESH_CONFLICT`. 쿠키를 지우지 않는다.
6. 10초를 넘겼으면 세션을 폐기(`REUSE_DETECTED`)하고 이벤트를 기록한다. 이 변경은 **커밋한 뒤** 401을 돌려준다.

### 클라이언트

- 앱 시작: [절전 해제 대기](09-operations.md#절전-해제-중의-web-연결) 후 갱신 1회.
- 갱신은 `navigator.locks`로 origin 안에서 직렬화한다. 각 탭은 자기 access token을 받으므로 차례로 회전한다.
- 타이머로 갱신하지 않는다. 요청 직전에 남은 시간이 30초 이하이거나 401 `TOKEN_EXPIRED`일 때 갱신하고 원 요청을 **한 번만** 다시 보낸다(401은 처리되지 않은 요청이다).
- `REFRESH_CONFLICT`는 잠시 뒤 1회 재시도한다.
- 갱신 중 네트워크 오류·429·503은 로그아웃으로 처리하지 않는다. 화면을 유지하고 다시 시도하게 한다.
- 로그아웃하면 `BroadcastChannel`로 "로그아웃" 사실만 알린다. 토큰은 탭 사이에 보내지 않는다.

### 예외와 한계

| 상황 | 결과 |
| --- | --- |
| 서버는 회전했는데 응답이 유실 | 10초 안 재시도는 충돌, 이후에는 재사용으로 보고 세션 폐기. 다시 로그인한다(보안 우선) |
| 탈취한 refresh token을 먼저 사용 | 정상 사용자의 다음 갱신이 재사용으로 탐지돼 세션 폐기 |
| 탈취 후 사용자가 다시 접속하지 않음 | 유휴·절대 만료까지 유효. 세션 목록에서 폐기할 수 있다 |
| 탈취한 access token | 세션이 폐기되면 다음 요청부터 거부. 아니면 최대 10분 |
| 열린 화면의 XSS | 토큰 원문 저장은 없지만 그 화면에서의 악용은 막지 못한다 |

## 5. 쿠키, CSRF, 실행 환경(U2)

### 환경 구속

- `AUTH_ENVIRONMENT`(예: `public`, `home`, `office`)를 실행 환경마다 **서로 다르게** 정한다. 테스트는 `test-<실행 ID>`.
- 세션에 발급 환경을 저장하고, **갱신과 모든 인증 요청**에서 현재 환경과 같은지 확인한다. 다르면 401. `JWT_SECRET`과 `iss`도 환경마다 다르다.
- `JWT_SECRET`과 `AUTH_ENVIRONMENT`가 없으면 인증 API는 꺼진다(404). 둘 중 하나만 있거나 형식이 틀리면 기동에 실패한다. 공개 환경의 추가 조건은 [공개 로그인 차단](#공개-로그인-차단u9)을 따른다.

### JWT_SECRET의 생성과 보관

로그인 구현 때(2027-01-02) 방법을 정하고 `home` 값을 만들었다. `office`, `public`은 아직 없다.

- 환경(`home`, `office`, `public`)마다 따로 난수로 만들고, 환경별 SOPS+age 암호화 파일로 `erp-secrets`에 둔다.
- [auth-secret.mjs](../../scripts/auth-secret.mjs)가 48바이트 난수를 만들어 `<환경>.env`(`JWT_SECRET`, `AUTH_ENVIRONMENT`)로 저장한다. 평문은 SOPS의 표준 입력으로만 전달하므로 화면·명령 인자·로그·평문 파일에 남지 않는다. 파일이 이미 있으면 거부하고 교체하지 않는다.
- 실행할 때는 `sops exec-env`로 주입한다([실행 방법](09-operations.md#인증-키-만들기와-실행)). 손으로 옮기거나 메시지로 전달하지 않는다.
- Render에는 `public` 값만 환경 변수로 둔다. [기존 클립보드 절차](09-operations.md#render에-접속값-넣기)로 한 번 넣고 비운다. **U9 해결 전에는 넣지 않는다.**
- 자동 테스트는 실행마다 메모리에서 임시 키를 만들며 저장하지 않는다.
- 교체하면 기존 access token이 무효가 되고 web은 갱신으로 새 토큰을 받는다.

### 환경별 쿠키

| 환경 | 이름 | 속성 |
| --- | --- | --- |
| 공개(Pages ↔ Render, 교차 사이트) | `__Secure-erp_rt` | `Secure; HttpOnly; SameSite=None; Partitioned; Path=/api/v1/auth` |
| 로컬(`http://localhost`, 같은 site) | `erp_rt` | `HttpOnly; SameSite=Strict; Path=/api/v1/auth` |
| 독립 배포(같은 site, HTTPS) | `__Secure-erp_rt` | `Secure; HttpOnly; SameSite=Strict; Path=/api/v1/auth` |

- 설정은 `AUTH_COOKIE_MODE=cross-site | same-site`다. `Secure`는 `cross-site`이거나 허용 origin이 모두 `https`일 때 붙인다. `NODE_ENV=production`에서 `Secure`가 아니면 기동에 실패한다.
- `Max-Age`는 세션 절대 만료까지 남은 시간. 플랫폼 쿠키는 이름 `erp_platform_rt`(`Secure`이면 같은 규칙으로 `__Secure-erp_platform_rt`), `Path=/api/v1/platform/auth`다.

### CSRF와 Origin

- `/auth/*`, `/platform/auth/*`의 모든 `POST`는 `Origin`이 `CORS_ORIGINS`와 정확히 일치하고 `X-Requested-With: erp-web`이어야 한다. 쿠키·본문을 읽기 전에 403으로 거부한다.
- 그 밖의 API는 `Authorization: Bearer`만 인정한다.

### 쿠키를 보내지 않는 브라우저

- 로그인은 되지만 세션을 갱신할 수 없어 **access token이 끝나는 10분 뒤 다시 로그인**해야 한다. 새로고침해도 로그아웃된다.
- web은 로그인 직후 갱신을 한 번 실행해 확인하고, 401이면 이 제약과 쿠키 설정 안내를 표시한다.
- refresh token의 web storage 저장이나 access token 수명 연장은 하지 않는다.
- 확인된 환경은 PC Chrome·Edge, Android Chrome(기본 설정)이다([V4](10-verification-plan.md#2027-01-02-v4-범위와-완료-기준-재정리)). 그 밖은 지원 여부 미확인이다.

## 6. 권한과 접근 범위

### 매 요청 검증

1. JWT 서명·`aud`·`iss`·`exp` 확인.
2. 세션(폐기·만료·환경)과 계정 상태(`identity`), 멤버십·테넌트 상태(`tenancy`)를 각 모듈의 서비스로 확인.
3. 배정과 역할 권한(`access`)을 조회해 유효 권한·범위를 계산. 조회 수와 RU는 구현 때 측정한다.
4. 엔드포인트의 선언과 비교. 경로의 `companyId`가 범위 밖이면 404, 범위 안에서 행위 권한이 없으면 403.
5. `TenantScope`를 만들어 서비스에 넘긴다. 요청 본문의 범위 값은 쓰지 않는다.

- 모든 핸들러는 `@Public()`, `@Authenticated()`, `@RequirePermission('…')` 중 하나를 선언한다. 선언이 없으면 거부하며, 선언 누락은 테스트가 전수 확인한다.
- 권한·배정 변경은 **다음 요청부터** 적용되고 세션은 폐기하지 않는다. 캐시를 두지 않는다.

### 권한과 기본 역할

| 권한 | 내용 |
| --- | --- |
| `identity.member:read` / `invite` / `deactivate` / `reset-password` | 멤버 조회, 초대, 활성·비활성, 재설정 링크 |
| `access.role:read` / `manage` / `assign` | 역할 조회, 생성·수정, 배정·회수 |
| `tenancy.company:read` / `manage` | 기업 조회, 생성·수정 |
| `tenancy.setting:manage` | 테넌트 보안 설정 |

- 기본 역할 템플릿: 테넌트 관리자(위 전부), 기업 관리자(`member:read`, `member:invite`, `role:read`, `role:assign`, `company:read`), 사용자(`company:read`). 업무 권한은 각 모듈 설계에서 더한다. 소규모 기업은 템플릿만으로 쓸 수 있다.
- 플랫폼 관리자는 테넌트 권한을 갖지 않는다. 테넌트 API는 `erp-platform` 토큰을, 플랫폼 API는 `erp-api` 토큰을 거부한다.

### 범위 전환

- **테넌트**: 로그인 응답의 멤버십에서 고른다. 전환은 `POST /auth/refresh`에 `tenantId`를 보내 새 access token을 받는다. 탭마다 다른 테넌트를 열 수 있다. 전환하면 web의 조회 캐시를 비운다.
- **기업·사업장**: 토큰을 바꾸지 않는다. 경로의 `companyId`와 조회 조건으로 전달하고 서버가 매번 범위를 검사한다.

### 테넌트 보안 설정

설정하지 않으면 기본값이며 행이 없어도 동작한다. **강화 방향으로만** 바꿀 수 있다.

| 설정 | 기본 | 허용 |
| --- | --- | --- |
| 세션 유휴 만료 | 1일 | 30분~1일 |
| 비밀번호 최소 길이 | 12 | 12~64 |

- 여러 테넌트에 속하면 가장 엄격한 값을 적용한다. 비밀번호 길이는 다음 설정·변경부터 적용한다.
- CSRF, 회전·재사용 탐지, 격리, 권한 검사, 로그인 제한, 해시 파라미터는 설정 대상이 아니다.

## 7. 시연 계정

비밀번호 없는 시연 로그인 버튼을 허용한다. 일반 계정의 인증을 우회하는 경로가 되지 않게 아래를 모두 지킨다.

### 전용 대상과 우회 차단

- `DEMO_LOGIN_ENABLED=true`일 때만 `POST /auth/demo-login`이 있다(기본 `false`, 404).
- 요청에 **본문과 식별자가 없다.** 서버가 `DEMO` 계정 하나와 그 `DEMO` 테넌트 멤버십을 스스로 고른다. 어떤 입력으로도 다른 계정·테넌트를 지정할 수 없다.
- `DEMO` 계정은 `DEMO` 테넌트에만, `DEMO` 테넌트에는 `DEMO` 계정만 속한다. 세션 발급과 **매 요청**에서 계정 종류와 테넌트 유형이 일치하는지 확인하고 다르면 거부한다.
- `DEMO` 계정은 비밀번호 해시가 없고 일반 로그인, 초대, 재설정, 비밀번호 변경의 대상이 될 수 없다. `NORMAL` 계정은 시연 로그인으로 세션을 만들 수 없다.
- 시연 계정·테넌트는 운영자 CLI로만 만든다. 플랫폼 관리자 권한은 가질 수 없다.

### 권한과 한도

| 항목 | 정책 |
| --- | --- |
| 권한 | 배정 권한과 코드의 시연 허용 목록의 **교집합**. 이 설계 범위에서는 읽기만 |
| 금지 | 초대, 비밀번호 요청, 역할·설정·기업 변경, 세션 목록·폐기 |
| 세션 | 유휴 30분, 절대 2시간, 세션당 회전 30회. 활성 50개를 넘으면 가장 오래된 것 폐기. 로그아웃은 자기 세션만 |
| 발급 요청 | [비밀번호·토큰 확인 묶음](#요청-묶음) 안에서 시연 세션 시간당 60개(프로세스 메모리) |
| API 요청 | 모든 방문자가 같은 `sub`를 쓰므로 합쳐서 분 120회 |
| 데이터 | 업무 데이터 생성 없음. 세션·토큰은 시연 발급 때 만료·폐기된 시연 행을 묶음 상한을 두고 바로 지운다(30일 보관 제외). 시연 로그인은 `auth_event`에 쓰지 않는다 |

- 이후 모듈이 시연 쓰기를 허용하려면 허용 동작과 **행 수 상한**을 그 모듈 설계에서 정한다. 정하지 않으면 거부한다.
- 남는 위험: 방문자가 발급 한도를 채우면 그 시간 동안 다른 방문자가 시연에 들어오지 못할 수 있다. 일반 계정에는 영향이 없도록 발급 한도는 시연만 센다.
- 공개 환경의 시연 로그인도 로그인이므로 [U9 차단](#공개-로그인-차단u9) 대상이다.

## 8. 요청 제한과 로그인 방어

### 계정 단위(U28)

- 키는 정규화한 이메일의 해시다. **계정이 없어도 똑같이** 적용해 존재 여부가 드러나지 않게 한다.
- 연속 실패 4회까지는 지연이 없고, 5회부터 다음 시도까지 30초, 60초, 2분, 5분(상한). 지연 중의 시도는 비밀번호를 확인하지 않고 429와 `Retry-After`로 거절하며 횟수에 넣지 않는다.
- 성공, 재설정 완료, 24시간 무실패면 지운다. 영구 잠금은 없다.
- 계정당 분 5회 상한을 함께 둔다.
- 저장은 프로세스 메모리(최대 10,000개, 지연 중이 아닌 오래된 항목부터 버림)다. DB 쓰기를 만들지 않는다. 재기동하면 초기화된다. 인스턴스가 여러 개가 되면 다시 정한다.
- 남는 위험: 남의 이메일로 계속 실패시켜 그 계정의 **새 로그인**을 방해할 수 있다(최대 5분 지연의 반복). 기존 세션은 영향이 없고 재설정 링크가 지연을 지운다.

### 요청 묶음

현재는 모든 요청이 하나의 IP 키를 쓰고 Render에서는 모든 사용자가 분 30회를 함께 쓴다([U9](10-verification-plan.md#2-2-미해결-사항)). 인증과 함께 아래처럼 나눈다. IP 전달 헤더는 읽지 않는다.

| 묶음 | 키 | 분당 |
| --- | --- | --- |
| 서명이 유효한 access token이 있는 요청 | `sub` | 120 |
| `/auth/refresh`, `/auth/logout` | 접속 주소 | 120 |
| 비밀번호·토큰 확인(`login`, 초대, 재설정, `demo-login`, 플랫폼 로그인) | 접속 주소 | 20 |
| 그 밖의 익명 요청 | 접속 주소 | 30(현재 값) |
| `GET`·`HEAD /health/live` | — | 제외 |

- **경로를 먼저 본다.** 갱신·로그아웃·비밀번호·토큰 확인 경로는 access token이 있어도 그 경로의 묶음으로 센다. 그 밖의 요청만 `sub` 묶음을 쓴다.
- 서명 확인은 DB를 조회하지 않는다. 서명이 틀린 토큰은 익명으로 센다.
- 이것으로 로그인한 사용자끼리의 한도 공유와 임의 경로 공격이 로그인을 막는 문제는 사라진다.
- **남는 문제(U9):** Render에서는 접속 주소가 모두 같아, 공격자가 로그인·갱신 묶음을 채우면 다른 사람의 로그인과 갱신이 429가 된다. 세션은 폐기되지 않고 다음 창에 성공한다. 해결 조건은 [12절](#12-구현-순서와-완료-기준)의 공개 조건이다.

## 9. 감사와 민감정보

| 기록 | 이벤트 |
| --- | --- |
| `auth_event`(전역) | 로그인 성공, 로그인 지연 시작, 로그아웃, 세션 폐기(사유), 재사용 탐지, 비밀번호 변경, 재설정 링크 발급·사용 |
| `audit_log`(테넌트) | 초대 생성·수락·취소, 멤버십 상태, 역할·배정 변경, 설정 변경, 테넌트 개설·정지 |

- 업무 변경과 같은 트랜잭션에 기록한다. **개별 로그인 실패는 DB에 쓰지 않는다**(공격이 RU와 저장 용량을 쓰지 않게 한다).
- 기록하지 않는 값: 비밀번호, 해시, access·refresh·초대·재설정 토큰과 링크, 쿠키, `Authorization`, 접속 문자열, 요청 본문. IP는 신뢰할 수 없어 저장하지 않는다. 로그의 이메일은 가린다.
- 조회 권한과 화면은 `audit` 모듈 설계에서 정한다.

## 10. 데이터 모델

모든 ID는 UUIDv7 `CHAR(36)`, `utf8mb4_bin`. 해시는 hex `CHAR(64)`. 시각은 UTC `DATETIME(3)`. 참조 동작은 `RESTRICT`. 전역 테이블에는 범위 컬럼이 없고, 테넌트 테이블의 PK·FK·UNIQUE는 `tenant_id`로 시작한다.

| 테이블 | 키 | 주요 컬럼 | 제약·인덱스 |
| --- | --- | --- | --- |
| `app_user` | `id` | `email`, `display_name`, `password_hash`(NULL 가능), `kind`, `status`, `password_changed_at`, `version` | UQ `email` |
| `auth_session` | `id` | `user_id`, `environment`, `last_tenant_id`(NULL), `user_agent`(255), `idle_expires_at`, `absolute_expires_at`, `last_refreshed_at`, `revoked_at`, `revoke_reason` | FK user, tenant. IDX `(user_id, revoked_at, created_at)` |
| `auth_refresh_token` | `(session_id, id)` | `token_hash`, `rotated_at` | FK session. UQ `token_hash` |
| `password_reset_token` | `id` | `user_id`, `active_user_id`(유효한 동안만 값), `token_hash`, `issued_by`(NULL=CLI), `issued_tenant_id`(NULL), `expires_at`, `used_at`, `revoked_at` | FK user. UQ `token_hash`, `active_user_id`. IDX `user_id` |
| `platform_admin` | `id` | `email`, `password_hash`, `status` | UQ `email` |
| `platform_session`, `platform_refresh_token` | 사용자 세션과 같은 구조 | | |
| `auth_event` | `id` | `occurred_at`, `type`, `user_id`, `tenant_id`, `session_id`, `environment`, `trace_id`, `detail`(JSON) | FK 없음(추가 전용). IDX `(user_id, occurred_at)` |
| `tenant` | `id` | `code`, `name`, `type`(`NORMAL`,`DEMO`,`TEST`, 불변), `status`, `session_idle_minutes`(NULL), `password_min_length`(NULL), `version` | UQ `code` |
| `membership` | `(tenant_id, id)` | `user_id`, `status`, `version` | UQ `(tenant_id, user_id)`. IDX `user_id` |
| `company` | `(tenant_id, id)` | `code`, `name`, `status`, `version` | UQ `(tenant_id, code)` |
| `role` | `(tenant_id, id)` | `code`, `name`, `template`(NULL), `version` | UQ `(tenant_id, code)` |
| `role_permission` | `(tenant_id, role_id, permission_code)` | — | FK role |
| `role_assignment` | `(tenant_id, id)` | `membership_id`, `role_id`, `scope_type`, `company_id`(NULL), `scope_key` | FK membership, role, company(모두 `tenant_id` 포함). UQ `(tenant_id, membership_id, role_id, scope_key)` |
| `user_invitation` | `(tenant_id, id)` | `email`, `pending_email`(대기 중에만 값), `token_hash`, `grants`(JSON), `status`, `expires_at`, `invited_by`(멤버), `invited_by_platform_admin_id`(플랫폼 관리자), `accepted_user_id` | UQ `token_hash`, `(tenant_id, pending_email)`. FK membership, platform_admin, user |
| `audit_log` | `(tenant_id, id)` | `company_id`(NULL), `actor_id`, `action`, `target_type`, `target_id`, `changes`(JSON), `reason`, `trace_id`, `occurred_at` | FK tenant, company. IDX `(tenant_id, occurred_at, id)`, `(tenant_id, company_id)` |
| `idempotency_record` | `(tenant_id, user_id, idempotency_key)` | `request_hash`, `resource_id`, `status_code`, `created_at` | FK membership `(tenant_id, user_id)` |
| `platform_idempotency_record` | `(platform_admin_id, idempotency_key)` | 위와 같음 | FK `platform_admin` |

- `role_assignment.scope_key`는 `TENANT` 또는 `COMPANY:<id>`다. `scope_type`과 `company_id`의 일치는 애플리케이션이 검사한다. 사업장·조직·창고 범위를 추가할 때 참조 컬럼과 복합 FK를 확장한다.
- `permission_code`는 코드 상수이며 테이블을 두지 않는다.
- 초대의 발급자는 `invited_by`와 `invited_by_platform_admin_id` 중 정확히 하나다. 테넌트의 첫 관리자 초대는 발급자가 멤버가 아니라서 두 번째 열이 필요하다(스키마 작성 때 추가).
- 공통 열은 [03](03-tenancy-and-data.md#5-공통-컬럼)을 따른다. `tenant`, `membership`, `company`, `role`은 `version`과 생성·수정 정보, `role_assignment`는 생성 정보만 둔다. 역할 회수는 행 삭제이고 이력은 `audit_log`에 남긴다.
- DB가 검사하지 않아 애플리케이션이 검사할 것: `scope_type`·`company_id`·`scope_key`의 일치, 초대 발급자 하나, `grants` 안의 역할·기업 ID, `auth_session.last_tenant_id`의 멤버십, `password_reset_token`의 `active_user_id`·`issued_by`·`issued_tenant_id`.
- 개별 로그인 실패 기록 테이블은 없다([9절](#9-감사와-민감정보)). `auth_event`에는 로그인 지연 시작만 남긴다.
- 플랫폼 관리자는 `app_user`와 FK 관계가 없다.

### 트랜잭션

| 작업 | 잠금 | 함께 커밋 |
| --- | --- | --- |
| 로그인 | `app_user`(세션 수 제한) | 세션, 토큰, 오래된 세션 폐기, 이벤트 |
| 갱신 | 세션 → 토큰 | [4절](#갱신회전) |
| 비밀번호 변경·재설정 | `app_user` → 재설정 토큰 → 세션 | 해시, 토큰 사용, 세션 폐기, 이벤트 |
| 초대 수락 | 초대 → `app_user` | 계정, 멤버십, 배정, 초대 상태, 감사 |
| 멤버십·배정 변경 | `tenant`(마지막 관리자 보호) → 멤버십 | 상태·배정, 세션 폐기, 감사 |

- 교착(1213)은 트랜잭션 전체를 최대 3회 다시 실행한다. 해시 계산은 트랜잭션 **밖**에서 하고, 트랜잭션 안에서 해시가 그사이 바뀌지 않았는지 확인한다.
- `FOR UPDATE`는 바인딩한 raw SQL로 작성한다.

## 11. API 계약

경로는 `/api/v1`을 생략한다. 메서드는 `GET`, `POST`만 쓴다(CORS 허용 목록 유지). 입력은 선언하지 않은 필드를 거부하고, `/auth/*` 본문은 4KB, `Content-Type: application/json`만 받는다.

### 인증

| 요청 | 인증 | 본문 | 성공 |
| --- | --- | --- | --- |
| `POST /auth/login` | 공개+CSRF | `email`, `password` | 200 `Session` + 쿠키 |
| `POST /auth/demo-login` | 공개+CSRF | — | 200 `Session` + 쿠키 |
| `POST /auth/refresh` | 쿠키+CSRF | `tenantId?` | 200 `Session` + 새 쿠키 |
| `POST /auth/logout` | 쿠키+CSRF | — | 204, 쿠키 삭제(세션이 없어도 204) |
| `GET /auth/me` | Bearer | — | 사용자, 테넌트, 접근 가능 기업, 범위별 권한 |
| `GET /auth/sessions` | Bearer | — | 활성 세션(최대 10개, 현재 표시) |
| `POST /auth/sessions/{id}/revoke`, `/revoke-others` | Bearer | — | 204. 남의 세션은 404 |
| `POST /auth/password/change` | Bearer+CSRF | `currentPassword`, `newPassword` | 204 |
| `POST /auth/invitations/inspect` | 공개+CSRF | `token` | `tenantName`, `email`, `accountExists` |
| `POST /auth/invitations/accept` | 공개+CSRF | `token`, `password`, `displayName?` | 204 |
| `POST /auth/password-reset/complete` | 공개+CSRF | `token`, `newPassword` | 204 |

`Session` = `{ accessToken, expiresIn, user: { id, displayName, kind }, tenantId | null, memberships: [{ tenantId, tenantName }] }`. 활성 멤버십이 하나면 그 테넌트, 여럿이면 마지막 테넌트, 없으면 `null`이다. 멤버십이 하나도 없으면 비밀번호 확인 **후** 403 `NO_ACTIVE_MEMBERSHIP`.

`accountExists`는 그 이메일로 받은 링크를 가진 사람에게만 보인다. 초대한 관리자가 다른 테넌트의 가입 여부를 알 수 있는 남는 위험이 있다.

### 관리

| 요청 | 권한 |
| --- | --- |
| `GET /tenant/members` | `identity.member:read` |
| `POST /tenant/invitations`, `/{id}/revoke`, `/{id}/reissue` | `identity.member:invite` |
| `GET /tenant/invitations` | `identity.member:read` |
| `POST /tenant/members/{id}/activate`, `/deactivate` | `identity.member:deactivate` |
| `POST /tenant/members/{id}/password-reset`, `/password-reset/revoke` | `identity.member:reset-password` |
| `GET /tenant/roles`, `POST /tenant/roles`, `/{id}/update` | `access.role:read`, `manage` |
| `GET·POST /tenant/members/{id}/role-assignments`, `POST /tenant/role-assignments/{id}/revoke` | `access.role:read`, `assign` |
| `GET /tenant/companies`, `POST /tenant/companies`, `/{id}/update` | `tenancy.company:read`, `manage` |
| `GET /tenant/settings`, `POST /tenant/settings/update` | `tenancy.setting:manage` |
| `POST /platform/auth/{login,refresh,logout}` | 플랫폼(쿠키+CSRF) |
| `GET /platform/tenants`, `POST /platform/tenants`, `/{id}/suspend`, `/resume`, `/{id}/admin-invitations` | 플랫폼 Bearer |

- 목록은 [02](02-api-contract.md#3-목록-조회)의 상한, 수정은 `version`을 따른다.
- 초대·역할·기업·테넌트 생성은 `Idempotency-Key`가 필수다. 초대 응답의 링크는 **저장하지 않고** 자원 ID만 저장한다. 같은 키의 재요청은 링크 없이 결과를 돌려주며, 링크를 잃었으면 재발급한다.

### 로그인·갱신·비밀번호 요청의 멱등 예외

`/auth/*`, `/platform/auth/*`와 재설정 링크 발급·철회는 `Idempotency-Key`를 요구하지 않는다. 토큰·링크가 담긴 응답을 **어디에도 저장하지 않는다.** 대신 무결성을 아래처럼 보장한다.

| 요청 | 중복·동시 요청 | 보장 수단 |
| --- | --- | --- |
| 로그인, 시연 로그인 | 세션이 하나 더 생김 | 세션 수 상한, 요청 제한, `app_user` 잠금 |
| 갱신 | 하나만 성공, 나머지는 `REFRESH_CONFLICT` 또는 재사용 | 세션·토큰 잠금, 조건부 회전, `token_hash` UNIQUE |
| 로그아웃, 세션 폐기 | 결과 같음(204) | 폐기는 미폐기 행만 갱신 |
| 비밀번호 변경 | 한쪽은 `CURRENT_PASSWORD_MISMATCH` | 트랜잭션 안에서 이전 해시 확인 |
| 초대 수락, 재설정 완료 | 한 번만 성공, 나머지 404 | 일회용 조건부 소비, `email`·멤버십 UNIQUE |
| 재설정 링크 발급 | 마지막 링크만 유효 | `app_user` 잠금, `active_user_id` UNIQUE |

- 응답을 잃은 초대 수락·재설정·변경을 다시 보내면 404 또는 `CURRENT_PASSWORD_MISMATCH`다. web은 새 비밀번호로 로그인해 보라고 안내한다.

### 오류

| 상태 | `code` | 상황 |
| --- | --- | --- |
| 400 | `VALIDATION_FAILED` | 형식, 알 수 없는 필드 |
| 401 | `INVALID_CREDENTIALS` | 없는 계정, 틀린 비밀번호, 비활성 계정(구분 없음) |
| 401 | `UNAUTHENTICATED`, `TOKEN_EXPIRED` | Bearer 없음·위조, 만료 |
| 401 | `SESSION_EXPIRED` | 갱신 불가(없음, 만료, 폐기, 재사용, 다른 환경): 쿠키 삭제. 같은 세션의 Bearer 요청: 쿠키는 건드리지 않음 |
| 401 | `REFRESH_CONFLICT` | 10초 이내 중복 갱신. 쿠키 유지 |
| 403 | `CSRF_REJECTED`, `FORBIDDEN`, `NO_ACTIVE_MEMBERSHIP`, `DEMO_RESTRICTED` | |
| 404 | `NOT_FOUND` | 범위 밖 자원, 무효·만료·사용한 초대·재설정 토큰 |
| 409 | `VERSION_CONFLICT`, `LAST_ADMIN`, `INVITATION_PENDING`, `ALREADY_MEMBER` | |
| 422 | `PASSWORD_POLICY`, `CURRENT_PASSWORD_MISMATCH`, `GRANT_EXCEEDS_ACTOR`, `RESET_NOT_ALLOWED`, `SCOPE_NOT_SUPPORTED` | |
| 429 | `LOGIN_THROTTLED`, `TOO_MANY_REQUESTS` | `Retry-After` |
| 503 | `AUTH_BUSY`, `DATABASE_UNAVAILABLE` | |

### 입력 검증

의존성 없이 DTO마다 필드 규칙(타입, 필수, 길이, 형식)을 선언하고 공통 파이프가 검사한다. 선언하지 않은 필드, 배열·객체로 바꿔 보낸 문자열을 거부한다. `errors[].field`에 요청의 임의 키를 넣지 않는다.

### 화면

| 경로 | 내용 |
| --- | --- |
| `/login` | 이메일·비밀번호, 시연 버튼(켜진 경우). 서버 절전 해제 안내. 실패 문구는 하나 |
| `/invite`, `/reset-password` | fragment의 토큰을 읽고 즉시 주소에서 지운다 |
| `/select-tenant` | 테넌트가 여럿이고 마지막 선택이 없을 때 |
| `/account` | 비밀번호 변경, 세션 목록 |
| `/settings/members`, `/settings/roles`, `/settings/companies`, `/settings/security` | 권한이 있는 메뉴만 |
| `/platform/*` | 별도 로그인·레이아웃 |

- 보호 화면은 세션 확인이 끝나기 전에 내용을 그리지 않는다. 로그인 뒤 이동 경로는 **앱 내부 상대 경로만** 허용한다.
- 휴대폰 너비에서 가로 넘침 없이 쓰고, `autocomplete`(`username`, `current-password`, `new-password`), 붙여넣기 허용, 비밀번호 보기 버튼, 링크 복사 버튼을 둔다.
- Ant Design `Form`은 스크립트로 제출한다(CSP `form-action 'none'`).

### 환경 변수

| 변수 | 비고 |
| --- | --- |
| `JWT_SECRET` | 비밀값. 환경마다 생성 |
| `AUTH_ENVIRONMENT` | 환경마다 고유 |
| `AUTH_COOKIE_MODE` | `cross-site`(Render), `same-site`(기본) |
| `DEMO_LOGIN_ENABLED` | 기본 `false` |
| `CLIENT_IP_SOURCE` | `direct`, `proxy`(`TRUST_PROXY` 필요), `header`(ADR-0015). `production`에서 없으면 인증이 꺼진다 |

## 12. 구현 순서와 완료 기준

각 단계는 `npm run check` 통과가 공통 조건이다. DB 적용·`test:db`·외부 설정 변경은 사전 확인 후 한다.

| 순서 | 작업 | 완료 기준 |
| --- | --- | --- |
| 1 | 공통 기반: 설정, 검증 파이프, 해시, JWT, 쿠키, CSRF 검사, 요청 묶음 | DB 없는 단위·HTTP 테스트 통과. 설정이 없으면 인증 API가 404 |
| 2 | 스키마와 첫 업무 마이그레이션(10절) | SQL 검토(`utf8mb4_bin`, `RESTRICT`), 승인, 적용 전 백업, `deploy` 뒤 `status` 확인. 교차 테넌트 참조가 DB에서 거부됨 |
| 3 | 로그인·갱신·로그아웃·`me`, 세션, 로그인 제한, 이벤트, 운영자 CLI(플랫폼 관리자, 계정 비활성화, 재설정 링크, 테스트·시연 테넌트) | TiDB 통합: 회전, 동시 갱신, 재사용 폐기, 환경 구속, 철회 |
| 4 | web 로그인, 세션 복원, 보호 경로, 로그아웃 | Playwright PC·모바일 통과, CSP 위반 0 |
| 5 | 권한 가드(기본 거부), 역할·배정, 기업 | 선언 없는 핸들러 0, 교차 테넌트·기업 404, 범위 초과 부여 거부 |
| 6 | 초대, 비밀번호 변경·재설정, 세션 화면, 멤버 관리, 테넌트 설정, 멱등 | 통합·E2E, 마지막 관리자 보호 동시성 |
| 7 | 플랫폼 관리, 시연 로그인 | 토큰 audience 교차 거부, 시연 금지 동작 전수 거부 |
| 8 | 공개 환경 사용 | **U9 해결**, `public` 키 등록, [V4 후속 확인](10-verification-plan.md#2027-01-02-v4-범위와-완료-기준-재정리), V6 실측 |

### 1단계 구현 상태(2027-01-02)

[common/auth](../../apps/api/src/common/auth)와 [validation.ts](../../apps/api/src/common/validation.ts)를 구현하고 DB 없는 시험으로 확인했다([기록](10-verification-plan.md#2027-01-02-인증-공통-기반-구현db-접속-없음)). 이 절은 1단계 시점의 기록이며 이후 변경은 [아래](#3단계-중-로그인세션-발급2027-01-02)에 있다.

| 항목 | 상태 |
| --- | --- |
| 설정, 공개 로그인 차단, 인증 경로의 404·CSRF·415·4KB, 요청 묶음 | 구현하고 앱에 연결. HTTP 동작은 시험용 핸들러로 확인 |
| access token, 비밀번호 정책·해시, 쿠키, 계정 지연(U28), 입력 검증 파이프 | 구현하고 단위 시험. **호출하는 API가 없다** |
| 세션의 환경 저장·확인, 회전·재사용 탐지, 권한 선언, 감사, 멱등 | 미구현(2단계 이후) |

설계에 없어 구현에서 정한 것:

- `JWT_SECRET`은 32바이트 이상의 base64 또는 base64url 문자열이다. `AUTH_ENVIRONMENT`는 소문자·숫자·`-` 32자 이하다.
- `CLIENT_IP_SOURCE=direct`와 `TRUST_PROXY`를 함께 쓰거나, 인증이 켜졌는데 `CORS_ORIGINS`가 비면 기동에 실패한다.
- `header`는 ADR-0015 승인 전이라 항상 기동에 실패한다.
- 비밀번호의 식별자 포함 검사는 3자 이상인 이메일·이름 부분에 적용한다. 최대 길이는 128자다.
- 3단계에서 비밀번호 해시 실행기는 앱에서 **하나만** 만들어 공유한다(동시 실행 1은 실행기 단위다).

### 3단계 중 로그인·세션 발급(2027-01-02)

`POST /auth/login`을 구현하고 단위·HTTP 시험과 TiDB 통합 시험으로 확인했다([기록](10-verification-plan.md#2027-01-02-로그인세션-발급-구현)). **갱신, 로그아웃, `me`, 운영자 CLI는 미구현**이라 계정을 만드는 정식 경로가 없고 3단계는 끝나지 않았다.

| 위치 | 내용 |
| --- | --- |
| [identity](../../apps/api/src/identity) | 로그인 API, 세션 수 제한, 세션·토큰 저장, 오래된 세션 정리 |
| [tenancy](../../apps/api/src/tenancy/tenancy.service.ts) | 활성 멤버십·테넌트 조회(`DEMO` 테넌트 제외) |
| [audit](../../apps/api/src/audit/audit.service.ts) | `LOGIN_SUCCEEDED`, `LOGIN_THROTTLED`, `SESSION_REVOKED`(`SESSION_LIMIT`) |

설계에 없어 구현에서 정한 것:

- TiDB 트랜잭션의 일반 `SELECT`는 시작 시점의 값을 읽는다. 그래서 `app_user`를 잠근 뒤 활성 세션도 `FOR UPDATE`로 센다.
- 멤버십이 여럿이면 가장 최근 세션의 테넌트가 아직 활성일 때만 고르고, 아니면 `null`이다. 멤버십은 100개까지 읽는다.
- 30일 지난 세션은 로그인마다 20개까지 지운다.
- DB에 연결할 수 없거나 시간이 넘으면 503 `DATABASE_UNAVAILABLE`이다. 그 밖의 DB 오류는 오류 코드만 남긴다.
- 계정별로 확인 중인 요청 수를 센다. 지연이 시작되기까지 남은 실패 수만큼만 동시에 확인하고, 지연이 끝난 뒤에는 한 번에 하나다. 넘는 요청은 429 `LOGIN_THROTTLED`, `Retry-After: 1`이며 횟수에 넣지 않는다.
- `@Public()` 선언은 붙였으나 선언이 없으면 거부하는 가드는 5단계다.

### 3단계 중 갱신·로그아웃·`me`(2027-01-02)

`POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`와 [매 요청 검증](#매-요청-검증)을 구현하고 단위·HTTP 시험과 TiDB 통합 시험으로 확인했다([기록](10-verification-plan.md#2027-01-02-갱신로그아웃me-구현)). **운영자 CLI와 web 화면은 미구현**이다.

| 위치 | 내용 |
| --- | --- |
| [auth.guard.ts](../../apps/api/src/identity/auth.guard.ts) | 선언 없는 핸들러 거부, JWT, 세션·환경·계정, 토큰 테넌트의 멤버십 |
| [permission.guard.ts](../../apps/api/src/access/permission.guard.ts) | `@RequirePermission`, 경로의 `companyId` 범위(404)·권한(403) |
| [access.service.ts](../../apps/api/src/access/access.service.ts) | 배정·역할 권한에서 유효 권한 계산 |
| [session.service.ts](../../apps/api/src/identity/session.service.ts) | 회전, 재사용 탐지, 로그아웃, `me` |

권한 가드는 [구현 순서](#12-구현-순서와-완료-기준) 5단계의 일부를 먼저 만든 것이다. 역할·배정·기업 API는 없고 `@RequirePermission`을 쓰는 실제 엔드포인트도 아직 없다.

설계에 없어 구현에서 정한 것:

- 갱신의 판정 순서는 세션(환경·폐기·만료)·계정 → 요청한 `tenantId` → 회전 여부 → 멤버십 유무다. 멤버십이 하나도 없으면 회전하지 않고 403 `NO_ACTIVE_MEMBERSHIP`이며 쿠키를 남긴다.
- `tenantId`가 없으면 하나뿐인 테넌트, 아니면 아직 활성인 마지막 테넌트, 그 밖에는 `null`이다.
- 유휴 만료는 절대 만료를 넘기지 않는다.
- Bearer 요청에서 세션이 폐기·만료·다른 환경이면 401 `SESSION_EXPIRED`, 토큰 테넌트의 멤버십이 비활성이면 403 `NO_ACTIVE_MEMBERSHIP`이다.
- 로그아웃은 세션을 폐기한다. 토큰 행은 지우지 않으며 폐기된 세션의 토큰은 모두 거부한다. 다른 환경의 세션은 바꾸지 않는다. DB를 쓸 수 없으면 503이고 쿠키를 남긴다.
- `companyId`가 없는 경로의 권한은 `TENANT` 범위 배정만 인정한다.
- `me`는 `user`, `tenant`, `companies`(활성, 100개까지), `permissions.tenant`, `permissions.companies`를 돌려준다.
- `DEMO` 계정의 세션은 시연 로그인(7단계) 전까지 거부한다.

### 3단계의 운영자 CLI와 계정 링크(2027-01-02)

[운영자 CLI](09-operations.md#운영자-cli)와 초대 수락·비밀번호 재설정·변경, 테넌트 관리자의 재설정 링크 API를 구현하고 단위 시험과 TiDB 통합 시험으로 확인했다([기록](10-verification-plan.md#2027-01-02-운영자-cli와-계정-링크-구현)). 5·6단계에 속한 API 중 이것만 먼저 만들었다. **멤버 초대·조회·비활성화, 역할·배정·기업·설정 API, 플랫폼 API, web 화면은 미구현**이다.

| 위치 | 내용 |
| --- | --- |
| [cli](../../apps/api/src/cli) | 명령, 숨김 입력. API와 같은 서비스를 HTTP 없이 쓴다 |
| [platform](../../apps/api/src/platform) | 플랫폼 관리자, 테넌트 개설, 첫 관리자 초대 |
| [invitation.service.ts](../../apps/api/src/identity/invitation.service.ts), [password.service.ts](../../apps/api/src/identity/password.service.ts) | 링크 발급·검사·소비, 비밀번호 변경, 계정 상태 |

설계에 없어 구현에서 정한 것:

- 플랫폼 API가 없어 첫 관리자 초대는 CLI가 **활성 플랫폼 관리자를 발급자로 기록**해 만든다. CLI의 권한은 DB 접속값(`erp-secrets`를 열 수 있는 사람)이며 관리자 비밀번호를 다시 묻지 않는다.
- web 화면이 없어 링크를 쓰는 명령(`invite accept`, `reset-link use`)을 CLI에도 둔다. API와 같은 서비스와 검사를 쓴다.
- 링크 응답은 web 기준 상대 경로 `path`(`invite#token=…`, `reset-password#token=…`)다. CLI는 `--web`(기본 `CORS_ORIGINS`의 첫 값, 없으면 `http://localhost:5173`)을 앞에 붙이고 터미널에만 출력한다.
- 멤버가 발급한 초대는 발급 API가 없어 받지 않는다(404).
- 기본 역할은 첫 초대 때 필요한 템플릿만 만든다.
- 재설정 링크의 `issued_by`는 발급자의 멤버십 ID다. 사용할 때 발급자의 계정·멤버십·권한, 대상의 소속과 권한 범위를 다시 확인한다. 여러 테넌트에 속한 대상의 링크는 테넌트 관리자가 철회하지도 못한다.
- `auth_event`에 `PASSWORD_CHANGED`, `RESET_LINK_ISSUED`·`REVOKED`·`USED`, `ACCOUNT_DISABLED`·`ENABLED`, `PLATFORM_ADMIN_CREATED`·`PASSWORD_RESET`을 남기고, CLI의 실행 환경 이름은 `cli`다.
- CLI에서 링크를 쓰면 실행 중인 API 프로세스의 로그인 지연은 지워지지 않는다(메모리가 다르다). 지연은 최대 5분이다. 8절의 "재설정 완료면 지운다"는 API로 완료할 때만 성립한다.
- `platform_admin`과 `app_user`는 같은 이메일이어도 별개 계정이며 비밀번호를 따로 정하고 바꾼다.
- 기존 계정의 초대 수락은 세션을 폐기하지 않는다(비밀번호가 바뀌지 않는다).

### 4단계의 web 인증 화면(2027-01-02)

로그인, 테넌트 선택, 초대 수락, 비밀번호 재설정, 계정(`me`, 비밀번호 변경) 화면과 세션 관리를 구현하고 단위 시험과 Playwright로 확인했다([기록](10-verification-plan.md#2027-01-02-web-인증-화면과-세션-관리)). 실제 계정의 로컬 흐름도 통과했다(사용자 확인). 공개 환경·Firefox·WebKit·실제 모바일·회사/Linux는 미검증이다. **세션 목록·폐기 API와 화면, 설정 화면, 플랫폼 화면, 시연 버튼은 미구현**이다.

| 위치 | 내용 |
| --- | --- |
| [session.ts](../../apps/web/src/features/auth/session.ts) | access token(메모리), 갱신 직렬화, 만료·폐기 처리, 탭 로그아웃 |
| [features/auth](../../apps/web/src/features/auth), [AccountPage.tsx](../../apps/web/src/features/account/AccountPage.tsx) | 화면. 인증 화면은 시작 화면의 번들과 나눠 불러온다 |
| [e2e](../../e2e) | `tests`(DB 없음, CI), `db`(실제 API, 시험 계정), `real`(실제 계정, 사람이 입력) |

설계에 없어 구현에서 정한 것:

- `/`는 공개 시작 화면으로 두고 로그인 뒤 기본 이동은 `/account`다. 보호 화면은 `/account`, `/select-tenant`다.
- 갱신·로그아웃 요청은 `keepalive`다. 회전 중에 새로고침하면 기본 요청은 새 쿠키를 잃었고 이후 갱신이 재사용으로 탐지될 수 있었다.
- 로그인 직후의 [쿠키 확인 갱신](#쿠키를-보내지-않는-브라우저)이 끝난 뒤에 로그인 상태로 바꾼다.
- `REFRESH_CONFLICT`는 1초 뒤 한 번 다시 보낸다. 다시 충돌하면 로그아웃하지 않고 "다시 시도"를 보인다.
- 테넌트 선택 화면은 테넌트가 여럿이고 서버가 고른 마지막 테넌트가 없을 때만 나온다.
- 탭 사이에는 로그아웃만 알린다. 다른 탭의 계정이 바뀌었으면 다음 갱신에서 조회 캐시를 비운다.
- `navigator.locks`가 없는 환경은 한 탭 안에서만 직렬화한다.
- 비밀번호·토큰 요청은 조회 라이브러리의 변경 캐시를 쓰지 않는다. 초대·재설정 토큰은 주소에서 지우므로 새로고침하면 링크를 다시 열어야 한다.

### 공개 로그인 차단(U9)

**U9는 미해결이다.** 로컬 구현과 테스트(1~7단계)는 진행하고, U9를 해결하기 전에는 **공개 환경의 로그인을 켜지 않는다.** 남는 보안 위험을 수용해 켜는 선택지는 없으며, 검증하지 않은 IP 전달 헤더도 쓰지 않는다.

| 차단 | 방법 |
| --- | --- |
| 코드 | `NODE_ENV=production`에서 `CLIENT_IP_SOURCE`가 없으면 키가 있어도 인증 API는 404. `proxy`인데 `TRUST_PROXY`가 비면, `header`인데 설정이 없으면 기동 실패 |
| 저장소 | `render.yaml`에 `JWT_SECRET`, `AUTH_ENVIRONMENT`, `CLIENT_IP_SOURCE`, `DEMO_LOGIN_ENABLED`가 없음을 테스트가 확인한다. U9 해결과 함께만 바꾼다 |
| 운영 | Render Dashboard에 위 값을 넣지 않는다 |

Dashboard에 사실과 다른 `CLIENT_IP_SOURCE`를 직접 넣는 것은 코드가 막지 못하므로 운영 규칙이다.

**해결 절차:** Render에 [문의](09-operations.md#render-문의)한다(구현과 병행). 신뢰할 수 있다는 답을 받으면 [ADR-0015](../adr/0015-client-identification-for-rate-limit.md) 승인 → 구현 → 배포 후 위조 방어 검증 → U9 종료 → 공개 로그인. 보증이 없다는 답이면 공개 로그인은 계속 꺼 두고 다른 방안을 새 ADR로 검토한다.

[V6](10-verification-plan.md#2-항목)의 로그인 지연 실측도 Render에서 로그인을 켤 수 있어야 하므로 U9 뒤에 한다.

## 13. 검증 기준

| 구분 | 확인 | 실행 |
| --- | --- | --- |
| 단위 | 해시 형식·상향, JWT 변조·`alg`·만료·`aud`, 비밀번호 정책, 지연 계산(시간 주입), 권한 합집합·범위, 쿠키 속성, 설정 거부 | `npm test` |
| HTTP(DB 없음) | CSRF(Origin·헤더·폼 본문), 입력 거부, 오류 형식, 요청 묶음, 민감값 미출력, 핸들러 선언 전수, 공개 로그인 차단 조건, `render.yaml` 키 부재, 시연 로그인의 입력·꺼짐 | `npm test` |
| TiDB 통합 | 로그인·갱신·철회, 같은 토큰 동시 갱신(1건만 성공), 10초 전후 재사용, 교착 재시도, 트랜잭션 실패 시 부분 반영 없음, 마지막 관리자 동시 제거, 링크의 동시 소비·만료·철회·사용 시점 권한, 감사 기록, 시연↔일반 계정 교차 거부와 한도 | `npm run test:db`(`*.db-test.ts`) |
| 격리·권한 | 모든 테넌트·기업 API의 교차 접근 404, 권한 없음 403, 부여 상한, 플랫폼↔테넌트 토큰 거부, 다른 환경 세션 401 | 〃 |
| 세션 철회 | 로그아웃, 비밀번호 변경·재설정, 비활성화, 정지, 권한 회수가 다음 요청에 반영 | 〃 |
| E2E(DB 없음) | 화면 흐름, 오류·429·503·절전 표시, 만료 후 갱신 1회, CSP 위반 0 (API 응답을 가로채 대체) | `npm run test:e2e`, CI |
| E2E(DB) | 로그인 → 새로고침 → 두 탭 → 로그아웃, 초대 수락, PC·모바일 화면 크기 | 명시 실행(구현 때 명령 추가) |
| 실패 복구 | DB 불가 503에서 로그아웃 처리하지 않음, 응답 유실, 서버 재기동 | HTTP·E2E |
| 공개 환경 | 실제 API의 교차 사이트 로그인·갱신, 폼 전송·비허용 origin 거부, PC·모바일 Chrome, V6 로그인 지연 | 8단계, 수동 |

- 테스트 데이터는 `TEST` 유형 테넌트, `TEST-<실행 ID>` 코드, `test-<실행 ID>@example.invalid` 계정, `AUTH_ENVIRONMENT=test-<실행 ID>`만 쓴다. 다른 데이터를 읽거나 바꾸지 않는다. 플랫폼 관리자 테스트 행도 같은 접두어를 쓴다.
- 정리는 [선택 정리](09-operations.md#테스트-데이터-선택-정리) 절차를 따른다. 정리 도구가 없는 동안 테스트 행은 남는다.
- 부하 시험은 하지 않는다. 제한 시험은 시간을 주입해 확인한다.

## 14. 미확정 사항

| 항목 | 이유 | 지금의 처리 |
| --- | --- | --- |
| U9 | Render의 답변이 없다 | 문의(미발송). 공개 로그인 차단 |
| 해시 파라미터 | Render 실측 전 | 잠정값. 낮추지 않는다 |
| Firefox·Safari·삼성 인터넷의 세션 유지 | 실제 인증 구현 후 확인 | 5절 |
| 사업장·조직·창고 범위, 직원 마스터, 감사 조회 화면 | 후속 모듈 설계 | — |
