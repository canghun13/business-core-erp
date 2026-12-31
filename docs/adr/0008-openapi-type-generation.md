# ADR-0008. swagger-typescript-api로 web의 API 타입 생성

- 상태: 승인 (2026-12-31 채택 확정)
- 일자: 2026-12-31

## 배경
web과 api의 공유 지점은 OpenAPI 문서뿐이다([02](../architecture/02-api-contract.md#6-openapi)). 손으로 적은 타입은 서버가 바뀌어도 알 수 없다. 후보였던 `openapi-typescript` 7.13.0은 TypeScript 5만 허용해 6.0.3과 맞지 않는다.

## 결정
- `swagger-typescript-api` 13.15.0(MIT)을 `apps/web`의 개발 의존성으로 고정해 **타입만** 생성한다. HTTP 클라이언트는 생성하지 않고 지금의 `fetch`를 쓴다.
- 경로→요청·응답 타입 표(`ApiEndpoints`)를 함께 생성해 경로 변경도 타입 검사에 걸리게 한다.
- 생성 파일을 커밋하고 `npm run check`에서 서버 문서와 비교한다.

## 결과
- 개발 의존성 패키지가 lockfile에 56개 늘었다. 운영 의존성과 API 이미지에는 들어가지 않는다.
- 서버의 모든 성공 응답에 스키마를 선언해야 한다.
- 생성기의 hook과 출력 형식에 의존하므로, 버전을 올릴 때는 생성 결과의 차이를 확인한다.

## 대안 (2026-12-31 확인)
| 대안 | 채택하지 않은 이유 |
| --- | --- |
| `openapi-typescript` 7.13.0 | TypeScript `^5.x`만 허용. 강제 설치나 다운그레이드가 필요 |
| `@hey-api/openapi-ts` 0.99.0 | TypeScript 6 허용. 1.0 이전이고, 단독 설치 시 감사 경고 6건(치명 3) |
| `oazapfts` 7.5.0 | TypeScript 5.9에 의존하고 런타임 패키지가 필요 |
| 자체 생성 스크립트 | JSON Schema 변환을 직접 유지해야 한다 |
