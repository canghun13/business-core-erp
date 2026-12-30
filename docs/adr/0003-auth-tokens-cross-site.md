# ADR-0003. 토큰 구성과 교차 사이트 세션

- 상태: 제안 (V4 검증 전)
- 일자: 2026-12-30

## 배경
web(`github.io`)과 api(`onrender.com`)는 서로 다른 site다. 별도 도메인 구입은 비용 원칙에 어긋난다.

## 결정
- access token은 10분 JWT로 메모리에만 둔다.
- refresh token은 불투명 난수로 `HttpOnly` 쿠키에 두고, 해시 저장·회전·재사용 탐지·철회를 적용한다.
- GitHub Pages + Render 구성은 유지한다. 교차 사이트 쿠키 문제의 해결책은 **V4 실측 후 결정**한다. `SameSite=None; Secure; Partitioned`는 검증할 첫 후보이며 확정이 아니다.
- 쿠키를 쓰는 엔드포인트는 Origin 검사와 커스텀 헤더를 요구한다.

## 예상 결과
- XSS가 발생해도 refresh token 원문은 읽을 수 없다(열려 있는 페이지에서의 악용은 가능).
- 브라우저의 third-party 쿠키 정책에 따라 새로고침 시 다시 로그인해야 할 수 있다.
- 같은 GitHub 계정의 다른 Pages 사이트는 같은 origin이므로 신뢰 범위에 포함된다.

## V4 결과에 따라 비교할 선택지
- 첫 후보 유지, 차단 브라우저는 재로그인 수용.
- 지원 브라우저를 한정.
- API가 SPA도 제공하는 동일 origin 구성(호스팅 조건 변경이므로 합의 필요).

refresh token의 `localStorage` 저장과 유료 커스텀 도메인은 선택지에서 제외한다.
