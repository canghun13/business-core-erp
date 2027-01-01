// 요청 본문·경로 매개변수·오류 응답의 계약. 업무 API가 아직 없어 테스트 전용 컨트롤러를 쓴다.
// 이 파일의 경로는 빌드와 공개 API에 포함되지 않는다.
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  Body,
  Controller,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ApiCreatedResponse, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildOpenApi, createApp } from '../src/app.js';
import { loadConfig } from '../src/common/config.js';
import { ProblemFilter } from '../src/common/problem.filter.js';
import { ApiProblemResponse } from '../src/common/problem.js';

class LineInput {
  @ApiProperty({ type: String })
  quantity!: string;
}

class OrderInput {
  @ApiProperty({ enum: ['DRAFT', 'CONFIRMED'] })
  status!: string;

  @ApiPropertyOptional({ type: String })
  memo?: string;

  @ApiProperty({ type: [LineInput] })
  lines!: LineInput[];
}

const createdSchema = {
  type: 'object' as const,
  required: ['id'],
  properties: { id: { type: 'string' as const } },
};

@Controller('fixtures')
class FixtureController {
  @Post(':fixtureId')
  @ApiCreatedResponse({ schema: createdSchema })
  @ApiProblemResponse(400)
  create(@Param('fixtureId', ParseUUIDPipe) id: string, @Body() body: OrderInput) {
    void body; // 선언만 확인하는 매개변수
    return { id };
  }

  @Post(':fixtureId/reject')
  @ApiCreatedResponse({ schema: createdSchema })
  @ApiProblemResponse(422)
  reject(@Param('fixtureId', ParseUUIDPipe) id: string): never {
    void id;
    throw new UnprocessableEntityException({
      code: 'EXCEEDS_REMAINING',
      errors: [
        { field: 'lines.0.quantity', code: 'EXCEEDS_REMAINING', value: 'secret-value' },
        'secret-value',
        null,
      ],
    });
  }
}

@Module({ controllers: [FixtureController] })
class FixtureModule {}

interface Schema {
  type?: string;
  $ref?: string;
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
}
type Document = ReturnType<typeof buildOpenApi>;

/** 이 계약에 쓰는 object·array·string·integer만 검사한다. 선언하지 않은 필드도 실패다. */
function expectMatches(value: unknown, schema: Schema, document: Document): void {
  if (schema.$ref) {
    const name = schema.$ref.split('/').pop()!;
    return expectMatches(value, document.components!.schemas![name] as Schema, document);
  }
  if (schema.type === 'array') {
    expect(Array.isArray(value)).toBe(true);
    for (const item of value as unknown[]) expectMatches(item, schema.items!, document);
  } else if (schema.type === 'object') {
    const record = value as Record<string, unknown>;
    expect(Object.keys(record).sort()).toEqual([...schema.required!].sort());
    for (const [key, child] of Object.entries(schema.properties!)) {
      expectMatches(record[key], child, document);
    }
  } else if (schema.type === 'integer') {
    expect(Number.isInteger(value)).toBe(true);
  } else {
    expect(typeof value).toBe(schema.type);
  }
}

function problemSchema(document: Document, path: string, method: 'get' | 'post', status: number) {
  const response = document.paths[path]![method]!.responses[status] as {
    content: Record<string, { schema: Schema }>;
  };
  return response.content['application/problem+json']!.schema;
}

let app: NestFastifyApplication;
let document: Document;

beforeAll(async () => {
  app = await NestFactory.create<NestFastifyApplication>(FixtureModule, new FastifyAdapter(), {
    logger: false,
  });
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new ProblemFilter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  document = buildOpenApi(app);
});

afterAll(() => app.close());

const id = '01930000-0000-7000-8000-000000000000';
const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, payload });

