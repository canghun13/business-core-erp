// 테넌트 관리자의 재설정 링크 발급·철회(11의 3절). 테넌트는 토큰에서만 얻는다.
import { Controller, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { RequirePermission, type AuthenticatedRequest } from '../common/auth/access.js';
import { ApiProblemResponse } from '../common/problem.js';
import { PasswordService } from './password.service.js';

export class ResetLinkResponse {
  /** web 기준 상대 경로. 이 응답에만 담기며 저장하지 않는다. */
  @ApiProperty({ type: String })
  path!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: string;
}

const issuerOf = (request: AuthenticatedRequest) => {
  const tenant = request.principal!.tenant!;
  return { tenantId: tenant.id, membershipId: tenant.membershipId };
};

@ApiTags('tenant')
@Controller('tenant/members')
export class MemberController {
  constructor(private readonly passwords: PasswordService) {}

  @Post(':id/password-reset')
  @RequirePermission('identity.member:reset-password')
  @HttpCode(200)
  @ApiOkResponse({ type: ResetLinkResponse })
  @ApiProblemResponse(400)
  @ApiProblemResponse(401)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(422)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  async issue(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<ResetLinkResponse> {
    const { path, expiresAt } = await this.passwords.issueByMember(issuerOf(request), id);
    return { path, expiresAt: expiresAt.toISOString() };
  }

  @Post(':id/password-reset/revoke')
  @RequirePermission('identity.member:reset-password')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiProblemResponse(400)
  @ApiProblemResponse(401)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(422)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.passwords.revokeByMember(issuerOf(request), id);
  }
}
