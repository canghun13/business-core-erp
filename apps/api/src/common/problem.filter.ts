import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { ProblemDetails, ProblemFieldError } from './problem.js';

interface Reply {
  status(code: number): Reply;
  header(name: string, value: string): Reply;
  send(body: unknown): void;
}

/** 응답 본문. code를 주지 않으면 상태 이름에서 만든다. */
export function problemBody(
  status: number,
  code?: string,
  errors: ProblemFieldError[] = [],
): ProblemDetails {
  return {
    type: 'about:blank',
    title: STATUS_CODES[status] ?? 'Error',
    status,
    code: code ?? (STATUS_CODES[status] ?? 'ERROR').toUpperCase().replace(/[^A-Z]+/g, '_'),
    traceId: randomUUID(),
    errors,
  };
}

/** Retry-After를 알려야 하는 429·503. 정상적인 거절이라 서버 오류로 기록하지 않는다. */
export class RetryableException extends HttpException {
  constructor(
    status: 429 | 503,
    code: string,
    readonly retryAfterSeconds: number,
  ) {
    super({ code }, status);
  }
}

/** field와 code가 문자열인 항목의 두 값만 옮긴다. 입력값이나 메시지는 응답에 넣지 않는다. */
function fieldErrors(errors: unknown): ProblemFieldError[] {
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((item: Partial<ProblemFieldError> | null) =>
    typeof item?.field === 'string' && typeof item.code === 'string'
      ? [{ field: item.field, code: item.code }]
      : [],
  );
}

/** 오류를 application/problem+json 으로 변환한다. 내부 정보는 응답에 넣지 않는다. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const body = exception instanceof HttpException ? exception.getResponse() : null;
    const detail: { code?: unknown; errors?: unknown } =
      typeof body === 'object' && body !== null ? body : {};
    const problem = problemBody(
      status,
      detail.code === undefined ? undefined : String(detail.code),
      fieldErrors(detail.errors),
    );
    const { traceId, code } = problem;
    const retryable = exception instanceof RetryableException ? exception : null;
    if (status >= 500 && !retryable) {
      this.logger.error(
        { traceId, code },
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const reply = host.switchToHttp().getResponse<Reply>();
    if (retryable) reply.header('retry-after', String(retryable.retryAfterSeconds));
    reply
      .status(status)
      .header('content-type', 'application/problem+json; charset=utf-8')
      .send(problem);
  }
}
