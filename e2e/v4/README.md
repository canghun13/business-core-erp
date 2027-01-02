# V4 로컬 쿠키 시험 도구

로컬 HTTPS 교차 사이트에서 refresh 쿠키 속성, 타사 쿠키 차단, 회전·재사용 탐지, CSRF 거부를 비교한다. 인증 경로는 도구 안의 **메모리 시험 경로**이며 실제 인증 구현이 아니다. DB에 접속하지 않고 배포하지 않는다.

```text
npm run build
node e2e/v4/probe.mjs
```

Chrome, Edge, Playwright Chromium과 openssl(Git for Windows에 포함)을 쓴다. 자동 검사(`npm run check`, CI)에는 들어 있지 않다.

`대조군`(`Partitioned` 없는 `None`)의 갱신이 실패해야 타사 쿠키 차단이 실제로 적용된 것이다.

절차의 배경, 결과, 미검증 범위는 [10](../../docs/architecture/10-verification-plan.md#2027-01-02-v4-공개-환경-시험과-임시-기능-제거)에 있다.
