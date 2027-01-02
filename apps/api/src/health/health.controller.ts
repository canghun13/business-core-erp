import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/auth/access.js';
import { Database } from '../common/database.js';
import { ApiProblemResponse } from '../common/problem.js';

const okSchema = {
  type: 'object' as const,
  required: ['status'],
  properties: { status: { type: 'string' as const, enum: ['ok'] } },
};

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly database: Database) {}

  /** 프로세스 생존 확인. DB를 조회하지 않는다. */
  @Get('live')
  @Public()
  @ApiOkResponse({ schema: okSchema })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** DB 연결 확인. 상시 폴링하지 않는다. */
  @Get('ready')
  @Public()
  @ApiOkResponse({ schema: okSchema })
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  async ready(): Promise<{ status: 'ok' }> {
    if (!(await this.database.isReachable())) {
      throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
    }
    return { status: 'ok' };
  }
}
