// 초대 수락, 비밀번호 재설정·변경(11의 11절). 토큰·비밀번호는 응답과 로그에 남기지 않는다.
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Authenticated, Public, type AuthenticatedRequest } from '../common/auth/access.js';
import { ApiProblemResponse } from '../common/problem.js';
import { BodyPipe, fields } from '../common/validation.js';
import { InvitationService, type InvitationInfo } from './invitation.service.js';
import { PasswordService } from './password.service.js';

export class InvitationTokenRequest {
  @ApiProperty({ type: String, minLength: 43, maxLength: 43 })
  token!: string;
}

export class AcceptInvitationRequest {
  @ApiProperty({ type: String, minLength: 43, maxLength: 43 })
  token!: string;

  @ApiProperty({ type: String, format: 'password', maxLength: fields.password.max })
  password!: string;

  /** 새 계정일 때 필요하다. */
  @ApiPropertyOptional({ type: String, maxLength: fields.displayName.max })
  displayName?: string;
}

export class CompleteResetRequest {
  @ApiProperty({ type: String, minLength: 43, maxLength: 43 })
  token!: string;

  @ApiProperty({ type: String, format: 'password', maxLength: fields.password.max })
  newPassword!: string;
}

export class ChangePasswordRequest {
  @ApiProperty({ type: String, format: 'password', maxLength: fields.password.max })
  currentPassword!: string;

  @ApiProperty({ type: String, format: 'password', maxLength: fields.password.max })
  newPassword!: string;
}

export class InvitationResponse implements InvitationInfo {
  @ApiProperty({ type: String })
  tenantName!: string;

  @ApiProperty({ type: String })
  email!: string;

  @ApiProperty({ type: Boolean })
  accountExists!: boolean;
}

@ApiTags('auth')
@Controller('auth')
export class AccountController {
  constructor(
    private readonly invitations: InvitationService,
    private readonly passwords: PasswordService,
  ) {}

  @Post('invitations/inspect')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: InvitationResponse })
  @ApiProblemResponse(400)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(413)
  @ApiProblemResponse(415)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  inspect(
    @Body(new BodyPipe({ token: fields.token })) body: InvitationTokenRequest,
  ): Promise<InvitationResponse> {
    return this.invitations.inspect(body.token);
  }

  /** 수락 후에는 로그인한다(자동 로그인 없음). */
  @Post('invitations/accept')
  @Public()
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiProblemResponse(400)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(409)
  @ApiProblemResponse(413)
  @ApiProblemResponse(415)
  @ApiProblemResponse(422)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  accept(
    @Body(
      new BodyPipe({
        token: fields.token,
        password: fields.password,
        displayName: { ...fields.displayName, optional: true as const },
      }),
    )
    body: AcceptInvitationRequest,
  ): Promise<void> {
    return this.invitations.accept(body);
  }

  @Post('password-reset/complete')
  @Public()
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiProblemResponse(400)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(413)
  @ApiProblemResponse(415)
  @ApiProblemResponse(422)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  complete(
    @Body(new BodyPipe({ token: fields.token, newPassword: fields.password }))
    body: CompleteResetRequest,
  ): Promise<void> {
    return this.passwords.complete(body.token, body.newPassword);
  }

  @Post('password/change')
  @Authenticated()
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiProblemResponse(400)
  @ApiProblemResponse(401)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(413)
  @ApiProblemResponse(415)
  @ApiProblemResponse(422)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  change(
    @Body(new BodyPipe({ currentPassword: fields.password, newPassword: fields.password }))
    body: ChangePasswordRequest,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.passwords.change(request.principal!, body.currentPassword, body.newPassword);
  }
}
