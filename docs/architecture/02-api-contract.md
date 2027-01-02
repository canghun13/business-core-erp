# 02. 공통 API 계약

상태: 설계(미구현).

## 1. 기본 규칙

- 기본 경로: `/api/v1`
- 테넌트 업무: `/api/v1/companies/{companyId}/...`
- 테넌트 관리: `/api/v1/tenant/...`
- 플랫폼 관리: `/api/v1/platform/...`
- 인증: `/api/v1/auth/...`
- `tenantId`는 요청에서 받지 않고 인증 토큰에서 결정한다(예외: 토큰을 발급하는 `/auth/refresh`의 테넌트 전환은 멤버십을 확인해 받는다). 경로의 `companyId`는 권한 범위를 검사한 뒤에만 사용한다.
- 리소스는 복수형 kebab-case, JSON 필드는 camelCase.
- 상태 변경은 명시적 명령으로 표현한다: `POST .../sales-orders/{id}/confirm`. 상태 필드를 PATCH로 바꾸지 않는다.

## 2. 데이터 표현

| 종류 | 표현 |
| --- | --- |
| ID | UUIDv7 문자열 |
| 금액·수량·단가·비율 | **문자열**(`"1250000"`, `"3.5000"`). JSON number 금지 |
| 업무일자 | `YYYY-MM-DD` (Asia/Seoul 기준의 날짜, 시간대 변환 없음) |
| 시각 | ISO 8601 UTC (`...Z`) |
| 열거값 | 대문자 SNAKE_CASE |

## 3. 목록 조회

```json
{ "items": [], "nextCursor": null }
```

- 기본 `limit` 20, 최대 100. 무제한 조회 API를 만들지 않는다.
- 거래·원장 목록은 keyset(cursor) 페이지네이션을 쓰고 기간 조건을 필수로 한다.
- 건수가 작은 기준정보 화면만 `page`/`limit` 방식을 허용한다.
- 정렬·필터 필드는 허용 목록으로 제한한다. 전체 건수(`count`)는 기본 제공하지 않는다.

## 4. 오류

`application/problem+json`(RFC 9457) 형식에 `code`, `traceId`, `errors[]`를 더한다.

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "code": "DOCUMENT_VERSION_CONFLICT",
  "traceId": "…",
  "errors": [{ "field": "lines.0.quantity", "code": "EXCEEDS_REMAINING" }]
}
```

| 상태 | 의미 |
| --- | --- |
| 400 | 형식·검증 오류 |
| 401 | 인증 없음·만료 |
| 403 | 범위 안 리소스에 대한 행위 권한 없음 |
| 404 | 없음 **또는 접근 범위 밖**(존재 여부를 노출하지 않음) |
| 409 | 버전 충돌, 상태 전이 불가, 동시 처리 중 |
| 422 | 업무 규칙 위반, 멱등 키 재사용 불일치 |
| 429 | 요청 제한(`Retry-After`) |
| 503 | 일시적 자원 부족(DB 한도·연결 등) |

엔드포인트는 돌려줄 수 있는 오류 상태를 [`ApiProblemResponse`](../../apps/api/src/common/problem.ts)로 선언한다. 예외에 담은 `errors[]`는 `field`와 `code`가 문자열인 항목의 두 값만 응답에 옮긴다. `field`에 요청의 임의 키나 값을 넣지 않는다.

오류 응답에 SQL, 스택, 내부 식별 정보를 넣지 않는다. `code`는 안정적인 계약이며 화면 문구는 web이 결정한다.

## 5. 동시 수정과 멱등성

- 수정 가능한 리소스는 `version` 정수를 반환하고, 수정·명령 요청은 이를 함께 보낸다. 불일치 시 409.
- 생성과 확정·취소·역거래·지급 등 부작용이 있는 `POST`는 `Idempotency-Key` 헤더(UUID)를 필수로 한다. 처리 규칙은 [08](08-financial-integrity.md#7-멱등성과-중복-반영-방지). 예외는 로그인·갱신·로그아웃·비밀번호 요청(`/auth/*`, `/platform/auth/*`, 재설정 링크 발급·철회)이다. 토큰·링크가 담긴 응답을 저장하지 않으며 회전·일회용 소비·잠금·UNIQUE로 무결성을 따로 보장한다([11](11-identity-design.md#로그인갱신비밀번호-요청의-멱등-예외)).

## 6. OpenAPI

- NestJS 컨트롤러·DTO에서 OpenAPI 문서를 생성하며 이것이 계약의 기준이다.
- web의 타입은 생성 문서에서 자동 생성한다([ADR-0008](../adr/0008-openapi-type-generation.md)). 결과는 [schema.ts](../../apps/web/src/shared/api/schema.ts)이며 직접 고치지 않는다.
- web의 API 호출은 경로를 `satisfies keyof ApiEndpoints`로 적고 요청·응답 타입을 `ApiEndpoints`에서 가져온다. 서버에서 경로가 바뀌거나 없어지면 타입 검사가 실패한다.
- `npm run check`(CI 포함)가 서버 문서로 다시 만든 결과와 커밋된 파일을 비교한다. 서버 계약을 바꾸면 `npm run api:types`로 다시 만든다. DB와 `.env`는 쓰지 않는다.
- 모든 성공 응답(204 제외)에 스키마를 선언한다. 없으면 생성이 실패한다. NestJS Swagger 플러그인을 쓰지 않으므로 요청 DTO의 필드도 `@ApiProperty`로 선언해야 타입에 나타난다.
- 오류 응답은 `ProblemDetails` 타입으로 생성한다. 선언한 4xx·5xx 응답에 problem+json 스키마가 없거나, 요청 DTO에 선언한 필드가 하나도 없으면 생성이 실패한다. 필드 일부의 누락과 선언하지 않은 오류 상태는 잡지 못한다.
- 타입은 컴파일 때만 검사한다. web은 실행 중 응답을 검증하지 않고, api의 요청 본문 검증기는 아직 정하지 않았다. web과 api의 배포 시점 차이는 아래의 호환 규칙으로 다룬다.
- 입력 DTO는 선언하지 않은 필드를 거부한다(첫 입력 API에서 구성).
- 하위 호환이 깨지는 변경만 `/v2`를 만든다. web과 api는 따로 배포되므로, api는 직전 web과 호환되게 먼저 배포한다.
- 공개 환경에서 Swagger UI는 기본 비활성으로 한다.

## 7. 상태 점검

상태 점검 경로는 `/api/v1` 접두어를 붙이지 않는다.

- `GET /health/live`: DB를 조회하지 않는다. 호스팅 헬스 체크는 이것을 사용한다.
- `GET /health/ready`: DB 연결 확인. 상시 폴링하지 않는다(RU 소모).
