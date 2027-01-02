import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import {
  AUTH_BODY_LIMIT,
  DEMO_LOGIN_ROUTE,
  isAuthRoute,
  isCsrfSafe,
  isJsonOrEmpty,
} from './common/auth/routes.js';
import type { AppConfig } from './common/config.js';
import {
  createRequestGuard,
  sendProblem,
  type GuardRequest,
  type GuardResponse,
} from './common/http-security.js';
import { ProblemFilter } from './common/problem.filter.js';

export function buildOpenApi(app: NestFastifyApplication): OpenAPIObject {
  const options = new DocumentBuilder().setTitle('Business Core ERP API').setVersion('1').build();
  return SwaggerModule.createDocument(app, options);
}

export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const guard = createRequestGuard(config.rateLimitPerMinute, config.hstsMaxAge, config.auth);
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    new FastifyAdapter({
      bodyLimit: 1024 * 1024,
      // 지정한 주소에서 온 요청만 X-Forwarded-For를 믿는다.
      trustProxy: config.trustProxy.length > 0 ? config.trustProxy.join(',') : false,
      // 잘못된 URL은 hook과 필터를 거치지 않는다. 기본 응답은 요청 경로를 되돌려 준다.
      frameworkErrors: (
        error: { statusCode?: number },
        request: GuardRequest,
        reply: { raw: GuardResponse },
      ) => {
        if (!guard(request, reply.raw)) sendProblem(reply.raw, error.statusCode ?? 400);
      },
    }),
    { logger: process.env.NODE_ENV === 'test' ? false : undefined },
  );
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalFilters(new ProblemFilter());
  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    // 지정하지 않으면 플러그인이 요청한 헤더를 그대로 허용한다. 계약에 필요한 것만 적는다.
    methods: ['GET', 'HEAD', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Requested-With'],
    exposedHeaders: ['Retry-After'],
  });
  // CORS 다음에 등록해 429 응답에도 CORS 헤더가 붙게 한다.
  const fastify = app.getHttpAdapter().getInstance();
  // 라우트는 init에서 등록되므로 그 전에 인증 경로의 본문 상한을 건다.
  fastify.addHook('onRoute', (route) => {
    if (isAuthRoute(route.url)) route.bodyLimit = AUTH_BODY_LIMIT;
  });
  fastify.addHook('onRequest', (request, reply, done) => {
    // CORS가 reply에 둔 헤더를 직접 보내는 응답에도 옮긴다.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value);
    }
    // 요청 URL이 아니라 매칭된 경로로 판정한다. 일치하는 경로가 없으면 빈 문자열.
    const route = request.routeOptions.url ?? '';
    let refused = guard(request, reply.raw, route);
    if (!refused && isAuthRoute(route)) {
      const refuse = (status: number, code?: string) => {
        sendProblem(reply.raw, status, code);
        refused = true;
      };
      // 본문을 읽기 전에 끝낸다.
      if (!config.auth || (route === DEMO_LOGIN_ROUTE && !config.auth.demoLogin)) refuse(404);
      else if (!isCsrfSafe(request, config.auth.origins)) refuse(403, 'CSRF_REJECTED');
      else if (!isJsonOrEmpty(request.headers['content-type'])) refuse(415);
    }
    if (refused) reply.hijack();
    done();
  });
  app.enableShutdownHooks();
  if (config.apiDocsEnabled) SwaggerModule.setup('api/docs', app, () => buildOpenApi(app));
  return app;
}
