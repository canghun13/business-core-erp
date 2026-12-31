# 04. 인증·권한·웹 보안

상태: 설계(미구현). 결정 배경은 [ADR-0003](../adr/0003-auth-tokens-cross-site.md) 참조.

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

Node 내장 `crypto.scrypt`를 사용한다(추가 의존성 없음). 시작값 `N=2^14, r=8, p=5`, 사용자별 salt, 파라미터를 해시 문자열에 함께 저장해 상향할 수 있게 한다. Render 무료 자원에서의 지연·메모리는 측정 후 확정한다(V6).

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
5. 로그아웃, 비밀번호 변경, 계정·멤버십 비활성화, 테넌트 정지 시 관련 세션을 폐기한다.

## 5. 교차 사이트 쿠키 (핵심 위험, 해결책 미결정)

GitHub Pages(`*.github.io`)와 Render(`*.onrender.com`)는 서로 **다른 site**다. 따라서 refresh 쿠키는 third-party 쿠키가 된다. 배포 구성은 유지하고, 해결책은 실제 브라우저 검증(V4) 후 결정한다.

- 검증할 첫 후보: `Secure; HttpOnly; SameSite=None; Partitioned; Path=/api/v1/auth`
- 동일 사이트 배포(자체 서버 이전 시): `SameSite=Strict`로 설정만 바꾼다.
- 결정 전에도 지키는 조건: refresh token을 `localStorage`/`sessionStorage`에 저장하지 않는다.

## 6. CORS

- 허용 origin은 환경별 정확한 목록. 와일드카드·요청 origin 반사 금지.
- `credentials`는 허용 origin에만. 허용 메서드·헤더를 명시한다.
- `https://<계정>.github.io` origin은 경로를 구분하지 않으므로 **같은 계정의 모든 Pages 사이트가 같은 origin**이다. 그 계정에 신뢰할 수 없는 스크립트를 게시하지 않는다.

## 7. CSRF

- 업무 API는 `Authorization: Bearer`만 인정하고 쿠키를 인증에 쓰지 않는다.
- 쿠키를 쓰는 `/auth/refresh`, `/auth/logout`은 `POST`이며 `Origin` 정확 일치와 커스텀 헤더(`X-Requested-With: erp-web`, preflight 유발)를 모두 요구한다.

## 8. XSS

- React 기본 이스케이프를 사용하고 `dangerouslySetInnerHTML`, `eval`, 사용자 입력 URL의 직접 링크를 금지한다(URL은 `http(s)`만 허용).
- Pages는 응답 헤더를 설정할 수 없으므로 CSP를 `<meta>`로 넣는다: `default-src 'self'; script-src 'self'; connect-src 'self' <API>; object-src 'none'; base-uri 'self'`. Ant Design의 런타임 스타일 때문에 `style-src`에는 `'unsafe-inline'`이 필요할 것으로 예상한다(V5).
- meta CSP는 `frame-ancestors`를 지원하지 않아 Pages에서는 클릭재킹 헤더 방어가 불가능하다. 자체 서버 이전 시 헤더로 적용한다.
- CSV 내보내기는 수식 시작 문자(`= + - @`)를 무력화한다.
- 외부 CDN 스크립트를 사용하지 않는다.

## 9. 기타

- 로그인 실패 메시지는 계정 존재 여부를 드러내지 않는다. 계정·IP 단위 제한을 둔다([09](09-operations.md)).
- 로그에 비밀번호, 토큰, 쿠키, `Authorization`, 연결 문자열을 남기지 않는다.
- 비밀값은 환경 변수와 GitHub Actions secrets로만 주입한다. PC 간 공유는 SOPS + age 암호화 파일을 쓴다([09](09-operations.md#11-인증정보와-db-계정)). `VITE_*` 변수는 공개 번들에 포함되므로 비밀을 넣지 않는다.
- 실행 환경(집·회사·Render)마다 JWT 키를 분리한다.
- DB가 하나이므로 로컬에서 만든 계정·세션이 공개 환경에도 존재한다. 개발용 계정에도 약한 비밀번호를 쓰지 않는다.
- 환경별 세션 정책은 **인증 상세 설계에서 확정**한다([10](10-verification-plan.md#2-2-미해결-사항) U2).

## 10. 의존성

- 설치 스크립트는 루트 `package.json`의 `allowScripts`로 정한다. 내용을 확인한 것만 버전을 고정해 허용하고, 필요 없는 것은 거부한다. 허용한 패키지의 버전이 바뀌면 다시 경고되므로 스크립트를 확인한 뒤 갱신한다.

| 패키지 | 정책 | 스크립트가 하는 일 |
| --- | --- | --- |
| `prisma` | 허용 | 설치 환경 확인 |
| `@prisma/engines` | 허용 | Prisma 엔진 준비(필요하면 내려받음) |
| `@swc/core` | 허용 | 네이티브 바인딩 확인, 없으면 wasm 패키지 설치 |
| `@scarf/scarf` | **거부** | 설치 통계를 외부로 전송. `swagger-ui-dist`의 의존성 |
| `@parcel/watcher` | 거부 | `build_from_source`일 때만 소스 빌드. 배포된 바이너리를 쓰므로 불필요 |

- `npm audit fix --force`를 쓰지 않는다. 취약점은 건수가 아니라 취약 코드에 도달하는지로 판단하고, 결과와 재검토 조건을 [10](10-verification-plan.md#2026-12-31-의존성-보안-검토)에 남긴다.
