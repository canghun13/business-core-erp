// 오류 응답(application/problem+json)의 OpenAPI 계약. docs/architecture/02-api-contract.md 4절.
import { applyDecorators } from '@nestjs/common';
import { ApiExtraModels, ApiProperty, ApiResponse, getSchemaPath } from '@nestjs/swagger';

export class ProblemFieldError {
  /** 점으로 이은 요청 필드 경로. 예: lines.0.quantity */
  @ApiProperty({ type: String })
  field!: string;

  @ApiProperty({ type: String })
  code!: string;
}

export class ProblemDetails {
  @ApiProperty({ type: String })
  type!: string;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ type: 'integer' })
  status!: number;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  traceId!: string;

  @ApiProperty({ type: [ProblemFieldError] })
  errors!: ProblemFieldError[];
}

/** 엔드포인트가 돌려줄 수 있는 오류 상태를 선언한다. */
export function ApiProblemResponse(status: number) {
  return applyDecorators(
    ApiExtraModels(ProblemDetails),
    ApiResponse({
      status,
      content: { 'application/problem+json': { schema: { $ref: getSchemaPath(ProblemDetails) } } },
    }),
  );
}
