# 04. 인증·권한·웹 보안

상태: 설계. 10절(의존성)과 11절(API 보안 기반)을 적용했고, 인증·권한 검사의 구현 범위는 [11](11-identity-design.md#3단계-중-갱신로그아웃me2027-01-02)을 따른다. 결정 배경은 [ADR-0003](../adr/0003-auth-tokens-cross-site.md), 인증의 상세 계약(API·DB·화면·검증)은 [11](11-identity-design.md) 참조.

## 1. 관리자 분리

| 구분 | 계정 | 할 수 있는 것 | 할 수 없는 것 |
| --- | --- | --- | --- |
| 플랫폼 관리자 | 별도 테이블·별도 로그인·별도 토큰 audience | 테넌트 개설·정지, 최초 테넌트 관리자 지정 | 테넌트 업무 데이터 조회·변경 |
| 테넌트 관리자 | 일반 사용자 + 테넌트 범위 역할 | 기업 생성, 사용자 초대, 역할 관리 | 다른 테넌트 접근 |
| 기업 관리자 | 일반 사용자 + 기업 범위 역할 | 해당 기업의 조직·창고·정책·권한 배정 | 다른 기업 관리 |

지원 목적의 대리 접속(impersonation)은 만들지 않는다. 최초 플랫폼 관리자는 배포 환경의 CLI 시드로만 생성한다.

## 2. RBAC

- 권한: 코드에 고정된 `<module>.<resource>:<action>` (예: `sales.order:confirm`). 사용자가 새 권한을 만들 수 없다.
- 역할: 테넌트별 권한 묶음. 시스템 기본 역할은 템플릿으로 제공한다.
- 배정: `(멤버십, 역할, 범위 유형, 범위 ID)`. 범위 유형은 `TENANT | COMPANY | SITE | ORG_UNIT | WAREHOUSE`. 조직 범위는 하위 조직 포함 여부를 가진다.
- 유효 권한은 배정의 합집합이며 거부(deny) 규칙은 두지 않는다.
- 판정: 기본 거부. 모든 업무 엔드포인트는 필요 권한을 선언해야 하며, 선언이 없으면 거부한다.
- 범위는 목록 조회 조건에도 적용한다(단건 검사만으로 끝내지 않는다).
- 권한을 부여하는 사용자는 자신이 가진 범위·권한을 넘어 부여할 수 없다.
- 작성자 본인 승인 금지를 기본값으로 한다.
- 화면의 메뉴·버튼 숨김은 편의 기능이며 보안 경계가 아니다.

## 3. 비밀번호

Node 내장 `crypto.scrypt`를 사용한다(추가 의존성 없음). 정책은 [11](11-identity-design.md#3-초대와-비밀번호)에 있다. 시작값 `N=2^14, r=8, p=5`(Render 실측 전 잠정값), 사용자별 salt, 파라미터를 해시 문자열에 함께 저장해 상향할 수 있게 한다. Render 무료 자원에서의 지연·메모리는 측정 후 확정한다(V6).

## 4. 토큰

| | Access token | Refresh token |
| --- | --- | --- |
| 형식 | JWT (HS256, `alg` 고정) | 256bit 난수(불투명) |
| 수명 | 10분 | 유휴 1일, 절대 7일 |
| 클라이언트 보관 | 메모리만 | `HttpOnly` 쿠키만 |
| 서버 보관 | 없음 | SHA-256 해시 |
| 내용 | `sub`, `tid`, `sid`, `aud`, `iss`, `exp` | — |

- 권한 목록은 JWT에 넣지 않는다. 요청마다 세션 상태와 권한을 DB에서 확인해 철회가 즉시 반영되게 한다. 캐시는 측정 후 필요할 때만 도입한다.
- 한 access token은 하나의 테넌트에만 유효하다. 테넌트 전환은 토큰 재발급이다.

### 회전과 철회

1. 로그인 시 세션(토큰 계열)을 만든다.
2. 갱신할 때마다 새 refresh token을 발급하고 이전 것은 `ROTATED`로 표시한다. 조건부 갱신으로 한 번만 성공하게 한다.
3. 이미 회전된 토큰이 다시 오면 계열 전체를 폐기하고 감사 기록을 남긴다. 단, 회전 직후 10초 이내 재사용은 동시 요청으로 보고 계열 폐기 없이 거절한다.
4. web은 Web Locks API로 탭 간 갱신을 한 번으로 직렬화한다.
5. 로그아웃, 비밀번호 변경(현재 세션 제외), 재설정, 계정·멤버십 비활성화, 테넌트 정지 시 관련 세션을 폐기한다([11](11-identity-design.md#2-계정)).

## 5. 교차 사이트 쿠키

GitHub Pages(`*.github.io`)와 Render(`*.onrender.com`)는 서로 **다른 site**다. 따라서 refresh 쿠키는 third-party 쿠키가 된다. 배포 구성은 유지하고 `Partitioned` 쿠키를 채택했다([ADR-0003](../adr/0003-auth-tokens-cross-site.md), [환경별 정책](11-identity-design.md#5-쿠키-csrf-실행-환경u2)).

- 속성: `Secure; HttpOnly; SameSite=None; Partitioned; Path=/api/v1/auth`
- 실제 Pages ↔ Render의 메모리 시험 경로에서 Windows Chrome·Edge는 제3자 쿠키를 차단해도 세션이 유지됐고, Android Chrome은 기본 설정을 확인했다. V4는 개발 기반 범위에서 통과다. 실제 인증 API, Firefox, Safari·iOS, 삼성 인터넷, Android의 쿠키 차단은 미검증이다([기록](10-verification-plan.md#2027-01-02-v4-범위와-완료-기준-재정리)).
- 동일 사이트 배포(자체 서버 이전 시): `SameSite=Strict`로 설정만 바꾼다.
- refresh token을 `localStorage`/`sessionStorage`에 저장하지 않는다.

## 6. CORS

- 허용 origin은 환경별 정확한 목록. 와일드카드·요청 origin 반사 금지.
- `credentials`는 허용 origin에만. 허용 메서드·헤더를 명시한다.
- 현재 허용 메서드는 `GET`, `HEAD`, `POST`, 요청 헤더는 `Authorization`, `Content-Type`, `Idempotency-Key`, `X-Requested-With`다([app.ts](../../apps/api/src/app.ts)). 계약에 메서드나 헤더가 늘면 함께 고친다.
- 브라우저는 `Access-Control-Allow-Origin`이 없으면 응답을 막는다. 플러그인은 비허용 origin에도 `Access-Control-Allow-Credentials`와 메서드 목록을 보내며 preflight 상태는 204다.
- `https://<계정>.github.io` origin은 경로를 구분하지 않으므로 **같은 계정의 모든 Pages 사이트가 같은 origin**이다. 그 계정에 신뢰할 수 없는 스크립트를 게시하지 않는다.

## 7. CSRF

- 업무 API는 `Authorization: Bearer`만 인정하고 쿠키를 인증에 쓰지 않는다.
- 쿠키를 쓰는 `/auth/refresh`, `/auth/logout`은 `POST`이며 `Origin` 정확 일치와 커스텀 헤더(`X-Requested-With: erp-web`, preflight 유발)를 모두 요구한다.
- 로그인도 같은 두 검사를 요구한다(로그인 CSRF 방지). API는 폼 형식 본문을 받으므로 preflight 없는 교차 사이트 전송이 핸들러까지 온다.
- 검사는 쿠키를 읽거나 상태를 바꾸기 전에 한다.

## 8. XSS

- React 기본 이스케이프를 사용하고 `dangerouslySetInnerHTML`, `eval`, 사용자 입력 URL의 직접 링크를 금지한다(URL은 `http(s)`만 허용).
- web의 CSP는 아래 [web CSP](#web-csp)를 따른다.
- CSV 내보내기는 수식 시작 문자(`= + - @`)를 무력화한다.
- 외부 CDN 스크립트를 사용하지 않는다.

### web CSP

GitHub Pages는 응답 헤더를 설정할 수 없어 빌드할 때 `index.html`(과 복사본 `404.html`)에 `<meta http-equiv="Content-Security-Policy">`를 넣는다. 정책은 [csp.ts](../../apps/web/src/shared/csp.ts)에 있다.

```text
default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
font-src 'self'; connect-src 'self' <API origin>; object-src 'none'; base-uri 'none'; form-action 'none'
```

| 지시어 | 근거 |
| --- | --- |
| `default-src 'none'` | 적지 않은 종류(frame, worker, media, manifest)는 모두 막는다. 필요해지면 그때 더한다 |
| `script-src 'self'` | Vite 빌드는 외부 파일 스크립트뿐이다. 인라인, 이벤트 속성, `eval`을 허용하지 않는다 |
| `style-src 'unsafe-inline'` | **유일한 인라인 허용.** Ant Design이 실행 중에 `<style>`을 넣는다. 정적 호스팅은 요청별 nonce를 만들 수 없고, 고정 nonce는 공개돼 방어가 되지 않는다. `theme.zeroRuntime`은 시험에서 `<style>` 주입이 남아 채택하지 않았다([기록](10-verification-plan.md#2027-01-01-web-csp-적용과-로컬-검증u15)) |
| `img-src data:` | Vite가 작은 이미지를 `data:` URL로 넣는다 |
| `connect-src` | `VITE_API_BASE_URL`의 origin만 더한다. 정하지 않으면 `http://localhost:3000`, 빈 값이나 상대 경로면 `'self'`뿐이다 |
| `base-uri 'none'`, `form-action 'none'` | `<base>`와 브라우저 폼 전송을 쓰지 않는다. 쓰게 되면 함께 바꾼다 |

- **환경 차이:** 빌드 결과(공개 Pages, `vite preview`, 자체 서버)에는 같은 정책이 들어가고 API origin만 다르다. Vite 개발 서버에는 넣지 않는다(인라인 preamble과 HMR WebSocket이 필요하다). 따라서 **CSP 위반은 개발 중에 드러나지 않고** E2E에서 확인한다.
- **meta 방식의 한계:** `frame-ancestors`, `sandbox`, `report-uri`/`report-to`는 meta에서 무시되고 `Content-Security-Policy-Report-Only`는 meta로 쓸 수 없다. 따라서 Pages에서는 **클릭재킹을 막지 못하고** 위반 보고를 수집하지 않는다. 정책은 meta보다 뒤의 자원에만 적용된다.
- `'self'`는 origin 단위라 같은 계정의 다른 Pages 사이트에 있는 스크립트도 허용한다([6절](#6-cors)의 origin 공유).
- 스타일 인라인을 허용하므로 HTML이 주입되면 화면을 바꿀 수 있다. 외부 주소의 이미지·글꼴 요청은 막힌다. CSP는 페이지 이동(`location` 변경)을 이용한 유출은 막지 않는다.
- 응답 헤더를 설정할 수 있는 서버로 옮기면 같은 정책을 헤더로 보내고 `frame-ancestors 'none'`을 더한다.
- **검증 범위:** 로컬 Chromium 자동 검증과 공개 Pages 확인을 마쳤다([기록](10-verification-plan.md#2027-01-01-web-csp-공개-환경-확인u15)). Firefox·Safari·모바일과 아직 쓰지 않는 Ant Design 컴포넌트는 미검증이므로, 인증·업무 화면을 구현할 때 CSP 호환성을 다시 확인한다.

API의 CSP는 [11절](#응답-헤더)의 응답 헤더다. JSON 응답은 `default-src 'none'; frame-ancestors 'none'`, HTML을 돌려주는 Swagger UI만 별도 정책이며 이번에 바꾸지 않았다.

## 9. 기타

- 로그인 실패 메시지는 계정 존재 여부를 드러내지 않는다. 계정 단위 지연과 요청 묶음 제한을 둔다([11](11-identity-design.md#8-요청-제한과-로그인-방어)).
- 로그에 비밀번호, 토큰, 쿠키, `Authorization`, 연결 문자열을 남기지 않는다.
- 비밀값은 환경 변수와 GitHub Actions secrets로만 주입한다. PC 간 공유는 SOPS + age 암호화 파일을 쓴다([09](09-operations.md#11-인증정보와-db-계정)). `VITE_*` 변수는 공개 번들에 포함되므로 비밀을 넣지 않는다.
- 실행 환경(집·회사·Render)마다 JWT 키를 분리한다.
- DB가 하나이므로 로컬에서 만든 계정·세션이 공개 환경에도 존재한다. 개발용 계정에도 약한 비밀번호를 쓰지 않는다.
- 세션은 발급한 실행 환경에서만 쓸 수 있다([11](11-identity-design.md#5-쿠키-csrf-실행-환경u2)).

## 10. 의존성

- 설치 스크립트는 루트 `package.json`의 `allowScripts`로 정한다. 내용을 확인한 것만 버전을 고정해 허용하고, 필요 없는 것은 거부한다. 허용한 패키지의 버전이 바뀌면 다시 경고되므로 스크립트를 확인한 뒤 갱신한다.

| 패키지 | 정책 | 스크립트가 하는 일 |
| --- | --- | --- |
| `prisma` | 허용 | 설치 환경 확인 |
| `@prisma/engines` | 허용 | Prisma 엔진 준비(필요하면 내려받음) |
| `@swc/core` | 허용 | 네이티브 바인딩 확인, 없으면 wasm 패키지 설치 |
| `@scarf/scarf` | **거부** | 설치 통계를 외부로 전송. `swagger-ui-dist`의 의존성 |
| `@parcel/watcher` | 거부 | `build_from_source`일 때만 소스 빌드. 배포된 바이너리를 쓰므로 불필요 |

- `npm audit fix --force`를 쓰지 않는다. 취약점은 건수가 아니라 취약 코드에 도달하는지로 판단하고, 결과와 재검토 조건을 [10](10-verification-plan.md#2026-12-31-의존성-보안-재검토u8)에 남긴다.

### 버전 override

상위 패키지가 수정 버전을 채택하지 않은 취약점은 루트 `package.json`의 `overrides`로 대상 하위 의존성만 올린다. 여러 패키지의 메이저를 한꺼번에 바꾸는 전역 override는 쓰지 않는다. 결과는 [10](10-verification-plan.md#2026-12-31-의존성-override-적용u8)에 있다.

| override | 이유 | 지우는 조건 |
| --- | --- | --- |
| `@fastify/static` → `glob` 15.0.20 | 운영 의존성의 권고 2건. 상위 범위는 `^14` | `@fastify/static`이 `glob` 15.0.14 이상을 요구 |
| `@nestjs/cli` → `minimatch` 11.0.31 | 개발·빌드 도구의 권고. 상위는 11.0.10 고정 | `@nestjs/cli`가 11.0.25 이상을 요구 |
| `parse5` 8.1.1(전체) | 높음 권고. 사용처는 `jsdom`과 `@types/jsdom`뿐이며 상위 범위는 `^7` | `jest-environment-jsdom`의 하위 의존성이 `parse5` 8.1.1 이상을 요구 |

- 상위 범위를 벗어난 조합이므로 `@fastify/static`, `@nestjs/cli`, Jest를 올릴 때 조건을 확인하고 필요 없으면 지운다. `parse5` override는 새 사용처에도 적용되므로 의존성을 추가할 때 `npm ls parse5`를 본다.
- override를 바꾸면 `npm ls`로 설치 버전과 누락을 확인한 뒤 audit 결과를 읽는다. 패키지가 빠져도 audit 건수는 줄어든다.
- 남은 Jest 계열 권고는 상위 수정을 기다린다. 의존성을 바꿀 때 `npm audit`을 다시 보고, 외부 입력을 테스트 도구의 패턴에 넣게 되면 바로 재검토한다.

## 11. API 보안 기반

구현은 [http-security.ts](../../apps/api/src/common/http-security.ts)다. 새 의존성은 없다. 플러그인(`@fastify/helmet`, `@fastify/rate-limit`)은 지금 필요한 범위에 비해 커서 쓰지 않았고, 경로별 제한이 늘면 ADR로 다시 검토한다.

### 요청 제한

| 항목 | 값 | 근거 |
| --- | --- | --- |
| 본문 크기 | 1MB | [09](09-operations.md#5-요청-제한-시작값). 파일 업로드는 초기 범위가 아니다 |
| 횟수 | IPv4는 주소당, IPv6은 /64당 분 30회(`RATE_LIMIT_PER_MINUTE`) | 인증이 없어 모든 요청이 익명이다. 0.1 CPU와 공유 RU를 지키는 시작값 |
| 제외 | `GET`·`HEAD /health/live` | 호스팅 상태 점검. DB를 조회하지 않는다 |
| 인증이 켜진 경우 | 사용자·세션·비밀번호 경로를 따로 센다([11](11-identity-design.md#요청-묶음)) | 구현함. 공개 환경은 인증이 꺼져 있어 위의 값 하나만 적용된다 |
| 초과 응답 | 429 problem+json, `Retry-After` | CORS 허용 origin은 `Retry-After`를 읽을 수 있다 |

- 인증 경로(`/api/v1/auth`, `/api/v1/platform/auth`)는 본문 상한이 4KB다.
- 고정 1분 창을 프로세스 메모리에 둔다. 창 경계에서는 짧게 2배까지 통과하며, 재기동하면 초기화된다. 인스턴스가 여러 개가 되면 저장소를 다시 정한다.
- 저장하는 키는 10,000개와 넘친 주소가 함께 쓰는 1개까지다. 창이 지난 뒤 첫 요청에서 전부 비운다. 요청이 없으면 지난 항목이 남지만 이 상한을 넘지 않는다.
- CORS preflight(`OPTIONS`)는 제한에 세지 않는다.
- IPv6은 /64를 한 키로 센다. 한 가입자가 보통 /64 이상을 받으므로 주소를 바꾼 우회를 막는다. 같은 /64를 쓰는 사용자는 IPv4 NAT처럼 제한을 함께 쓴다. /48·/56처럼 여러 /64를 가진 쪽은 여전히 늘려 쓸 수 있다.
- IPv4-mapped IPv6(`::ffff:a.b.c.d`)은 IPv4로 센다. 주소가 아닌 값(프록시가 `주소:포트`를 붙인 경우 포함)은 한 키를 함께 쓴다.

### 프록시

- `X-Forwarded-For`는 `TRUST_PROXY`에 적은 주소·CIDR에서 온 요청만 믿는다. 기본값은 비어 있어 아무것도 믿지 않는다.
- `true`, hop 수, `/0`은 기동 시 거부한다. 설치된 Fastify는 hop 수 방식을 아무것도 신뢰하지 않는 것으로 처리한다.
- **프록시 뒤에서 비워 두면 모든 사용자가 프록시 주소 하나로 묶여 제한을 함께 쓴다.** 우회는 안 되지만 공개 전에 설정해야 한다. Render 배포에서 서로 다른 네트워크가 제한을 함께 쓰는 것을 확인했다([10](10-verification-plan.md) U9).
- Docker 호스트의 리버스 프록시는 보통 `loopback` 또는 `uniquelocal`이다. 프록시를 거치지 않는 접속이 가능한 서버에서는 그 대역을 신뢰하지 않는다. Render의 프록시 대역은 **게시돼 있지 않다**([10](10-verification-plan.md) V6).
- Render에서 관찰한 구조는 여러 단계이고 중간 주소가 요청마다 바뀐다. **일부 대역만 신뢰하면 키가 요청마다 달라져 제한이 사라진다.** `CF-Connecting-IP` 등 클라이언트 IP를 주장하는 헤더는 지금 읽지 않는다. 검토한 방안은 [09](09-operations.md#프록시-주소와-전달-헤더-검증)에 있고 구현하지 않았다.

### 응답 헤더

| 헤더 | 값 |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'`. Swagger UI(`/api/docs`)만 같은 origin 자원, 인라인 스타일, `data:` 이미지를 허용 |
| `Cache-Control` | `no-store`(Swagger UI 제외) |
| `Strict-Transport-Security` | `HSTS_MAX_AGE`를 설정한 배포에서만 `max-age=<값>`. `includeSubDomains`·`preload` 없음 |

CORS preflight(`OPTIONS`) 응답은 CORS 처리에서 끝나므로 위 헤더가 붙지 않는다(본문 없는 204).

HSTS는 HTTPS로만 서비스하는 호스트에서 켠다. Render 앞단은 HSTS를 붙이지 않고 `onrender.com`은 preload 목록에 없어 앱에서 설정한다(2026-12-31). TLS를 종단하는 프록시에서 설정하는 서버는 `HSTS_MAX_AGE`를 비운다. 앞단이 직접 만드는 HTTP→HTTPS 301과 preflight에는 붙지 않는다. 되돌리려면 `0`을 한동안 보낸 뒤 제거한다.

web(Pages)은 [meta CSP](#web-csp)를 쓴다.

### 오류와 로그

- 404, 400, 413, 415, 429, 잘못된 URL을 포함한 모든 오류는 [02](02-api-contract.md#4-오류) 형식이고 요청 내용을 되돌려 주지 않는다.
- DB 연결 실패는 로그에 `AUTHENTICATION`, `TLS`, `NETWORK`, `UNKNOWN` 분류만 남긴다. 외부 응답은 원인과 관계없이 `DATABASE_UNAVAILABLE`이다.
- 형식이 잘못된 `DATABASE_URL`은 API와 [prisma.config.ts](../../apps/api/prisma.config.ts) 모두 원문을 담지 않는 오류로 바꾼다.
