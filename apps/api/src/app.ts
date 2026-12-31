import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import type { AppConfig } from './common/config.js';
import {
  createRequestGuard,
  sendProblem,
  type GuardRequest,
  type GuardResponse,
} from './common/http-security.js';
import { ProblemFilter } from './common/problem.filter.js';
import { createProxyDiagnostics } from './common/proxy-diagnostics.js';

export function buildOpenApi(app: NestFastifyApplication): OpenAPIObject {
  const options = new DocumentBuilder().setTitle('Business Core ERP API').setVersion('1').build();
  return SwaggerModule.createDocument(app, options);
}

export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const guard = createRequestGuard(config.rateLimitPerMinute);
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
    exposedHeaders: ['Retry-After'],
  });
  const logger = new Logger('ProxyDiagnostics');
  const diagnose = config.proxyDiagnosticsRunId
    ? createProxyDiagnostics(config.proxyDiagnosticsRunId, (line) => logger.log(line))
    : null;
  // CORS 다음에 등록해 429 응답에도 CORS 헤더가 붙게 한다.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, reply, done) => {
      // CORS가 reply에 둔 헤더를 직접 보내는 응답에도 옮긴다.
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) reply.raw.setHeader(name, value);
      }
      if (guard(request, reply.raw)) reply.hijack();
      // 제한을 통과한 요청만 본다. 요청과 응답은 바꾸지 않는다.
      else diagnose?.(request.raw);
      done();
    });
  app.enableShutdownHooks();
  if (config.apiDocsEnabled) SwaggerModule.setup('api/docs', app, () => buildOpenApi(app));
  return app;
}
