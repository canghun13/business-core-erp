import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Authenticated, Public, type AuthenticatedRequest } from '../common/auth/access.js';
import { refreshCookie } from '../common/auth/cookie.js';
import type { AppConfig } from '../common/config.js';
import { APP_CONFIG } from '../common/database.js';
import { ApiProblemResponse } from '../common/problem.js';
import { BodyPipe, fields } from '../common/validation.js';
import { LoginService } from './login.service.js';
import type { Session } from './session-response.js';
import { SessionExpiredException, SessionService, type Me } from './session.service.js';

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

export class RefreshRequest {
  /** 전환할 테넌트. 없으면 마지막 테넌트를 쓴다. */
  @ApiPropertyOptional({ type: String, format: 'uuid' })
  tenantId?: string;
}

class CurrentTenant {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  name!: string;
}

class AccessibleCompany {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  code!: string;

  @ApiProperty({ type: String })
  name!: string;
}

class CompanyPermissions {
  @ApiProperty({ type: String, format: 'uuid' })
  companyId!: string;

  @ApiProperty({ type: [String] })
  permissions!: string[];
}

class Permissions {
  /** 테넌트 범위의 권한. 모든 기업에 적용한다. */
  @ApiProperty({ type: [String] })
  tenant!: string[];

  /** 기업 범위로만 받은 권한. */
  @ApiProperty({ type: [CompanyPermissions] })
  companies!: CompanyPermissions[];
}

export class MeResponse implements Me {
  @ApiProperty({ type: SessionUser })
  user!: SessionUser;

  @ApiProperty({ type: CurrentTenant, nullable: true })
  tenant!: CurrentTenant | null;

  @ApiProperty({ type: [AccessibleCompany] })
  companies!: AccessibleCompany[];

  @ApiProperty({ type: Permissions })
  permissions!: Permissions;
}

interface Request {
  headers: { 'user-agent'?: string; cookie?: string };
}
interface Reply {
  header(name: string, value: string): unknown;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly logins: LoginService,
    private readonly sessions: SessionService,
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
    reply.header('set-cookie', this.cookie().set(refreshToken, maxAge));
    return session;
  }

  /** refresh 쿠키를 회전한다. 허용한 Origin과 X-Requested-With: erp-web이 필요하다. */
  @Post('refresh')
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
  async refresh(
    @Body(new BodyPipe({ tenantId: { ...fields.uuid, optional: true as const } }))
    body: RefreshRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) reply: Reply,
  ): Promise<SessionResponse> {
    const cookie = this.cookie();
    try {
      const { session, refreshToken, maxAge } = await this.sessions.refresh(
        cookie.read(request.headers.cookie),
        body.tenantId,
      );
      reply.header('set-cookie', cookie.set(refreshToken, maxAge));
      return session;
    } catch (error) {
      // 동시 갱신 충돌과 일시 오류에는 쿠키를 지우지 않는다.
      if (error instanceof SessionExpiredException) reply.header('set-cookie', cookie.clear());
      throw error;
    }
  }

  /** 쿠키의 세션을 폐기하고 쿠키를 지운다. 세션이 없어도 204다. */
  @Post('logout')
  @Public()
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiProblemResponse(400)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(413)
  @ApiProblemResponse(415)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  async logout(
    @Body(new BodyPipe({})) _body: object,
    @Req() request: Request,
    @Res({ passthrough: true }) reply: Reply,
  ): Promise<void> {
    const cookie = this.cookie();
    await this.sessions.logout(cookie.read(request.headers.cookie));
    reply.header('set-cookie', cookie.clear());
  }

  /** 현재 사용자, 테넌트, 접근 가능한 기업과 범위별 권한. */
  @Get('me')
  @Authenticated()
  @ApiOkResponse({ type: MeResponse })
  @ApiProblemResponse(401)
  @ApiProblemResponse(403)
  @ApiProblemResponse(404)
  @ApiProblemResponse(429)
  @ApiProblemResponse(503)
  me(@Req() request: AuthenticatedRequest): Promise<Me> {
    return this.sessions.me(request.principal!);
  }

  private cookie() {
    return refreshCookie(this.config.auth!);
  }
}
