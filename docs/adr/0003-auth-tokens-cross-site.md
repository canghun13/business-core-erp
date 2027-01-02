# ADR-0003. 토큰 구성과 교차 사이트 세션

- 상태: **채택(2027-01-02).** [V4 통과(개발 기반 범위)](../architecture/10-verification-plan.md#2027-01-02-v4-범위와-완료-기준-재정리)를 근거로 한다. 실제 인증 API의 검증은 구현 후에 한다
- 일자: 2026-12-30

## 배경
web(`github.io`)과 api(`onrender.com`)는 서로 다른 site다. 별도 도메인 구입은 비용 원칙에 어긋난다.

## 결정

- access token은 10분 JWT로 메모리에만 둔다.
- refresh token은 불투명 난수로 `HttpOnly` 쿠키에 두고, 해시 저장·회전·재사용 탐지·철회를 적용한다.
- GitHub Pages + Render 구성은 유지한다. 교차 사이트 배포의 refresh 쿠키는 `Secure; HttpOnly; SameSite=None; Partitioned; Path=/api/v1/auth`다. 같은 site 배포는 `SameSite=Strict`다.
- 쿠키를 쓰는 엔드포인트는 Origin 검사와 커스텀 헤더를 요구한다.
- 쿠키를 보내지 않는 브라우저는 지원을 위해 토큰 보관 방식을 바꾸지 않는다. access token이 끝나면(최대 10분) 다시 로그인하며 web이 이를 안내한다.
- 환경별 정책과 상세는 [11](../architecture/11-identity-design.md#5-쿠키-csrf-실행-환경u2)을 따른다.

## 예상 결과

- XSS가 발생해도 refresh token 원문은 읽을 수 없다(열려 있는 페이지에서의 악용은 가능).
- 쿠키 정책에 따라 일부 브라우저는 세션을 유지하지 못한다.
- 같은 GitHub 계정의 다른 Pages 사이트는 같은 origin이므로 신뢰 범위에 포함된다.

## 검토한 선택지

| 선택지 | 판단 |
| --- | --- |
| `Partitioned` 쿠키, 미지원 브라우저는 재로그인 | **채택** |
| 지원 브라우저 밖 접속 차단 | 채택하지 않음. 확인하지 않은 브라우저를 막을 근거가 없다 |
| API가 SPA도 제공하는 동일 origin | 보류. 호스팅 구성 변경이며, 실제 사용 브라우저에서 문제가 확인되면 새 ADR로 검토 |
| `localStorage` 저장, 유료 커스텀 도메인 | 제외 |