describe('런타임 계약', () => {
  it('올바른 경로 매개변수와 본문은 201이다', async () => {
    const response = await post(`/api/v1/fixtures/${id}`, { status: 'DRAFT', lines: [] });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ id });
  });

  it('UUID가 아닌 경로 매개변수는 선언한 형태의 400이고 값을 돌려주지 않는다', async () => {
    const response = await post('/api/v1/fixtures/secret-value');
    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body).not.toContain('secret-value');
    expectMatches(
      response.json(),
      problemSchema(document, '/api/v1/fixtures/{fixtureId}', 'post', 400),
      document,
    );
  });

  it('errors[]는 field와 code만 전달한다', async () => {
    const response = await post(`/api/v1/fixtures/${id}/reject`);
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: 'EXCEEDS_REMAINING',
      errors: [{ field: 'lines.0.quantity', code: 'EXCEEDS_REMAINING' }],
    });
    expect(response.body).not.toContain('secret-value');
    expectMatches(
      response.json(),
      problemSchema(document, '/api/v1/fixtures/{fixtureId}/reject', 'post', 422),
      document,
    );
  });

  // 입력 검증기를 정하지 않았다(U11). 타입과 OpenAPI 선언은 요청을 거부하지 않는다.
  it('본문의 필수값이 없거나 타입이 달라도 지금은 거부하지 않는다', async () => {
    const response = await post(`/api/v1/fixtures/${id}`, { status: 1, extra: true });
    expect(response.statusCode).toBe(201);
  });

  it('실제 API의 503·429 응답이 선언한 스키마와 같다', async () => {
    const real = await createApp(loadConfig({ NODE_ENV: 'test', RATE_LIMIT_PER_MINUTE: '1' }));
    try {
      await real.init();
      await real.getHttpAdapter().getInstance().ready();
      const doc = buildOpenApi(real);
      for (const status of [503, 429]) {
        const response = await real.inject({ method: 'GET', url: '/health/ready' });
        expect(response.statusCode).toBe(status);
        expectMatches(response.json(), problemSchema(doc, '/health/ready', 'get', status), doc);
      }
    } finally {
      await real.close();
    }
  });
});

describe('생성한 web 타입(컴파일 단계)', () => {
  const require = createRequire(import.meta.url);
  const generator = resolve('../web/scripts/api-types.mjs');
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'erp-contract-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function generate(spec: object) {
    const input = join(dir, 'openapi.json');
    writeFileSync(input, JSON.stringify(spec));
    return spawnSync(
      process.execPath,
      [generator, `--spec=${input}`, `--out=${join(dir, 'schema.ts')}`],
      { encoding: 'utf8' },
    );
  }

  it('본문·경로·오류 타입이 선언과 같고 잘못된 값은 컴파일되지 않는다', () => {
    const result = generate(document);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    writeFileSync(
      join(dir, 'usage.ts'),
      `import type { ApiEndpoints, ProblemDetails } from './schema';
type Create = ApiEndpoints['/api/v1/fixtures/{fixtureId}']['post'];
export const ok: Create['body'] = { status: 'DRAFT', lines: [{ quantity: '1.5' }] };
export const params: Create['params'] = { fixtureId: 'x' };
export const problem: ProblemDetails = {
  type: 'about:blank', title: 'x', status: 400, code: 'X', traceId: 'x',
  errors: [{ field: 'a', code: 'B' }],
};
// @ts-expect-error 필수 필드 누락
export const missing: Create['body'] = { status: 'DRAFT' };
// @ts-expect-error 중첩 필드의 타입
export const wrongType: Create['body'] = { status: 'DRAFT', lines: [{ quantity: 1 }] };
// @ts-expect-error 열거값 밖
export const wrongEnum: Create['body'] = { status: 'OTHER', lines: [] };
// @ts-expect-error 선언하지 않은 필드
export const extra: Create['body'] = { status: 'DRAFT', lines: [], extra: 1 };
// @ts-expect-error 경로 매개변수 누락
export const noParam: Create['params'] = {};
// @ts-expect-error 없는 오류 필드
export const unknownKey = (value: ProblemDetails) => value.message;
`,
    );
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: 'es2023',
          module: 'preserve',
          types: [],
        },
        files: ['usage.ts'],
      }),
    );
    const compiled = spawnSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', dir],
      {
        encoding: 'utf8',
      },
    );
    expect(compiled.stdout).toBe('');
    expect(compiled.status).toBe(0);
    expect(readFileSync(join(dir, 'schema.ts'), 'utf8')).toContain('memo?: string');
  }, 60_000);

  it('스키마 없는 오류 응답과 필드 선언이 없는 DTO는 생성이 실패한다', () => {
    const broken = structuredClone(document);
    broken.paths['/api/v1/fixtures/{fixtureId}']!.post!.responses[409] = { description: '' };
    expect(generate(broken).stderr).toContain('409');

    const empty = structuredClone(document);
    empty.components!.schemas!['Undeclared'] = { type: 'object', properties: {} };
    expect(generate(empty).stderr).toContain('Undeclared');
  }, 60_000);
});
