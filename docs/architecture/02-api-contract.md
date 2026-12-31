# 02. 공통 API 계약

상태: 설계(미구현).

## 1. 기본 규칙

- 기본 경로: `/api/v1`
- 테넌트 업무: `/api/v1/companies/{companyId}/...`
- 테넌트 관리: `/api/v1/tenant/...`
- 플랫폼 관리: `/api/v1/platform/...`
- 인증: `/api/v1/auth/...`
- `tenantId`는 요청에서 받지 않고 인증 토큰에서 결정한다. 경로의 `companyId`는 권한 범위를 검사한 뒤에만 사용한다.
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

오류 응답에 SQL, 스택, 내부 식별 정보를 넣지 않는다. `code`는 안정적인 계약이며 화면 문구는 web이 결정한다.

## 5. 동시 수정과 멱등성

- 수정 가능한 리소스는 `version` 정수를 반환하고, 수정·명령 요청은 이를 함께 보낸다. 불일치 시 409.
- 생성과 확정·취소·역거래·지급 등 부작용이 있는 `POST`는 `Idempotency-Key` 헤더(UUID)를 필수로 한다. 처리 규칙은 [08](08-financial-integrity.md#7-멱등성과-중복-반영-방지).

## 6. OpenAPI

- NestJS 컨트롤러·DTO에서 OpenAPI 문서를 생성하며 이것이 계약의 기준이다.
- web의 타입은 생성 문서에서 자동 생성한다. **아직 미구성**이다. 후보 `openapi-typescript` 7.13은 peer 조건이 TypeScript 5여서 6.0과 맞지 않으므로 첫 업무 API 전에 도구를 정한다(2026-12-31에도 최신 7.13.0의 조건은 같다). 현재 health 응답 타입은 web에 직접 적었다. 서버의 문서 생성(`@nestjs/swagger` 12.2.0)은 TypeScript 6을 지원한다.
- 타입 생성을 구성하면 CI에서 생성 결과와 커밋된 산출물의 차이를 검사한다.
- 입력 DTO는 선언하지 않은 필드를 거부한다(첫 입력 API에서 구성).
- 하위 호환이 깨지는 변경만 `/v2`를 만든다. web과 api는 따로 배포되므로, api는 직전 web과 호환되게 먼저 배포한다.
- 공개 환경에서 Swagger UI는 기본 비활성으로 한다.

## 7. 상태 점검

상태 점검 경로는 `/api/v1` 접두어를 붙이지 않는다.

- `GET /health/live`: DB를 조회하지 않는다. 호스팅 헬스 체크는 이것을 사용한다.
- `GET /health/ready`: DB 연결 확인. 상시 폴링하지 않는다(RU 소모).
