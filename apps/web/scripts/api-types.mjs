// OpenAPI 문서(apps/api/dist/openapi.json)에서 web의 API 타입을 만든다.
//   node scripts/api-types.mjs           src/shared/api/schema.ts를 쓴다
//   node scripts/api-types.mjs --check   커밋된 파일과 다르면 실패한다
//   --spec=<파일> --out=<파일>           다른 문서로 생성한다(계약 테스트)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { generateApi } from 'swagger-typescript-api';

const { values: args } = parseArgs({
  options: { check: { type: 'boolean' }, spec: { type: 'string' }, out: { type: 'string' } },
});
const source = args.spec ?? new URL('../../api/dist/openapi.json', import.meta.url);
const target = args.out ?? new URL('../src/shared/api/schema.ts', import.meta.url);
const spec = JSON.parse(readFileSync(source, 'utf8'));

// 응답 스키마가 없으면 타입이 any가 되어 계약 변경을 놓친다.
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
const undocumented = [];
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of METHODS.filter((name) => item[name])) {
    const success = Object.entries(item[method].responses).filter(([code]) => /^2/.test(code));
    const described = success.every(
      ([code, response]) => code === '204' || response.content?.['application/json']?.schema,
    );
    if (success.length === 0 || !described) undocumented.push(`${method.toUpperCase()} ${path}`);
  }
}
if (undocumented.length > 0) {
  console.error(`성공 응답의 스키마가 없는 API:\n${undocumented.join('\n')}`);
  process.exit(1);
}

// 오류 응답은 problem+json 스키마를 선언한다(ApiProblemResponse).
const untypedErrors = [];
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of METHODS.filter((name) => item[name])) {
    for (const [code, response] of Object.entries(item[method].responses)) {
      if (/^[45]/.test(code) && !response.content?.['application/problem+json']?.schema) {
        untypedErrors.push(`${method.toUpperCase()} ${path} ${code}`);
      }
    }
  }
}
if (untypedErrors.length > 0) {
  console.error(`오류 응답의 스키마가 없는 API:\n${untypedErrors.join('\n')}`);
  process.exit(1);
}

// @ApiProperty를 하나도 선언하지 않은 DTO는 필드가 없는 객체가 된다. 일부만 빠진 것은 알 수 없다.
const empty = Object.entries(spec.components?.schemas ?? {})
  .filter(([, schema]) => schema.type === 'object' && !Object.keys(schema.properties ?? {}).length)
  .map(([name]) => name);
if (empty.length > 0) {
  console.error(`필드 선언이 없는 DTO: ${empty.join(', ')}`);
  process.exit(1);
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const endpoints = new Map();
const result = await generateApi({
  spec,
  output: false,
  silent: true,
  generateClient: false,
  generateRouteTypes: true,
  hooks: {
    onCreateRoute: (route) => {
      const path = route.raw.route;
      const type = `${capitalize(route.namespace)}.${capitalize(route.routeName.usage)}`;
      if (!endpoints.has(path)) endpoints.set(path, []);
      endpoints.get(path).push([route.request.method.toLowerCase(), type]);
      return route;
    },
  },
});

// 경로를 타입으로 남긴다. 서버가 경로를 바꾸거나 없애면 web의 타입 검사가 실패한다.
const table = [...endpoints]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([path, methods]) => {
    const lines = methods.sort().map(
      ([method, type]) => `    ${method}: {
      params: ${type}.RequestParams;
      query: ${type}.RequestQuery;
      body: ${type}.RequestBody;
      response: ${type}.ResponseBody;
    };`,
    );
    return `  '${path}': {\n${lines.join('\n')}\n  };`;
  });

const content = [
  '// 자동 생성 파일. 직접 고치지 않는다. 저장소 루트에서 `npm run api:types`로 다시 만든다.\n',
  ...result.files.map((file) => file.fileContent.trim()),
  `\nexport interface ApiEndpoints {\n${table.join('\n')}\n}\n`,
]
  .join('\n')
  .replaceAll('\r\n', '\n');

if (args.check) {
  const current = existsSync(target) ? readFileSync(target, 'utf8').replaceAll('\r\n', '\n') : '';
  if (current !== content) {
    console.error('API 타입이 서버 계약과 다릅니다. `npm run api:types`를 실행해 커밋하세요.');
    process.exit(1);
  }
  console.log(`API 타입 확인: 경로 ${endpoints.size}개`);
} else {
  writeFileSync(target, content);
  console.log(`API 타입 생성: 경로 ${endpoints.size}개`);
}
