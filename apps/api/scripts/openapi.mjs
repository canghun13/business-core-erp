// 빌드한 API에서 OpenAPI 문서를 dist/openapi.json으로 만든다. DB와 .env를 쓰지 않는다.
import { writeFileSync } from 'node:fs';
import { buildOpenApi, createApp } from '../dist/app.js';
import { loadConfig } from '../dist/common/config.js';

// 환경을 직접 넘겨 실행 위치의 환경 변수가 결과를 바꾸지 않게 한다.
const app = await createApp(loadConfig({ NODE_ENV: 'test' }));
try {
  await app.init();
  writeFileSync(
    new URL('../dist/openapi.json', import.meta.url),
    JSON.stringify(buildOpenApi(app), null, 2),
  );
} finally {
  await app.close();
}
