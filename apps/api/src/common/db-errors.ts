// DB 오류의 메시지는 질의 값이나 접속 정보를 담을 수 있어 코드만 남긴다.
import { HttpException, ServiceUnavailableException, type Logger } from '@nestjs/common';
import { classifyDbError } from './database.js';

export async function sanitizeDbErrors<T>(logger: Logger, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    const code = (error as { code?: string }).code ?? 'unknown';
    if (classifyDbError(error) === 'NETWORK' || code === 'P2024' || code === 'P2028') {
      logger.warn({ code });
      throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
    }
    // 원래 오류를 cause로 붙이면 로그에 나온다.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`인증 DB 오류 code=${code}`);
  }
}
