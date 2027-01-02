import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/auth/access.js';
import { refreshCookie } from '../common/auth/cookie.js';
import type { AppConfig } from '../common/config.js';
import { APP_CONFIG } from '../common/database.js';
import { ApiProblemResponse } from '../common/problem.js';
import { BodyPipe, fields } from '../common/validation.js';
import { LoginService, type Session } from './login.service.js';

export class LoginRequest {
  @ApiProperty({ type: String, format: 'email', maxLength: fields.email.max })
  email!: string;

  @ApiProperty({ type: String, format: 'password', maxLength: fields.password.max })
  password!: string;
}

class SessionUser {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  displayName!: string;

  @ApiProperty({ enum: ['NORMAL', 'DEMO'] })
  kind!: 'NORMAL' | 'DEMO';
}

class SessionMembership {
  @ApiProperty({ type: String, format: 'uuid' })
  tenantId!: string;

  @ApiProperty({ type: String })
  tenantName!: string;
}

export class SessionResponse implements Session {
  @ApiProperty({ type: String })
  accessToken!: string;

  @ApiProperty({ type: 'integer' })
  expiresIn!: number;

  @ApiProperty({ type: SessionUser })
  user!: SessionUser;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  tenantId!: string | null;

  @ApiProperty({ type: [SessionMembership] })
  memberships!: SessionMembership[];
}

interface Request {
  headers: { 'user-agent'?: string };
}
interface Reply {
  header(name: string, value: string): unknown;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly logins: LoginService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * 로그인. 허용한 Origin과 X-Requested-With: erp-web이 필요하고,
   * refresh token은 HttpOnly 쿠키로만 보낸다. 인증이 꺼진 환경에서는 404다.
   */
  @Post('login')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: SessionResponse })
  @ApiProblemResponse(400)
  @ApiProblemResponse(401)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(413)
  @ApiProblemResponse(415)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  async login(
    @Body(new BodyPipe({ email: fields.email, password: fields.password })) body: LoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) reply: Reply,
  ): Promise<SessionResponse> {
    const { session, refreshToken, maxAge } = await this.logins.login(
      body,
      request.headers['user-agent'],
    );
    reply.header('set-cookie', refreshCookie(this.config.auth!).set(refreshToken, maxAge));
    return session;
  }
}
